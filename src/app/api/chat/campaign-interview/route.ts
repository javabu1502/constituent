import { callClaudeStreamFast, fixedTextStream } from '@/lib/claude-stream';
import { buildCampaignInterviewBlocks, campaignGuideFixedHandoff, campaignGuideMayHandOff, campaignGuideDecision, campaignGuideProgress, campaignGuideServerReply, CAMPAIGN_GUIDE_MAX_TOKENS } from '@/lib/campaign-interview-prompt';
import { appendToSystem } from '@/lib/system-blocks';
import { assessGuideNeeds } from '@/lib/campaign-guide-needs';
import { guardedGuideReply } from '@/lib/campaign-guide-reply';
import { looksSpanish } from '@/lib/interview-handoff';
import { campaignChatSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstile } from '@/lib/turnstile';
import { captchaStrictFor } from '@/lib/campaign-captcha';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { getCampaignTopicWithParent, type ParentTopicInput } from '@/lib/campaign-topic';
import { guideSubject, openingQuestion, titleGuards } from '@/lib/opening-question';
import { createAdminClient } from '@/lib/supabase';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';

/**
 * POST /api/chat/campaign-interview
 * Streams the guided "why does this matter to you" conversation on an
 * advocacy campaign's participation flow. Mirrors /api/chat/story-interview
 * but is scoped to an approved advocacy campaign or official weigh-in and
 * carries the participant's stance so the guide never argues against them.
 */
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

  const { campaignSlug, messages, stance, turnstileToken } = parsed.data;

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
    .select('id, headline, description, is_official, issue_area, issue_subtopic, bill_title, ask, parent_campaign_id, direction, language, campaign_type, approval_status, bill_ref, stage_goal, story_prompt')
    .in('slug', campaignSlugCandidates(campaignSlug))
    .eq('approval_status', 'approved')
    .neq('campaign_type', 'storytelling')
    .single();

  // A campaign made of actions has no letter guide of its own.
  if (!campaign || campaign.campaign_type === 'topic') {
    return new Response('Campaign not found', { status: 404 });
  }

  // The turns, words and declines are counted here, not judged by the model.
  // A written budget alone was ignored in live tests, so the fixed hand-off
  // is sent without a model call when the guide is done, and a hand-off the
  // transcript does not support is refused below.
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
  const fixed = campaignGuideServerReply(campaign, stance ?? null, messages);
  if (fixed) return new Response(fixedTextStream(fixed), { headers });

  let parentHeadline: string | null = null;
  let parentInput: ParentTopicInput | null = null;
  if (campaign.parent_campaign_id) {
    const { data: parent } = await admin
      .from('campaigns')
      .select('id, headline, description, bill_title, issue_area, issue_subtopic, ask, language')
      .eq('id', campaign.parent_campaign_id)
      .single();
    parentHeadline = parent?.headline ?? null;
    parentInput = parent ?? null;
  }
  // Cached per campaign, so this is a lookup after the page has loaded once.
  const topic = await getCampaignTopicWithParent({ ...campaign, parentHeadline }, parentInput);

  const progress = campaignGuideProgress(messages);
  // The topic phrase, else the short bill reference, else "this". Never the long bill title.
  const subject = guideSubject({ topic, billRef: campaign.bill_ref }) || 'this';
  const ownTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const ownWords = ownTurns.join(' ');
  const language: 'en' | 'es' = looksSpanish(ownWords) || (campaign.language === 'es' && !/\b(the|and|is|my|it|this|that)\b/i.test(ownWords)) ? 'es' : 'en';

  // A model check may only mark a piece volunteered; it never reopens one.
  const needs = !progress.declined && progress.words >= 12 ? await assessGuideNeeds(subject, ownTurns) : null;
  const decision = campaignGuideDecision(campaign, stance ?? null, messages, needs);
  if (decision.handoff) {
    return new Response(fixedTextStream(campaignGuideFixedHandoff(language)), { headers });
  }
  const opening = openingQuestion(campaign);
  const system = buildCampaignInterviewBlocks({ ...campaign, topic, opening_question: opening }, stance ?? null, messages, needs);
  const earlier = messages.filter((m) => m.role === 'assistant').map((m) => m.content);
  const forbidden = titleGuards(campaign.bill_title);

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
    const reply = await guardedGuideReply({
      handoffAllowed: campaignGuideMayHandOff(progress),
      earlier,
      subject,
      language,
      next: decision.next,
      ownTurns,
      forbidden,
      call: (extra) => readAll(callClaudeStreamFast(extra ? appendToSystem(system, `\n\n## CORRECTION\n${extra}`) : system, messages as { role: 'user' | 'assistant'; content: string }[], CAMPAIGN_GUIDE_MAX_TOKENS, undefined, 'campaign-interview')),
    });
    return new Response(fixedTextStream(reply), { headers });
  } catch (err) {
    console.error('Campaign interview chat API error:', err);
    return new Response('Something went wrong', { status: 500 });
  }
}
