import { actionPosition } from '@/lib/action-bill';
import { callClaudeStreamFast, fixedTextStream } from '@/lib/claude-stream';
import { CAMPAIGN_GUIDE_MAX_TOKENS, CAMPAIGN_JUDGE_MAX_TOKENS } from '@/lib/campaign-interview-prompt';
import { campaignGuideTurn, type Transcript } from '@/lib/campaign-guide-turn';
import { callClaude } from '@/lib/claude';
import { campaignChatSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstile } from '@/lib/turnstile';
import { captchaStrictFor } from '@/lib/campaign-captcha';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { getCampaignTopicWithParent, type ParentTopicInput } from '@/lib/campaign-topic';
import { createAdminClient } from '@/lib/supabase';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';
import { errInfo } from '@/lib/safe-log';

/**
 * POST /api/chat/campaign-interview
 * Streams the guided "why does this matter to you" conversation on an
 * advocacy campaign's participation flow. Mirrors /api/chat/story-interview
 * but is scoped to an approved advocacy campaign or official weigh-in and
 * carries the participant's stance so the guide never argues against them.
 */
// Up to three wording calls (20 s to first text each, 60 s overall cap) plus a judge and a crisis check (12 s each). Stated, so the
// platform default cannot cut a turn off; 120 is the longest limit used anywhere in the app.
export const maxDuration = 120;

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const { success, retryAfter } = chatLimiter.check(ip);
  if (!success) {
    return new Response('Too many requests', {
      status: 429,
      headers: { 'Retry-After': String(retryAfter) },
    });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return new Response('AI assistant is temporarily unavailable', { status: 503 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const parsed = parseBody(campaignChatSchema, raw);
  if (!parsed.success) {
    return new Response(parsed.error, { status: 400 });
  }

  const { campaignSlug, messages, stance, turnstileToken, surface, withheld } = parsed.data;

  const identity = await resolveUsageIdentity(ip);

  if (process.env.TURNSTILE_SECRET_KEY) {
    // Bot check stays on for the general website, off for an organization's
    // campaign (see src/lib/campaign-captcha.ts).
    const strict = await captchaStrictFor({ userId: identity.userId, campaignSlug });
    const valid = await verifyTurnstile(turnstileToken || '', { strict });
    if (!valid) {
      return new Response('CAPTCHA verification failed', { status: 403 });
    }
  }

  const { allowed: dailyOk } = await enforceDailyQuota(ip, 'chat', identity);
  if (!dailyOk) {
    return new Response('Daily chat limit reached. Try again tomorrow.', { status: 429 });
  }

  const last = messages[messages.length - 1];
  if (last.role !== 'user') {
    return new Response('Last message must be from user', { status: 400 });
  }

  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, headline, description, is_official, issue_area, issue_subtopic, bill_title, ask, parent_campaign_id, direction, language, campaign_type, approval_status, bill_ref, bill_level, bill_state, stage_goal, story_prompt, message_template, org_name')
    .in('slug', campaignSlugCandidates(campaignSlug))
    .eq('approval_status', 'approved')
    .neq('campaign_type', 'storytelling')
    .single();

  // A campaign made of actions has no letter guide of its own.
  if (!campaign || campaign.campaign_type === 'topic') {
    return new Response('Campaign not found', { status: 404 });
  }

  // The model leads the interview and writes each question; campaignGuideTurn
  // decides the fixed lines and when to stop, and rejects wordings that break
  // a guard. The hand-off is a fixed sentence.
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
  };

  let parentHeadline: string | null = null;
  let parentInput: ParentTopicInput | null = null;
  if (campaign.parent_campaign_id) {
    const { data: parent } = await admin
      .from('campaigns')
      .select('id, headline, description, bill_title, bill_ref, bill_level, bill_state, issue_area, issue_subtopic, ask, language, direction')
      .eq('id', campaign.parent_campaign_id)
      .single();
    parentHeadline = parent?.headline ?? null;
    parentInput = parent ?? null;
    // The position of an action follows its campaign's unless its bill is its own.
    if (parent) campaign.direction = actionPosition(campaign, parent).direction;
  }
  // Cached per campaign, so this is a lookup after the page has loaded once.
  const topic = await getCampaignTopicWithParent({ ...campaign, parentHeadline }, parentInput);

  const readAll = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let out = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      out += decoder.decode(value, { stream: true });
    }
    return out;
  };

  try {
    const turn = await campaignGuideTurn({
      campaign,
      stance,
      topic,
      messages: messages as Transcript[],
      surface,
      withheld,
      // Sufficiency is a judgment for the app's default generation model; any failure falls back to the code rule.
      judge: (system, user) => callClaude(system, user, CAMPAIGN_JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'campaign-guide-judge' }),
      // Every wording call (the first, the retry, the simpler third) is logged under its own feature name.
      complete: (system, turns, feature) => readAll(callClaudeStreamFast(system, turns, CAMPAIGN_GUIDE_MAX_TOKENS, undefined, feature)),
    });
    // Sentences of theirs the letter must never carry travel back in a header, so the client can keep them out of every later request and the draft.
    return new Response(fixedTextStream(turn.reply), { headers: turn.withheld.length ? { ...headers, 'X-Guide-Withheld': encodeURIComponent(JSON.stringify(turn.withheld)) } : headers });
  } catch (err) {
    console.error('Campaign interview chat API error:', errInfo(err));
    return new Response('Something went wrong', { status: 500 });
  }
}
