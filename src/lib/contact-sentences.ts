/**
 * Sentence splitting for the /contact guide. The shared `sentences()` in
 * guide-engine/text.ts splits after any period that a capital or digit follows, which cuts
 * "vote yes on H.R. 3514, the bill" after "H.R." (2026-12-04 independent check). This splitter
 * never splits after an abbreviation, initials or a single capital plus period, nor before a digit.
 */

const ABBREV_WORDS = 'Dr|Mr|Mrs|Ms|Mx|St|Ave|Blvd|Rd|No|Nos|Sr|Jr|Rev|Gov|Sen|Rep|Hon|Pres|Supt|Sgt|Capt|Lt|Col|Gen|Cmdr|Prof|Mt|Ft|Dept|Res|Const|Cong|Sec|Inc|Co|Corp|Ltd|vs|etc|approx|Sra|Srta|Lic|Ing|Dra';
const ENDS_IN_ABBREV = new RegExp(
  [
    '(?:^|[\\s(\\[“"\'])(?:[A-Za-z]\\.){1,}$', // H.R., S.B., U.S., S., J.R.
    '(?:^|[\\s(\\[“"\'])(?:[A-Za-z]{1,3}\\.){2,}[A-Za-z]{0,4}\\.$', // H.J.Res., S.J.R.
    `(?:^|[\\s(\\[“"'])(?:${ABBREV_WORDS})\\.$`,
    '\\b[ap]\\.m\\.$',
    '\\b[A-Z]\\.$',
  ].join('|'),
  'i',
);

/** Sentences: split after . ! ? when a capital, quote or inverted mark follows, never after an abbreviation and never before a digit. */
export function splitSentences(t: string): string[] {
  const out: string[] = [];
  for (const line of t.split(/\n+/)) {
    const pieces = line.replace(/\s+/g, ' ').trim().split(/(?<=[.!?？])\s+(?=[¿¡"“'A-ZÁÉÍÓÚÑ0-9])/u);
    let cur = '';
    for (const p of pieces) {
      if (!cur) { cur = p; continue; }
      const joins = ENDS_IN_ABBREV.test(cur) || (/\.$/.test(cur) && /^\d/.test(p));
      if (joins) cur = `${cur} ${p}`;
      else { out.push(cur); cur = p; }
    }
    if (cur) out.push(cur);
  }
  return out.map((x) => x.trim()).filter(Boolean);
}
