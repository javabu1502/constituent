/**
 * Shared checks for the string tables: every English entry has a Spanish
 * one, the Spanish is not the English left in place, and none of the usual
 * English function words survive in the Spanish.
 */
export type Table = Record<string, unknown>;

const ENGLISH_WORDS = [
  'the', 'and', 'your', 'you', 'we', 'is', 'are', 'for', 'with', 'this', 'that', 'from', 'to', 'of', 'in', 'on',
  'not', 'was', 'will', 'can', 'could', 'please', 'press', 'send', 'letter', 'letters', 'officials', 'official',
  'office', 'address', 'name', 'email', 'bill', 'now', 'next', 'back', 'edit', 'sent', 'it', 'or', 'a', 'be',
  'has', 'have', 'who', 'what', 'where', 'when', 'copy', 'copied', 'open', 'call', 'view', 'read', 'write',
];

/** Words that are the same in both languages or are proper names. */
const SHARED = new Set(['sen.', 'rep.', 'my', 'democracy', 'zip', 'x', 'facebook', 'bluesky', 'whatsapp', 'zz']);

export function englishWordsIn(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z]+(?:\.[a-z]+)?/g) ?? [];
  return words.filter((w) => ENGLISH_WORDS.includes(w) && !SHARED.has(w) && !isSpanishHomograph(w));
}

// "a" and "in" are real Spanish words in some places ("a los", "en"); only
// "a" collides. It is never counted.
function isSpanishHomograph(w: string): boolean {
  return w === 'a' || w === 'no' || w === 'ha';
}

const SAMPLE = ['Zz', 'Zz', 'Zz', 'Zz'];

/** Every leaf as text: functions are called with placeholder arguments. */
export function leaves(table: Table, prefix = ''): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(table)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.push([path, v]);
    else if (typeof v === 'function') {
      const fn = v as (...a: unknown[]) => unknown;
      try {
        out.push([`${path}()`, String(fn(...SAMPLE))]);
      } catch {
        // a function that wants a number: the second call covers it
      }
      try {
        out.push([`${path}(1)`, String(fn(1, 1, 1, 1))]);
      } catch {
        // a function that wants a string: the first call covers it
      }
    } else if (Array.isArray(v)) v.forEach((x, i) => out.push([`${path}[${i}]`, String(x)]));
    else if (v && typeof v === 'object') out.push(...leaves(v as Table, path));
  }
  return out;
}

/**
 * Compare an English table with its Spanish one. `same` lists the leaves that
 * may be identical in both (a place name, a sample number).
 */
export function compareTables(en: Table, es: Table, same: string[] = []): string[] {
  const problems: string[] = [];
  const enKeys = Object.keys(en).sort();
  const esKeys = Object.keys(es).sort();
  if (enKeys.join('|') !== esKeys.join('|')) {
    problems.push(`keys differ: only en ${enKeys.filter((k) => !esKeys.includes(k))}, only es ${esKeys.filter((k) => !enKeys.includes(k))}`);
  }
  const enLeaves = new Map(leaves(en));
  const esLeaves = new Map(leaves(es));
  for (const [path, e] of enLeaves) {
    if (e === '') continue; // a function that says nothing for the sample
    const s = esLeaves.get(path);
    if (s === undefined || s === '') { problems.push(`${path}: no Spanish`); continue; }
    if (s === e && !same.includes(path)) problems.push(`${path}: Spanish is identical to English: ${s}`);
    const left = englishWordsIn(s);
    if (left.length && !same.includes(path)) problems.push(`${path}: English left in Spanish (${left.join(', ')}): ${s}`);
    if (/[—–]/.test(s)) problems.push(`${path}: em dash in Spanish`);
  }
  return problems;
}
