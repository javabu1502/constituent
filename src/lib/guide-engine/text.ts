/** Small text helpers shared by the engine modules. */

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
  'a an the and or of to in on for with at by from is are was were be been being do does did would could should it its this that these those you your yours they their them we our us i my me mine he his him she her have has had what how why when where who which about any as if so than then there here also can will just very really too not no yes up out into over more most some such own much many'.split(' '),
);
export const ES_STOP = new Set(
  'el la los las un una unos unas de del al y o en con por para que como es son fue su sus mi mis tu tus se lo le les me te nos a ha han he hay muy pero si no mas esto eso esta este cuando donde quien usted ustedes'.split(' '),
);

/** A light stem: "drives", "driving" and "drive" agree, and so do "vehicle" and "vehicles". */
export function stem(w: string): string {
  return w.replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? '' : m)).replace(/e$/, '');
}

/** Content words (3+ letters), lightly stemmed, with stop words and `extraStop` removed. */
export function contentStems(t: string, extraStop: Set<string> = new Set()): string[] {
  return (norm(t).match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !STOP.has(w) && !ES_STOP.has(w) && !extraStop.has(w))
    .map(stem);
}

/** Sentences, split after . ! ? when a capital, digit, quote or inverted mark follows. */
export function sentences(t: string): string[] {
  return t
    .split(/\n+/)
    .flatMap((line) => line.replace(/\s+/g, ' ').trim().split(/(?<=[.!?？])\s+(?=[¿¡"“'A-ZÁÉÍÓÚÑ0-9])/u))
    .map((x) => x.trim())
    .filter(Boolean);
}
