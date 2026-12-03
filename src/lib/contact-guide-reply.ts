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

const FALLBACK: Record<'en' | 'es', Record<InterviewMissing, string>> = {
  en: {
    issue: 'Which issue do you want to write about?',
    ask: 'What do you want your officials to do about this?',
    personal: 'Is there anything about how this affects you that you want in the letter? You can skip this.',
    detail: 'Is there one detail from your own life that you want in the letter? You can skip this.',
    unknown: 'What do you want your officials to do about this?',
  },
  es: {
    issue: '¿Sobre qué tema quiere escribir?',
    ask: '¿Qué quiere que hagan sus funcionarios al respecto?',
    personal: '¿Hay algo sobre cómo esto le afecta que quiera incluir en la carta? Puede omitirlo.',
    detail: '¿Hay algún detalle de su propia vida que quiera incluir en la carta? Puede omitirlo.',
    unknown: '¿Qué quiere que hagan sus funcionarios al respecto?',
  },
};

export async function guardedContactQuestion(opts: {
  missing: InterviewMissing;
  language: 'en' | 'es';
  /** The guide's earlier questions (not the greeting). */
  earlier: string[];
  call: (extra?: string) => Promise<string>;
}): Promise<string | null> {
  const { missing, language, earlier, call } = opts;
  const check = (raw: string): { text: string; fix: string | null } => {
    const stripped = stripFiller(raw.trim());
    if (stripped === null) return { text: raw.trim(), fix: NO_FILLER };
    if (/"ready"\s*:\s*true|```/.test(stripped)) return { text: stripped, fix: NO_JSON };
    if (isNearRepeat(stripped, earlier, '')) return { text: stripped, fix: NO_REPEAT };
    return { text: stripped, fix: null };
  };
  const first = check(await call());
  if (!first.fix) return first.text;
  const second = check(await call(first.fix));
  if (!second.fix) return second.text;
  // Asking the same thing a third way is worse than moving on.
  if (second.fix === NO_REPEAT) return null;
  return FALLBACK[language][missing];
}
