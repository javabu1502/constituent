/**
 * Checks a /contact guide reply that is meant to be a question, before the
 * person sees it: no hand-off JSON, no filler opener, no near-repeat of an
 * earlier question. Retried once; if it still fails the answer is null and the server hands
 * off. There is no stock question.
 */
import { stripFiller, isNearRepeat } from './campaign-guide-reply';
import { questionIntent } from './guide-questions';

const NO_JSON = 'Your last reply was the hand-off block, which is not allowed yet. Reply with exactly one question instead, built on what they just said.';
const NO_FILLER = 'Your last reply began with a lead-in such as "I understand" or "Thank you". Begin with the question word itself.';
const NO_COMPOUND = 'Your last reply asked two things in one. Ask exactly one thing, the one that is still missing.';
const NO_REPEAT = 'Your last reply repeated an earlier question in other words. Ask for something different that is still missing.';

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
  return /[?¿].*[?¿]/.test(text) || /,\s*(and|y)\s+(what|how|which|who|when|where|qu[eé]|c[oó]mo|cu[aá]l)\b/i.test(text);
}

/** Dashes of any kind become a comma, as a last resort in guide text. */
export function stripDashes(text: string): string {
  return text.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ');
}

export async function guardedContactQuestion(opts: {
  /** The guide's earlier questions (not the greeting). */
  earlier: string[];
  /** Facts already given, named in the retry. */
  facts?: string[];
  call: (extra?: string) => Promise<string>;
  /** True when the person's words already answer this question. */
  isAnswered?: (question: string) => Promise<boolean>;
}): Promise<string | null | { answered: string }> {
  const { earlier, call, facts = [], isAnswered } = opts;
  const check = (raw: string): { text: string; fix: string | null } => {
    const stripped = stripFiller(stripDashes(stripSkipSuffix(raw.trim())));
    if (stripped === null) return { text: raw.trim(), fix: NO_FILLER };
    if (/"ready"\s*:\s*true|```/.test(stripped)) return { text: stripped, fix: NO_JSON };
    if (isCompound(stripped)) return { text: stripped, fix: NO_COMPOUND };
    if (repeatsEarlier(stripped, earlier)) return { text: stripped, fix: NO_REPEAT + (facts.length ? ` Facts already given, never ask for them: ${facts.join('; ')}.` : '') };
    return { text: stripped, fix: null };
  };
  // A question whose answer is already in the transcript is discarded, not sent.
  const settle = async (r: { text: string; fix: string | null }) => (!r.fix && isAnswered && (await isAnswered(r.text)) ? { answered: r.text } : r.fix ? null : r.text);
  const first = check(await call());
  if (!first.fix) return (await settle(first)) as string | { answered: string };
  const second = check(await call(first.fix));
  if (!second.fix) return (await settle(second)) as string | { answered: string };
  // No stock line: the server hands off instead.
  return null;
}
