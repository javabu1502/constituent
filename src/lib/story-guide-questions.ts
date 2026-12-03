/**
 * What the story guide has already asked, decided in code. A piece of the
 * interview is closed once its question was asked and the storyteller replied
 * with something other than a decline, whatever any model check says. The
 * server never sends a guide message that repeats an earlier one, and never
 * sends an interviewer-style opener that presupposes what the teller did not say.
 */
import { classifyAnswer, ASK_QUESTION_RE } from './copy/storyteller';

type Msgs = ReadonlyArray<{ role: string; content: string }>;

/** True when a guide question is the one that asks what they want a
 *  decision-maker to understand or do. */
export function isAskQuestion(text: string): boolean {
  return /[?？]/.test(text) && ASK_QUESTION_RE.test(text);
}

/** The ask question was asked and the storyteller replied with something
 *  other than a decline. The ask piece is then closed: never ask it again,
 *  and the closing sentence no longer waits on any model check. */
export function askAnswered(messages: Msgs): boolean {
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant' || !isAskQuestion(m.content)) continue;
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    if (reply && classifyAnswer(reply.content) !== 'decline') return true;
  }
  return false;
}

const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Guide questions already sent, after the greeting. */
export function earlierGuideQuestions(messages: Msgs): string[] {
  return messages.filter((m, i) => i > 0 && m.role === 'assistant' && /[?？]/.test(m.content)).map((m) => m.content.trim());
}

/** The same question, or close to it: identical once normalised, or the same
 *  intent class (the ask), or nearly the same words. */
export function sameQuestion(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (isAskQuestion(a) && isAskQuestion(b)) return true;
  const sx = new Set(x.split(' '));
  const sy = new Set(y.split(' '));
  let both = 0;
  sx.forEach((w) => sy.has(w) && both++);
  return both / (sx.size + sy.size - both) >= 0.75;
}

/** True when the reply repeats any earlier guide question. */
export function isRepeatQuestion(reply: string, messages: Msgs): boolean {
  if (!/[?？]/.test(reply)) return false;
  return earlierGuideQuestions(messages).some((q) => sameQuestion(reply, q));
}

const BANNED_OPENER_RE =
  /^\W*(walk me through|walk us through|talk me through|take me through|tell me more|can you tell me more|could you tell me more|tell us more|help me understand|what happened that (led|made|got|caused)|what led you to (think|feel|say|consider)|when did you (first )?(realize|realise|notice|decide|know)|what was it like when you|c[oó]mo se sinti[oó] cuando|cu[eé]nteme m[aá]s|d[ií]game m[aá]s|cu[aá]ndo se dio cuenta)/i;
const REALIZE_RE = /\bfeel that way\b|\b(become|became|becomes) clear\b|\bdid you (first )?(realize|realise|notice)\b|\bse dio cuenta\b/i;
const STANDS_OUT_RE = /\bis there (a|one) (time|moment|day)\b.{0,40}\b(stands?|stood) out\b|\balg[uú]n (momento|d[ií]a) que (le )?(destaque|recuerde)\b/i;

/** An interviewer-style opener or a presupposing clause the guide must not use.
 *  "Is there a time that stands out" is only banned when the teller's first
 *  answer already described their situation (10 or more words). */
export function bannedQuestionShape(reply: string, messages: Msgs): boolean {
  if (BANNED_OPENER_RE.test(reply) || REALIZE_RE.test(reply)) return true;
  if (STANDS_OUT_RE.test(reply)) {
    const first = messages.find((m) => m.role === 'user')?.content ?? '';
    return first.split(/\s+/).filter(Boolean).length >= 10;
  }
  return false;
}

/** Appended for one retry when the reply repeated a question or used a banned shape. */
export function questionRetryDirective(messages: Msgs, why: { repeat: boolean; banned: boolean }): string {
  const asked = earlierGuideQuestions(messages).map((q) => `- ${q}`);
  const said = messages.filter((m) => m.role === 'user').map((m) => `- ${m.content.trim().replace(/\s+/g, ' ')}`);
  return `\n\n## CORRECTION\n${why.repeat ? 'Your last attempt repeated a question already asked. Never ask any of these again, or anything close to them:\n' + asked.join('\n') + '\n' : ''}${why.banned ? 'Your last attempt used a banned shape ("Walk me through", "Tell me more about", "When did you realize", "Is there a time that stands out", or a clause about something they did or felt that they did not say). ' : ''}Ask one plain, concrete question, one sentence, answerable in a few words, built on their last answer, that mentions nothing they did not say. What they have said:\n${said.join('\n')}`;
}
