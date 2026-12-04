/**
 * Every number in a text, as normalized digit strings, whether written as
 * digits or spoken: "$1,375", "twenty-five", "thirteen fifty" (1350), "nine
 * hundred" (900), "ten k" (10000) and "1.4k" (1400) all come out as digits.
 * The story draft check compares what the teller said with what the draft
 * says, so a spoken amount must read as the same number on both sides.
 */

const NUM = /\$?\d[\d,.]*/g;
const norm = (n: string) => n.replace(/[,$]/g, '').replace(/\.$/, '');

// Number words from two upward. "one", "a", "un" and "una" are left alone:
// they read as articles far more often than as counts.
const UNITS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  doce: 12, trece: 13, catorce: 14, quince: 15, dieciséis: 16, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
};
const ONES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  uno: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
};
// \b is ASCII-only in JavaScript, so "tenía" read as "ten" + a boundary. These guard on letters of any alphabet.
const L_BEFORE = '(?<![\\p{L}\\p{N}_])';
const L_AFTER = '(?![\\p{L}\\p{N}_])';
const TENS_RE = new RegExp(`${L_BEFORE}(${Object.keys(TENS).join('|')})(?:[ -]y[ -]|[ -])(${Object.keys(ONES).join('|')})${L_AFTER}`, 'giu');
const UNITS_RE = new RegExp(`${L_BEFORE}(${Object.keys(UNITS).join('|')})${L_AFTER}`, 'giu');
// Spanish "once" (11) only before a counted noun; English "once" ("once a week") is not a number.
const ONCE_ES_RE = new RegExp(`${L_BEFORE}once(?=\\s+(?:a[ñn]os|meses|semanas|d[ií]as|horas|d[oó]lares|pesos|personas|ni[ñn]os|veces|mil|millas|familias|casas|hijos)${L_AFTER})`, 'iu');

// English spoken amounts. Spanish stays word by word.
const EN_VALUE: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const EN_MULT: Record<string, number> = { hundred: 100, thousand: 1000, grand: 1000, k: 1000 };
const EN_WORD = [...Object.keys(EN_VALUE), ...Object.keys(EN_MULT)].join('|');
// A run of number words that holds a multiplier: "nine hundred", "twenty five hundred", "ten k", "one thousand two hundred".
const MAGNITUDE_RE = new RegExp(`${L_BEFORE}(?:${EN_WORD})(?:[\\s-]+(?:and[\\s-]+)?(?:${EN_WORD}))*${L_AFTER}`, 'giu');
const TEENS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen';
const TENS_EN = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const ONES_EN = 'one|two|three|four|five|six|seven|eight|nine';
// "thirteen fifty" is 1350 and "nineteen ninety" is 1990: a teen, then a tens word, then maybe a ones word.
const PAIR_RE = new RegExp(`${L_BEFORE}(${TEENS})[\\s-]+(${TENS_EN})(?:[\\s-]+(${ONES_EN}))?${L_AFTER}`, 'giu');

function magnitudeValue(phrase: string): number | null {
  const tokens = phrase.toLowerCase().split(/[\s-]+/).filter((t) => t && t !== 'and');
  if (!tokens.some((t) => t in EN_MULT)) return null;
  let total = 0;
  let cur = 0;
  for (const t of tokens) {
    if (t in EN_VALUE) cur += EN_VALUE[t];
    else if (t === 'hundred') cur = (cur || 1) * 100;
    else {
      total += (cur || 1) * 1000;
      cur = 0;
    }
  }
  return total + cur;
}

/** Every number in a text, as normalized digit strings. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  // "10k" and "$2.5k" are 10000 and 2500, however the draft writes them.
  text = text.replace(/\$?(\d[\d,]*(?:\.\d+)?)\s?k\b/gi, (_m, d: string) => ` ${Math.round(parseFloat(d.replace(/,/g, '')) * 1000)} `);
  for (const n of text.match(NUM) ?? []) {
    const v = norm(n);
    if (v) out.add(v);
  }
  let lower = text.toLowerCase();
  lower = lower.replace(MAGNITUDE_RE, (m) => {
    const v = magnitudeValue(m);
    if (v === null) return m;
    out.add(String(v));
    return ' ';
  });
  lower = lower.replace(PAIR_RE, (_m, teen: string, tens: string, ones?: string) => {
    out.add(String(EN_VALUE[teen] * 100 + EN_VALUE[tens] + (ones ? EN_VALUE[ones] : 0)));
    return ' ';
  });
  const compounds = lower.replace(TENS_RE, (_m, tens: string, ones: string) => {
    out.add(String(TENS[tens] + ONES[ones]));
    return ' ';
  });
  for (const m of compounds.match(UNITS_RE) ?? []) out.add(String(UNITS[m.toLowerCase()]));
  if (ONCE_ES_RE.test(compounds)) out.add('11');
  return out;
}
