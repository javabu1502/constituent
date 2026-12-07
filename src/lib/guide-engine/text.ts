/** Small text helpers shared by the engine modules. */
import { splitSentences } from '../sentences';

export const wordCount = (t: string): number => t.split(/\s+/).filter(Boolean).length;

/** Lower-case, accents stripped, punctuation to spaces. */
export const norm = (t: string): string =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9$%\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const STOP = new Set(
  'a an the and or of to in on for with at by from is are was were be been being do does did would could should it its this that these those you your yours they their them we our us i my me mine he his him she her have has had what how why when where who which about any as if so than then there here also can will just very really too not no yes up out into over more most some such own much many after before during within instead while until through near ago currently usually daily left over'.split(' '),
);
export const ES_STOP = new Set(
  'el la los las un una unos unas de del al y o en con por para que como es son fue su sus mi mis tu tus se lo le les me te nos a ha han he hay muy pero si no mas esto eso esta este cuando donde quien usted ustedes'.split(' '),
);

/** A light stem: "drives", "driving" and "drive" agree, and so do "vehicle" and "vehicles". */
const STOP_STEMS = new Set<string>();

export function stem(w: string): string {
  return w.replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? '' : m)).replace(/e$/, '');
}

/** Content words (3+ letters), lightly stemmed, with stop words and `extraStop` removed. */
export function contentStems(t: string, extraStop: Set<string> = new Set()): string[] {
  if (!STOP_STEMS.size) for (const w of [...STOP, ...ES_STOP]) STOP_STEMS.add(stem(w));
  return (norm(t).match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !STOP.has(w) && !ES_STOP.has(w) && !extraStop.has(w))
    .map(stem)
    // "having" and "have" are the same function word.
    .filter((w) => !STOP_STEMS.has(w));
}

/** Sentences, split after . ! ? when a capital, digit, quote or inverted mark follows. Never cuts a bill number or abbreviation (see sentences.ts). */

export const sentences = splitSentences;

/** Words that make the clause before an instruction a report of someone's speech ("I told the clerk, just write it down"). */
const REPORTED_SPEECH = /\b(told|tell|tells|telling|said|says|say|asked|ask|asks|wrote|write|begged|replied|answered|dijo|dije|dice|pidi[oó]|ped[ií]|le dije|me dijo)\b[^,;.!?]*$/i;

/**
 * The only place an instruction to "just write it" counts: the whole reply, or its final clause
 * (after the last sentence break or comma), at most `maxWords` long, with trailing thanks ignored.
 * A clause in the middle of a story, or one that quotes what the person told someone else, is not an instruction.
 * Returns that clause, or null.
 */
export function instructionClause(text: string, maxWords = 8): string | null {
  const frags = text.split(/[.!?;,\n]+/).map((f) => f.trim()).filter(Boolean);
  while (frags.length > 1 && /^(thanks|thank you|please|gracias|por favor)$/i.test(frags[frags.length - 1])) frags.pop();
  const tail = frags[frags.length - 1];
  if (!tail || wordCount(tail) > maxWords) return null;
  const before = frags[frags.length - 2];
  if (before && REPORTED_SPEECH.test(before)) return null;
  return tail;
}
