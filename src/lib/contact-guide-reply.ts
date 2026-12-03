/**
 * Checks a /contact guide reply that is meant to be a question, before the
 * person sees it: no hand-off JSON, no filler opener, no near-repeat of an
 * earlier question. Retried once; then a plain question for what is missing, or null (hand off)
 * when the model keeps repeating itself.
 */
import { stripFiller, isNearRepeat } from './campaign-guide-reply';
import type { InterviewMissing } from './interview-system-prompt';

const NO_JSON = 'Your last reply was the hand-off block, which is not allowed yet. Reply with exactly one question instead, built on what they just said.';
const NO_FILLER = 'Your last reply began with a lead-in such as "I understand" or "Thank you". Begin with the question word itself.';
const NO_REPEAT = 'Your last reply repeated an earlier question in other words. Ask for something different that is still missing.';

/** The plain question for each missing piece, used when the model fails twice. */
export const CONTACT_QUESTIONS: Record<'en' | 'es', Record<InterviewMissing, string>> = {
  en: {
    issue: 'What do you want to write to your officials about?',
    ask: 'What do you want your officials to do about this?',
    personal: 'What has this meant for you?',
    detail: 'What is one specific thing about that, such as how much or how long?',
    unknown: 'What do you want your officials to do about this?',
  },
  es: {
    issue: '¿Sobre qué quiere escribirles a sus funcionarios?',
    ask: '¿Qué quiere que hagan sus funcionarios al respecto?',
    personal: '¿Qué ha significado esto para usted?',
    detail: '¿Puede darme un dato concreto sobre eso, como una cantidad o cuánto tiempo?',
    unknown: '¿Qué quiere que hagan sus funcionarios al respecto?',
  },
};

/** Said when nothing but "just write it" has come in: no hand-off is possible. */
export const NEED_A_TOPIC: Record<'en' | 'es', string> = {
  en: 'A few words about the topic is all I need.',
  es: 'Con unas pocas palabras sobre el tema basta.',
};

/** The greeting already told them they can skip anything, so no question repeats it. */
export function stripSkipSuffix(text: string): string {
  return text.replace(/\s*(You can skip (this|it)\.?|Puede omitirlo\.?|Puede saltarlo\.?)\s*$/i, '').trim();
}

export async function guardedContactQuestion(opts: {
  missing: InterviewMissing;
  language: 'en' | 'es';
  /** The guide's earlier questions (not the greeting). */
  earlier: string[];
  call: (extra?: string) => Promise<string>;
}): Promise<string | null> {
  const { missing, language, earlier, call } = opts;
  const check = (raw: string): { text: string; fix: string | null } => {
    const stripped = stripFiller(stripSkipSuffix(raw.trim()));
    if (stripped === null) return { text: raw.trim(), fix: NO_FILLER };
    if (/"ready"\s*:\s*true|```/.test(stripped)) return { text: stripped, fix: NO_JSON };
    if (isNearRepeat(stripped, earlier.map(stripSkipSuffix), '', 'overlap')) return { text: stripped, fix: NO_REPEAT };
    return { text: stripped, fix: null };
  };
  const first = check(await call());
  if (!first.fix) return first.text;
  const second = check(await call(first.fix));
  if (!second.fix) return second.text;
  // Asking the same thing a third way is worse than moving on.
  if (second.fix === NO_REPEAT) return null;
  return CONTACT_QUESTIONS[language][missing];
}
