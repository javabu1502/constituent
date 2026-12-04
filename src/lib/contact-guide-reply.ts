/**
 * Checks a /contact guide reply that is meant to be a question, before the
 * person sees it: no hand-off JSON, no filler opener, no near-repeat of an
 * earlier question. Retried once; if it still fails the answer is null and the server hands
 * off. There is no stock question.
 */
import { isNearRepeat } from './guide-engine/validate';
import { questionIntent, SAY_LINES, type QuestionIntent } from './guide-questions';
import { cleanQuestionText, fixedAskQuestion, questionFault, type Lang } from './contact-guide-guards';

/** The greeting already told them they can skip anything, so no question repeats it. */
export function stripSkipSuffix(text: string): string {
  return text.replace(/\s*(You can skip (this|it)\.?|Puede omitirlo\.?|Puede saltarlo\.?)\s*$/i, '').trim();
}

/**
 * A question for this intent was already asked, or it is a near-repeat in
 * wording. Same intent class counts as the same question, whatever the
 * pronouns or topic phrase.
 */
export function repeatsEarlier(question: string, earlier: string[]): boolean {
  const intent = questionIntent(question);
  if (intent) return earlier.some((e) => questionIntent(e) === intent);
  // A question of no known kind is compared by wording.
  return isNearRepeat(question, earlier.map(stripSkipSuffix), '', 'overlap');
}

/** Two questions in one: two question marks, or a second clause opened by "and what/how". */
export function isCompound(text: string): boolean {
  return (text.match(/\?/g) ?? []).length >= 2 || /,\s*(and|y)\s+(what|how|which|who|when|where|qu[eé]|c[oó]mo|cu[aá]l)\b/i.test(text);
}

/** Dashes of any kind become a comma, as a last resort in guide text. */
export function stripDashes(text: string): string {
  return text.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ');
}

export interface GuardTrace {
  stage: 'first' | 'retry';
  text: string;
  /** The rule the line broke and the exact words, or null when it passed. */
  fault: { code: string; quoted: string } | null;
}

export async function guardedContactQuestion(opts: {
  /** The guide's earlier questions (not the greeting). */
  earlier: string[];
  /** Facts already given, named in the retry. */
  facts?: string[];
  call: (extra?: string) => Promise<string>;
  /** The kind of question the code says is due; any other known kind is retried. */
  expect?: QuestionIntent | null;
  /** True when the person's words already answer this question. */
  isAnswered?: (question: string) => Promise<boolean>;
  /** Their own turns, for the stated-fact check. */
  ownTurns?: string[];
  /** The language of their latest message. */
  lang?: Lang;
  questionBack?: boolean;
  ackSentence?: boolean;
  /** Receives every line tried and what failed it. */
  trace?: GuardTrace[];
}): Promise<string | null | { answered: string }> {
  const { earlier, call, facts = [], isAnswered, expect = null, ownTurns = [], lang = 'en', questionBack, ackSentence, trace } = opts;
  const check = (raw: string, stage: 'first' | 'retry'): { text: string; fix: string | null } => {
    const cleaned = cleanQuestionText(raw);
    const fault = cleaned.fix ? { code: 'filler', quoted: raw.trim().slice(0, 60), fix: cleaned.fix } : questionFault(cleaned.text, { earlier: earlier.map(stripSkipSuffix), expect, ownTurns, lang, facts, questionBack, ackSentence });
    trace?.push({ stage, text: cleaned.text, fault: fault ? { code: fault.code, quoted: fault.quoted } : null });
    return { text: cleaned.text, fix: fault ? `${fault.fix} The failing words were: "${fault.quoted}".` : null };
  };
  // A question whose answer is already in the transcript is discarded, not sent.
  const settle = async (r: { text: string; fix: string | null }) => (!r.fix && isAnswered && (await isAnswered(r.text)) ? { answered: r.text } : r.fix ? null : r.text);
  const first = check(await call(), 'first');
  if (!first.fix) return (await settle(first)) as string | { answered: string };
  const second = check(await call(first.fix), 'retry');
  if (!second.fix) return (await settle(second)) as string | { answered: string };
  // The caller hands off when an ask exists, else sends the fixed ask question.
  return null;
}

/** The fixed lines used when the model's own wording failed twice: a topic question or the ask question. Never a personal or detail question. */
export function templatedQuestion(missing: 'issue' | 'ask', language: Lang): string {
  return missing === 'issue' ? SAY_LINES[language].topic_question : fixedAskQuestion(language);
}
