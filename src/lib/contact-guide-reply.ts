/**
 * Checks a /contact guide reply that is meant to be a question, before the
 * person sees it: no hand-off JSON, no filler opener, no near-repeat of an
 * earlier question. Retried once; if it still fails the answer is null and the server hands
 * off. There is no stock question.
 */
import { stripFiller, isNearRepeat } from './guide-engine/validate';
import { questionIntent, type QuestionIntent } from './guide-questions';

const NO_JSON = 'Your last reply was the hand-off block, which is not allowed yet. Reply with exactly one question instead, built on what they just said.';
const NO_FILLER = 'Your last reply began with a lead-in such as "I understand" or "Thank you". Begin with the question word itself.';
const NO_COMPOUND = 'Your last reply asked two things in one. Ask exactly one thing, the one that is still missing.';
const wrongPiece = (expect: QuestionIntent) =>
  `Your last reply asked for the wrong thing. Ask only ${
    expect === 'personal' ? 'what the issue has meant for them, built from their own words, without assuming it happened to them (the ask is already known)'
    : expect === 'detail' ? 'for one specific about what they said (how much, how long, when)'
    : expect === 'ask' ? 'what they want their officials to do'
    : 'which issue they want to write about'}.`;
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
  return (text.match(/\?/g) ?? []).length >= 2 || /,\s*(and|y)\s+(what|how|which|who|when|where|qu[eé]|c[oó]mo|cu[aá]l)\b/i.test(text);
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
  /** The kind of question the code says is due; any other known kind is retried. */
  expect?: QuestionIntent | null;
  /** True when the person's words already answer this question. */
  isAnswered?: (question: string) => Promise<boolean>;
}): Promise<string | null | { answered: string }> {
  const { earlier, call, facts = [], isAnswered, expect = null } = opts;
  const check = (raw: string): { text: string; fix: string | null } => {
    const stripped = stripFiller(stripDashes(stripSkipSuffix(raw.trim())));
    if (stripped === null) return { text: raw.trim(), fix: NO_FILLER };
    if (/"ready"\s*:\s*true|```/.test(stripped)) return { text: stripped, fix: NO_JSON };
    if (isCompound(stripped)) return { text: stripped, fix: NO_COMPOUND };
    const kind = questionIntent(stripped);
    if (expect && kind && kind !== expect) return { text: stripped, fix: wrongPiece(expect) };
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

/**
 * The one templated question: used only when the model keeps answering with
 * the hand-off block (or repeating itself) while the code says a question is
 * due. It uses the person's own words for the topic.
 */
export function templatedQuestion(missing: 'issue' | 'ask' | 'personal' | 'detail' | 'unknown', topic: string | null, language: 'en' | 'es'): string {
  const raw = (topic ?? '').trim().replace(/[.?!]+$/, '');
  // The person's words can be a clause ("rent is too high"), which reads
  // wrongly after "about". A noun phrase cannot be told from a clause here,
  // so the fallback never quotes it and says "this".
  void raw;
  const t = '';
  if (language === 'es') {
    const about = t ? `sobre ${t}` : 'al respecto';
    if (missing === 'personal') return '¿Qué ha significado esto para usted?';
    if (missing === 'detail') return `¿Puede darme un dato concreto ${t ? `sobre ${t}` : 'sobre eso'}, como una cantidad o cuánto tiempo?`;
    if (missing === 'issue') return '¿Sobre qué quiere escribirles a sus funcionarios?';
    return `¿Qué quiere que hagan sus funcionarios ${about}?`;
  }
  const about = t ? `about ${t}` : 'about this';
  if (missing === 'personal') return 'What has this meant for you?';
  if (missing === 'detail') return `Can you give one specific ${t ? `about ${t}` : 'about that'}, such as how much or how long?`;
  if (missing === 'issue') return 'What do you want to write to your officials about?';
  return `What do you want your officials to do ${about}?`;
}
