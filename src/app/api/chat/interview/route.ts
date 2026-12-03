import { callClaudeStreamFast, fixedTextStream } from '@/lib/claude-stream';
import { assessContactNeeds } from '@/lib/campaign-guide-needs';
import { campaignGuideProgress } from '@/lib/campaign-interview-prompt';
import { CONTACT_QUESTIONS, NEED_A_TOPIC, guardedContactQuestion } from '@/lib/contact-guide-reply';
import { looksSpanish } from '@/lib/interview-handoff';
import { INTERVIEW_HANDOFF_PREFILL, interviewTurnDirective, planInterviewReply } from '@/lib/interview-system-prompt';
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

  // The turn budget is counted here, not judged by the model: at most three
  // follow-up questions after the person's first message. On the turn after
  // that (or when the decision says so) the reply is seeded with the start of the hand-off block, so it can
  // only be the hand-off. A written budget alone was ignored in live tests.
  //
  // No bill research is added to the prompt. The lookup returned the same
  // five recent bills whatever the topic, and the guide presented them as
  // related (live test, 2026-12-02). The guide now mentions no bill the
  // person did not bring up.
  // The decision (hand off, or which question) is made here from the
  // transcript and one cheap yes/no check on the person's own words.
  const ownTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const progress = campaignGuideProgress(messages);
  const needs = progress.words > 0 ? await assessContactNeeds(ownTurns) : null;
  const { systemPrompt, prefill, decision } = planInterviewReply(messages, needs);
  const headers = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache',
  };

  try {
    const language: 'en' | 'es' = looksSpanish(ownTurns.join(' ')) || (decision.mode === 'say' && looksSpanish(ownTurns.join(' '))) ? 'es' : 'en';
    // Nothing but "just write it" so far, or no issue after every question:
    // no hand-off is possible, so the server says what is needed itself.
    if (decision.mode === 'say') {
      const text = decision.missing === 'issue' ? CONTACT_QUESTIONS[language].issue : NEED_A_TOPIC[language];
      return new Response(fixedTextStream(text), { headers });
    }
    if (decision.mode === 'handoff') {
      return new Response(callClaudeStreamFast(systemPrompt, messages, 600, prefill), { headers });
    }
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
    const earlier = messages.slice(1).filter((m) => m.role === 'assistant').map((m) => m.content);
    const reply = await guardedContactQuestion({
      missing: decision.missing ?? 'unknown',
      language,
      earlier,
      call: (extra) => readAll(callClaudeStreamFast(extra ? `${systemPrompt}\n\n## CORRECTION\n${extra}` : systemPrompt, messages as { role: 'user' | 'assistant'; content: string }[], 300)),
    });
    // Still repeating itself: hand off instead of asking a third way.
    // A missing issue or ask is always worth asking plainly; only the personal
    // question gives way to a hand-off.
    const askedAlready = decision.missing === 'ask' && earlier.some((e) => /officials? to do|hagan sus funcionarios/i.test(e));
    if (reply === null && !askedAlready && decision.missing !== 'personal' && decision.missing !== 'detail') {
      return new Response(fixedTextStream(CONTACT_QUESTIONS[language][decision.missing ?? 'unknown']), { headers });
    }
    if (reply === null) {
      return new Response(callClaudeStreamFast(systemPrompt.replace(/## THIS REPLY[\s\S]*$/, `## THIS REPLY\n${interviewTurnDirective(1, { mode: 'handoff', missing: null, reason: 'declined' })}`), messages, 600, INTERVIEW_HANDOFF_PREFILL), { headers });
    }
    return new Response(fixedTextStream(reply), { headers });
  } catch (err) {
    console.error('Interview chat API error:', err);
    return new Response('Something went wrong', { status: 500 });
  }
}
