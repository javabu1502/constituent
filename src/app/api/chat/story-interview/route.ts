import { callClaudeStreamFast, fixedTextStream, mapWholeStream, readWhole } from '@/lib/claude-stream';
import { buildStoryInterviewPrompt, storyGuideServerReply, storyGuideCheckedReply, storyGuideClosedTooEarly, stripEchoedCount, STORY_RETRY_DIRECTIVE } from '@/lib/story-interview-prompt';
import { deDash } from '@/lib/claude';
import { storyChatSchema, parseBody } from '@/lib/schemas';
import { tellerWordCount } from '@/lib/copy/storyteller';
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
    .select('headline, description, story_prompt, usage_statement, campaign_type, approval_status, language')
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
  // The question budget is counted here, not judged by the model. Once it
  // is spent the reply is fixed and the model is not called.
  const fixed = storyGuideServerReply(campaign, messages);
  if (fixed) return new Response(fixedTextStream(fixed), { headers });

  const userTurns = messages.filter((m) => m.role === 'user').length;
  const systemPrompt = buildStoryInterviewPrompt(campaign, userTurns, tellerWordCount(messages), messages);

  try {
    const raw = callClaudeStreamFast(systemPrompt, messages, 300);
    // Every reply is read to the end before it is shown, so a closing
    // sentence the storyteller has not earned yet never reaches them.
    const stream = mapWholeStream(raw, async (text) => {
      text = stripEchoedCount(deDash(text));
      if (!storyGuideClosedTooEarly(text, messages)) return text;
      // One retry with a correction, so the storyteller gets a question and
      // not a dead-end notice. The checked reply is the fallback.
      const again = await readWhole(callClaudeStreamFast(systemPrompt + STORY_RETRY_DIRECTIVE, messages, 300));
      return storyGuideCheckedReply(stripEchoedCount(deDash(again)), messages);
    });
    return new Response(stream, { headers });
  } catch (err) {
    console.error('Story interview chat API error:', err);
    return new Response('Something went wrong', { status: 500 });
  }
}
