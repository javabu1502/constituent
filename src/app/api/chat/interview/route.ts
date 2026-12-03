import { appendToSystem } from '@/lib/system-blocks';
import { callClaudeStreamFast, fixedTextStream } from '@/lib/claude-stream';
import { assessContactNeeds, questionAlreadyAnswered } from '@/lib/campaign-guide-needs';
import { campaignGuideProgress } from '@/lib/campaign-interview-prompt';
import { guardedContactQuestion, templatedQuestion } from '@/lib/contact-guide-reply';
import { SAY_LINES, questionIntent, hasRequest, type QuestionIntent } from '@/lib/guide-questions';
import { looksSpanish } from '@/lib/interview-handoff';
import { INTERVIEW_HANDOFF_PREFILL, interviewTurnDirective, planInterviewReply, contactNeedsCanMatter } from '@/lib/interview-system-prompt';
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
  // Skipped when the person is revising a hand-off already shown: nothing reads the flags then.
  const needs = progress.words > 0 && contactNeedsCanMatter(messages) ? await assessContactNeeds(ownTurns) : null;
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
  const earlier = messages.slice(1).filter((m) => m.role === 'assistant').map((m) => m.content);
  const typed = messages as { role: 'user' | 'assistant'; content: string }[];

  try {
    const language: 'en' | 'es' = looksSpanish(ownTurns.join(' ')) ? 'es' : 'en';
    // A candidate question whose answer is already in the transcript is
    // discarded, its piece is closed, and the next missing piece is asked.
    const discarded: QuestionIntent[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const { systemPrompt, system, prefill, decision } = planInterviewReply(messages, needs, discarded);
      // Nothing but "just write it" so far, or no issue after every question:
      // no hand-off is possible, so the server says what is needed itself.
      if (decision.mode === 'say') {
        // Nothing new to say: the panel shows no new message for a 204.
        if (!decision.say) return new Response(null, { status: 204 });
        return new Response(fixedTextStream(SAY_LINES[language][decision.say]), { headers });
      }
      if (decision.mode === 'handoff') {
        return new Response(callClaudeStreamFast(system, typed, 600, prefill, 'contact-interview'), { headers });
      }
      const reply = await guardedContactQuestion({
        earlier,
        facts: decision.facts,
        expect: ({ issue: 'topic', ask: 'ask', personal: 'personal', detail: 'detail', unknown: null } as const)[decision.missing ?? 'unknown'],
        call: (extra) => readAll(callClaudeStreamFast(extra ? appendToSystem(system, `\n\n## CORRECTION\n${extra}`) : system, typed, 300, undefined, 'contact-interview')),
        // An ask question counts as answered only when their words literally hold a request.
        isAnswered: async (q) => (questionIntent(q) === 'ask' && !hasRequest(ownTurns.join(' ')) ? false : questionAlreadyAnswered(q, ownTurns)),
      });
      if (reply !== null && typeof reply === 'object') {
        const intent = questionIntent(reply.answered);
        if (intent && !discarded.includes(intent)) { discarded.push(intent); continue; }
        break; // cannot tell which piece it was: hand off below
      }
      if (typeof reply === 'string') return new Response(fixedTextStream(reply), { headers });
      break; // still repeating itself (or answering with the block)
    }
    // The code says a question is due and the model would not write one (it
    // kept emitting the hand-off, or repeating): ask the templated question,
    // in the person's own words for the topic.
    const last = planInterviewReply(messages, needs, discarded);
    if (last.decision.mode === 'ask') {
      return new Response(fixedTextStream(templatedQuestion(last.decision.missing ?? 'unknown', last.decision.topic ?? null, language)), { headers });
    }
    return new Response(callClaudeStreamFast(last.system, typed, 600, last.prefill, 'contact-interview'), { headers });
  } catch (err) {
    console.error('Interview chat API error:', err);
    return new Response('Something went wrong', { status: 500 });
  }
}
