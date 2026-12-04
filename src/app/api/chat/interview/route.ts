import { callClaude } from '@/lib/claude';
import { callClaudeStreamFast, fixedTextStream } from '@/lib/claude-stream';
import { contactGuideTurn, type Transcript } from '@/lib/contact-guide-turn';
import { JUDGE_MAX_TOKENS } from '@/lib/guide-engine';
import { CONTACT_GUIDE_MAX_TOKENS } from '@/lib/interview-system-prompt';
import { chatRequestSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstile } from '@/lib/turnstile';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';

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

  const parsed = parseBody(chatRequestSchema, raw);
  if (!parsed.success) {
    return new Response(parsed.error, { status: 400 });
  }

  const { messages, turnstileToken } = parsed.data;

  const identity = await resolveUsageIdentity(ip);

  // Bot protection: anonymous requests must pass Turnstile; signed-in users get the lenient path
  if (process.env.TURNSTILE_SECRET_KEY) {
    const valid = await verifyTurnstile(turnstileToken || '', { strict: !identity.userId });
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

  // Every decision about the turn (which piece, whether to hand off, every fixed
  // line) is made in code by contactGuideTurn (src/lib/guide-engine). The model
  // only words the one question it is given, and the hand-off block is built in
  // code from the person's own answers.
  //
  // No bill research is added to the prompt. The lookup returned the same
  // five recent bills whatever the topic, and the guide presented them as
  // related (live test, 2026-12-02). The guide mentions no bill the person
  // did not bring up.
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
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
    const turn = await contactGuideTurn({
      messages: messages as Transcript[],
      // Sufficiency is a judgment for the app's default generation model; any failure falls back to the code rule.
      judge: (system, user) => callClaude(system, user, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'contact-guide-judge' }),
      complete: (system, turns) => readAll(callClaudeStreamFast(system, turns, CONTACT_GUIDE_MAX_TOKENS, undefined, 'contact-interview')),
    });
    // Nothing new to say (the person keeps sending "just write it"): the panel shows no new message for a 204.
    if (turn.kind === 'none' || turn.reply === null) return new Response(null, { status: 204 });
    return new Response(fixedTextStream(turn.reply), { headers });
  } catch (err) {
    console.error('Interview chat API error:', err);
    return new Response('Something went wrong', { status: 500 });
  }
}
