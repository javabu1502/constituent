/**
 * The one sentence splitter. Every helper that cuts text into sentences or clauses uses this, so a bill number or an
 * abbreviation is never torn apart ("vote yes on H.R. 3514" must not become "vote yes on H.R.").
 *
 * A period does not end a sentence when the word before it is:
 *   - a dotted abbreviation of two or more segments: H.R., S.B., A.B., H.J.Res., S.Con.Res., A.J.R., U.S., D.C., a.m., p.m.,
 *     e.g., i.e., Ph.D., EE.UU.
 *   - a single capital letter: "S. 1972", "J. K. Smith", "Plan B."
 *   - a known abbreviation word: Dr., Mr., Sen., Rep., Gov., Hon., Jr., Sr., St., Ave., No., vs., etc., Sra., Dra., ej.
 * and a period (outside "?" and "!") never ends a sentence when a digit follows it. Decimals and money ("$4.50",
 * "3.5 percent") have no whitespace after the dot and so are never split points at all.
 */

const CLOSERS = '"”’\')\\]';
const BOUNDARY = new RegExp(`([.!?？]+[${CLOSERS}]*)(\\s+)`);
const TRAILING_CLOSERS = new RegExp(`[${CLOSERS}]+$`);
const TOKEN_OPENERS = /[\s(\[“"'‘]/;

const ABBREV_CAPITALIZED = new Set(
  ('Dr Mr Mrs Ms Mx Messrs Mmes St Ave Blvd Rd Hwy Ste Apt Bldg Fl No Nos Vol Pub Fig Art Sec Ch Pg Sr Jr Rev Fr Gov Sen Sens Rep Reps ' +
    'Hon Pres Supt Sgt Capt Lt Col Gen Cmdr Adm Prof Mt Ft Dept Assn Res Con Const Cong Inc Co Corp Ltd Bros Sra Sras Srta Dra Lic Ing Lcdo Lcda ' +
    'Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec Mon Tue Wed Thu Fri Sat Sun').split(' '),
);
const ABBREV_LOWER = new Set(['vs', 'etc', 'approx', 'cf', 'viz', 'ej', 'pp', 'ca', 'esp', 'est']);

/** True when the text ends in a period that belongs to an abbreviation, a bill prefix or an initial (not a sentence end). */
export function endsInAbbreviation(head: string): boolean {
  const h = head.replace(TRAILING_CLOSERS, '');
  if (!h.endsWith('.')) return false;
  let tok = h;
  for (let i = h.length - 1; i >= 0; i--) {
    if (TOKEN_OPENERS.test(h[i])) { tok = h.slice(i + 1); break; }
    if (i === 0) tok = h;
  }
  if (/^(?:[A-Za-z]{1,4}\.){2,}$/.test(tok)) return true; // H.R. S.B. H.J.Res. U.S. a.m. e.g. EE.UU.
  if (/^[A-Z]\.$/.test(tok)) return true; // S.  J.  B.
  const word = tok.slice(0, -1);
  return ABBREV_CAPITALIZED.has(word) || ABBREV_LOWER.has(word);
}

export interface SplitOptions {
  /** Split before any non-space character (the old `[.!?]\s+` behavior). Default: only before a capital, digit, quote or inverted mark. */
  loose?: boolean;
  /** Every newline also ends a piece. */
  newlines?: boolean;
}

const NEXT_OK = /[¿¡"“'‘A-ZÁÉÍÓÚÑÜ0-9]/;

export interface SentenceSpan { start: number; end: number; text: string }

/** The sentences of `text` with their positions, so a caller can rewrite one in place without touching the whitespace around it. */
export function sentenceSpans(text: string, opts: SplitOptions = {}): SentenceSpan[] {
  const src = text || '';
  const out: SentenceSpan[] = [];
  const push = (from: number, to: number) => {
    const raw = src.slice(from, to);
    const t = raw.trim();
    if (!t) return;
    const lead = raw.length - raw.trimStart().length;
    out.push({ start: from + lead, end: from + lead + t.length, text: t });
  };
  let base = 0;
  const chunks = opts.newlines ? src.split(/(\n+)/) : [src];
  for (const chunk of chunks) {
    if (opts.newlines && /^\n+$/.test(chunk)) { base += chunk.length; continue; }
    let start = 0;
    const re = new RegExp(BOUNDARY.source, 'g');
    for (let m = re.exec(chunk); m; m = re.exec(chunk)) {
      const end = m.index + m[0].length;
      const next = chunk[end];
      if (next === undefined) continue;
      if (!opts.loose && !NEXT_OK.test(next)) continue;
      const headEnd = m.index + m[1].length;
      const head = chunk.slice(start, headEnd);
      if (endsInAbbreviation(head)) continue;
      if (/\d/.test(next) && /\.$/.test(head.replace(TRAILING_CLOSERS, ''))) continue; // "S. 1972"
      push(base + start, base + headEnd);
      start = end;
    }
    push(base + start, base + chunk.length);
    base += chunk.length;
  }
  return out;
}

/** Split at sentence ends, keeping each piece's own text exactly (pieces are trimmed; nothing inside a piece changes). */
export function splitSentencesRaw(text: string, opts: SplitOptions = {}): string[] {
  return sentenceSpans(text, opts).map((x) => x.text);
}

/** Rewrite each sentence in place with `fn`; the text between sentences is kept as it was. */
export function mapSentences(text: string, fn: (sentence: string) => string, opts: SplitOptions = {}): string {
  const spans = sentenceSpans(text, opts);
  let out = '';
  let at = 0;
  for (const sp of spans) { out += text.slice(at, sp.start) + fn(sp.text); at = sp.end; }
  return out + text.slice(at);
}

/** Sentences line by line, whitespace collapsed: split after . ! ? when a capital, digit, quote or inverted mark follows. */
export function splitSentences(t: string): string[] {
  return (t || '')
    .split(/\n+/)
    .flatMap((line) => splitSentencesRaw(line.replace(/\s+/g, ' ').trim()))
    .map((x) => x.trim())
    .filter(Boolean);
}
