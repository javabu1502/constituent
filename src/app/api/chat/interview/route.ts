import { callClaude } from '@/lib/claude';
import { callClaudeStreamFast, fixedTextStream, readWhole } from '@/lib/claude-stream';
import { contactGuideTurn } from '@/lib/contact-guide-turn';
import { chatRequestSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstile } from '@/lib/turnstile';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { errInfo } from '@/lib/safe-log';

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

  // The turn is decided and checked in code (src/lib/contact-guide-turn.ts):
  // the model words each question and writes the hand-off block, and every
  // line it writes is validated before the person sees it. The budget is four
  // questions in all, counted from the transcript.
  //
  // No bill research is added to the prompt. The lookup returned the same
  // five recent bills whatever the topic, and the guide presented them as
  // related (live test, 2026-12-02). The guide now mentions no bill the
  // person did not bring up.
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
  };
  const typed = messages as { role: 'user' | 'assistant'; content: string }[];

  try {
    const turn = await contactGuideTurn(typed, {
      complete: (system, msgs, maxTokens, prefill) => readWhole(callClaudeStreamFast(system, msgs, maxTokens, prefill, 'contact-interview')),
      crisisCall: (system, user) => callClaude(system, user, 60, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'contact-crisis-check' }),
    });
    // Nothing new to say: the panel shows no new message for a 204.
    if (turn.text === null) return new Response(null, { status: 204 });
    return new Response(fixedTextStream(turn.text), { headers });
  } catch (err) {
    console.error('Interview chat API error:', errInfo(err));
    return new Response('Something went wrong', { status: 500 });
  }
}
