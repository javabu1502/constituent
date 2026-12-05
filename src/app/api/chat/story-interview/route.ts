import { callClaudeStreamFast, fixedTextStream, readWhole } from '@/lib/claude-stream';
import { callClaude } from '@/lib/claude';
import { getCampaignTopic } from '@/lib/campaign-topic';
import { storyGuideTurn, JUDGE_MAX_TOKENS } from '@/lib/story-guide-turn';
import { storyChatSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstile } from '@/lib/turnstile';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { createAdminClient } from '@/lib/supabase';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';

/**
 * POST /api/chat/story-interview
 * Streams the trauma-informed story-development conversation for a
 * storytelling campaign. Mirrors /api/chat/interview but is scoped to a
 * specific (approved, storytelling) campaign and uses its prompt + usage terms.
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

  const parsed = parseBody(storyChatSchema, raw);
  if (!parsed.success) {
    return new Response(parsed.error, { status: 400 });
  }

  const { campaignSlug, messages, turnstileToken } = parsed.data;

  const identity = await resolveUsageIdentity(ip);

  if (process.env.TURNSTILE_SECRET_KEY) {
    // Storytelling is lenient on a MISSING token: an organization's testers hit
    // "CAPTCHA verification failed" on 2026-10-09 because their network never
    // produced a Turnstile token. These routes are rate limited per IP and
    // daily-quota'd, and the org reviews every story, so a missing token is
    // allowed; a token that is present but invalid is still rejected.
    const valid = await verifyTurnstile(turnstileToken || '', { strict: false });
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

  // Load the campaign so the guide stays on-topic and honest about usage.
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, headline, description, story_prompt, usage_statement, campaign_type, approval_status, language')
    .in('slug', campaignSlugCandidates(campaignSlug))
    .eq('approval_status', 'approved')
    .eq('campaign_type', 'storytelling')
    .single();

  if (!campaign) {
    return new Response('Campaign not found', { status: 404 });
  }

  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
  // The model leads the interview and words each question. Code decides the
  // fixed lines, the ask, when to stop, and rejects wordings that break a hard
  // guard (storyGuideTurn).
  try {
    // The subject the ask names, in the campaign's own topic phrase (cached per campaign).
    const topic = await getCampaignTopic({ id: campaign.id, headline: campaign.headline, description: campaign.description, language: campaign.language });
    const turn = await storyGuideTurn({
      campaign,
      topic,
      messages,
      // Sufficiency is one judgement for the app's default generation model; any failure means "continue".
      judge: (system, user) => callClaude(system, user, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'story-guide-judge' }),
      // The per-question steering verdict (enough / missing / next) runs on Haiku 4.5; STORY_STEER_MODEL=sonnet puts it back on the default model.
      steer: (system, user) => callClaude(system, user, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'story-guide-steer', ...(process.env.STORY_STEER_MODEL === 'sonnet' ? {} : { model: 'claude-haiku-4-5-20251001' }) }),
      complete: (system, msgs, max, feature) => readWhole(callClaudeStreamFast(system, msgs, max, undefined, feature)),
    });
    return new Response(fixedTextStream(turn.reply), { headers });
  } catch (err) {
    console.error('Story interview chat API error:', err);
    return new Response('Something went wrong', { status: 500 });
  }
}
