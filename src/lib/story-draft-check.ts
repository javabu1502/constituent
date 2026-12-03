/**
 * Post-check a composed story against the storyteller's own words. Every
 * number in the draft must appear in what they typed (digits or number
 * words), the draft must respect the length cap, it must carry no dashes,
 * it must not add frequency words, it must keep Spanish family words in the
 * gender and number the storyteller used, and it must not introduce proper
 * nouns the storyteller never wrote. Returns human-readable problems for
 * one corrective retry (audit 2026-09-29: 12/12 drafts added content;
 * numbers were the one thing the model kept exact, so this guards the
 * boundary that matters most; 10-23 audit added the word-number, family-word,
 * and proper-noun checks).
 */
import { addedFrequencyWords } from './message-quality';

export type DraftProblemCode = 'numbers' | 'too_long' | 'too_short' | 'dashes' | 'frequency' | 'gender' | 'names' | 'copied' | 'omitted_numbers' | 'cadence' | 'added_status';

export interface DraftProblem {
  code: DraftProblemCode;
  /** The offending items, comma separated. */
  detail: string;
  /** The line handed back to the model on the corrective retry. */
  message: string;
}

export interface DraftCheckOptions {
  /** Proper nouns that may appear even if the storyteller did not write them
   *  (the organization's name, the campaign headline). */
  allow?: string[];
  /** A first draft must carry every number the storyteller gave. Off for a revision. */
  requireNumbers?: boolean;
  /** The draft's title, checked for added facts as well as the body. */
  title?: string;
  /** Check employment status, household status and durations the teller never stated. On for a first draft, off for a revision. */
  addedStatus?: boolean;
}

const sixGrams = (text: string): string[] => {
  const w = text.toLowerCase().replace(/[^\p{L}\p{N}$\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + 6 <= w.length; i++) out.push(w.slice(i, i + 6).join(' '));
  return out;
};

/** Share (0 to 1) of the draft's 6-word sequences that appear verbatim in the
 *  storyteller's own words. A written story rewords; a pasted one does not. */
export function verbatimShare(draft: string, tellerText: string): number {
  const mine = sixGrams(draft);
  if (!mine.length) return 0;
  const theirs = new Set(sixGrams(tellerText));
  return mine.filter((g) => theirs.has(g)).length / mine.length;
}

export const MAX_VERBATIM_SHARE = 0.25;

const NUM = /\$?\d[\d,.]*/g;
const norm = (n: string) => n.replace(/[,$]/g, '').replace(/\.$/, '');

// Number words from two upward. "one", "a", "un" and "una" are left alone:
// they read as articles far more often than as counts.
const UNITS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciséis: 16, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
};
const ONES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  uno: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
};
const TENS_RE = new RegExp(`\\b(${Object.keys(TENS).join('|')})(?:[ -]y[ -]|[ -])(${Object.keys(ONES).join('|')})\\b`, 'giu');
const UNITS_RE = new RegExp(`\\b(${Object.keys(UNITS).join('|')})\\b`, 'giu');

/** Every number in a text, as normalized digit strings: "$1,375" and
 *  "twenty-five" come out as "1375" and "25". */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  // "10k" and "$2.5k" are 10000 and 2500, however the draft writes them.
  text = text.replace(/\$?(\d[\d,]*(?:\.\d+)?)\s?k\b/gi, (_m, d: string) => ` ${Math.round(parseFloat(d.replace(/,/g, '')) * 1000)} `);
  for (const n of text.match(NUM) ?? []) {
    const v = norm(n);
    if (v) out.add(v);
  }
  const lower = text.toLowerCase();
  const compounds = lower.replace(TENS_RE, (_m, tens: string, ones: string) => {
    out.add(String(TENS[tens] + ONES[ones]));
    return ' ';
  });
  for (const m of compounds.match(UNITS_RE) ?? []) out.add(String(UNITS[m.toLowerCase()]));
  return out;
}

const tokens = (text: string): string[] => (text || '').toLowerCase().match(/[\p{L}]+/gu) ?? [];

// Spanish family words that carry gender and number. The storyteller's form
// is the only correct one: una hija stays una hija.
const ES_FAMILY_ROOTS = ['hij', 'niñ', 'niet', 'herman', 'abuel', 'espos', 'sobrin', 'prim', 'tí', 'cuñad', 'suegr', 'ahijad'];
const ES_FAMILY = ES_FAMILY_ROOTS.map((r) => ({ ms: `${r}o`, mp: `${r}os`, fs: `${r}a`, fp: `${r}as` }));

/** Spanish family words whose gender or number differs from what the
 *  storyteller wrote, or that the storyteller never wrote at all. */
export function familyWordMismatches(draft: string, source: string): string[] {
  const d = new Set(tokens(draft));
  const s = new Set(tokens(source));
  const out: string[] = [];
  for (const pair of ES_FAMILY) {
    const forms = [pair.ms, pair.mp, pair.fs, pair.fp];
    const said = forms.filter((f) => s.has(f));
    for (const f of forms) {
      if (!d.has(f) || said.includes(f)) continue;
      if (said.length === 0) {
        out.push(`${f} (the storyteller never used it)`);
        continue;
      }
      const masc = f === pair.ms || f === pair.mp;
      const saidMasc = said.some((x) => x === pair.ms || x === pair.mp);
      const saidFem = said.some((x) => x === pair.fs || x === pair.fp);
      if ((masc && !saidMasc) || (!masc && !saidFem)) {
        out.push(`${f} (the storyteller said ${said.join('/')}, gender changed)`);
      } else {
        out.push(`${f} (the storyteller said ${said.join('/')}, number changed)`);
      }
    }
  }
  return out;
}

const DEFAULT_ALLOW = ['nevada', 'head', 'start', 'wic', 'medicaid', 'medicare', 'united', 'states', 'estados', 'unidos', 'god', 'dios'];
// Words that are never names, even capitalized mid-sentence (after a colon,
// a line break the splitter missed, or a quote mark we did not recognize).
const FUNCTION_WORDS = new Set(
  'i my me we our us you your he she it they them his her their this that these those the a an and but or so if when what who how why where no not yes'.split(' ').concat(
    'yo mi mis me nosotros nuestro nuestra nuestros nuestras usted ustedes su sus él ella ellos ellas esto esta este estos estas el la los las un una y o pero si cuando que quien como donde no sí'.split(' '),
  ),
);
const WORD_RE = /[\p{L}][\p{L}'’-]*/gu;

/** Capitalized words in the draft that the storyteller never wrote, skipping
 *  sentence-initial words, words after an opening quote, "I", and an
 *  allowlist. A new capitalized word is usually a name or a place. */
export function newProperNouns(draft: string, source: string, allow: string[] = []): string[] {
  const said = new Set(tokens(source));
  const ok = new Set([...DEFAULT_ALLOW, ...allow.flatMap((a) => tokens(a))]);
  const found: string[] = [];
  const seen = new Set<string>();
  const sentences = (draft || '').split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of sentences) {
    for (const m of sentence.matchAll(WORD_RE)) {
      const word = m[0];
      const before = sentence.slice(0, m.index).trimEnd();
      if (before === '' || /[“"‘'(:]$/.test(before)) continue; // sentence-initial or quoted
      if (!/^\p{Lu}/u.test(word)) continue;
      const bare = word.replace(/['’]s$/i, '');
      if (bare === 'I' || /^I['’]/.test(bare)) continue;
      const lower = bare.toLowerCase();
      if (!/\p{L}{2,}/u.test(lower)) continue;
      if (FUNCTION_WORDS.has(lower) || said.has(lower) || ok.has(lower) || seen.has(lower)) continue;
      // A word the storyteller wrote with a possessive or plural still counts as theirs.
      if ([...said].some((s) => s === `${lower}s` || `${s}s` === lower)) continue;
      seen.add(lower);
      found.push(bare);
    }
  }
  return found;
}

const PEOPLE_WORDS = ['daughter', 'daughters', 'son', 'sons', 'boy', 'girl', 'husband', 'wife', 'hija', 'hijas', 'hijo', 'hijos', 'niña', 'niño', 'esposo', 'esposa'];

/** Words about who a person is that the draft uses but the storyteller never
 *  did: the guide or the writer must not decide a child is a daughter. */
export function addedPeopleWords(draft: string, tellerText: string): string[] {
  const has = (t: string, w: string) => new RegExp(`(^|[^\\p{L}])${w}([^\\p{L}]|$)`, 'iu').test(t);
  return PEOPLE_WORDS.filter((w) => has(draft, w) && !has(tellerText, w));
}

const CADENCE_RES: RegExp[] = [
  /\b(that'?s|that is|it'?s|it is|this is) not (the|about|a|an|what)\b/i,
  /\bthe (real )?question is\b/i,
  /\bexactly that\b/i,
  /\b(isn'?t|is not|aren'?t|are not) (really |just )?about\b/i,
  /\bnot (a|an|the|just|only)\b[^.!?]{0,50}\bbut\b/i,
  /\bwhat i want (decision-?makers?|lawmakers?|them|officials?)[^.!?]{0,40}\bis\b/i,
  /\bat least that way\b/i,
  // "That is the choice I am weighing", "That is the question", "That is what ..."
  /\bthat(?:'s| is) (?:the (?:trade-?off|choice|question|decision|problem|reality|math|point)|what)\b/i,
  /\bthat(?:'s| is) the [\p{L}-]+(?: [\p{L}-]+)? (?:i|we) (?:am|are|'m|have|had|face|must|keep|weigh)\b/iu,
  // "Here is the ...", "Here's what ..."
  /\bhere(?:'s| is) (?:the|what)\b/i,
  /\bhard to (argue|see) (with|the point)\b/i,
  /\bat the end of the day\b/i,
  // A colon reveal: "<short clause>: <list or restatement>". No colon belongs in a story.
  /[^\s:][^.!?:\n]{0,60}[\p{L}\p{N})"”']:\s+\S/u,
];

/** The phrases in a text that match a rhetorical shape, for the retry line. */
export function cadencePhrases(text: string): string[] {
  const out: string[] = [];
  for (const re of CADENCE_RES) {
    const m = text.match(re);
    if (m) out.push(m[0].replace(/\s+/g, ' ').trim().slice(0, 70));
  }
  return out;
}

/** The commonest rhetorical shapes: setup then reveal, colon reveals, "not X but Y". */
export function hasRhetoricalCadence(text: string): boolean {
  return CADENCE_RES.some((re) => re.test(text));
}

// Employment status, household status and durations a draft must not state
// unless the storyteller did. Each rule is tested on the draft and on the
// teller's words with the same pattern: the phrase is added only if it is in
// the draft and not in what they said.
const STATUS_RULES: { label: string; re: RegExp }[] = [
  { label: 'full time', re: /\bfull[- ]?time\b/i },
  { label: 'part time', re: /\bpart[- ]?time\b/i },
  { label: 'two jobs', re: /\b(two|2|three|multiple|second|extra) jobs?\b|\bsecond job\b/i },
  { label: 'single parent', re: /\bsingle[- ](mom|mother|dad|father|parent|income|earner|paycheck)\b|\bsingle\b(?=[^.!?]{0,12}\b(mom|mother|dad|father|parent)\b)/i },
  { label: 'alone', re: /(?<!\b(?:pay|income|salary|wages?|paycheck|earnings)\s)\balone\b|\bby myself\b|\bon my own\b/i },
  { label: 'every day', re: /\bevery ?day\b|\bdaily\b|\beach day\b/i },
  { label: 'each month', re: /\b(each|every|per|a) month\b|\bmonthly\b/i },
  { label: 'for years', re: /\bfor years\b|\bfor (a|several|many|a few|a couple of) years?\b|\b(a few|several|a couple of|many) years\b/i },
  { label: 'for months', re: /\bfor months\b|\bfor (a|several|many|a few|a couple of) months?\b|\b(a few|several|a couple of|many) months\b/i },
  { label: 'for weeks', re: /\bfor weeks\b|\bfor (several|many|a few|a couple of) weeks\b|\b(a few|several|a couple of|many) weeks\b/i },
  { label: 'present-tense work for a spouse', re: /\b(husband|wife|partner|spouse)\s+(also |still |currently )?(works|is working|has a job)\b|\b(husband|wife|partner|spouse) works too\b|\bwe both work\b|\bboth of us work\b/i },
];

/** Employment-status, household and duration phrases in the draft that the
 *  storyteller never wrote. Each entry is the phrase as the draft has it. */
export function addedStatusPhrases(draft: string, tellerText: string): string[] {
  const out: string[] = [];
  for (const rule of STATUS_RULES) {
    const m = (draft || '').match(rule.re);
    if (m && !rule.re.test(tellerText || '')) out.push(m[0].trim());
  }
  return out;
}

const SENTENCE_SPLIT = /(?<=[.!?])\s+/;

/** The storyteller's own words as a plain title: the first clause of their
 *  messages that reads as a statement of the issue (not "I ..."), 80
 *  characters at most. */
export function plainTitleFromTeller(tellerMsgs: string[]): string {
  const clauses = tellerMsgs
    .flatMap((m) => m.split(/[.!?\n]+/))
    .map((c) => c.trim().replace(/[,;:\s]+$/, ''))
    .filter((c) => c.split(/\s+/).length >= 3 && c.length <= 80);
  const pick = clauses.find((c) => !/^(i|i'm|i've|we|we're|we've|my|just|that)\b/i.test(c)) ?? clauses[0] ?? (tellerMsgs[0] ?? '').trim().slice(0, 80);
  return pick ? pick.charAt(0).toUpperCase() + pick.slice(1) : '';
}

/** After the corrective retry: remove each body sentence that still carries an
 *  added status phrase or a banned shape (only when it loses no number the
 *  teller gave that the rest of the story lacks), and replace a flagged title
 *  with a plain one built from the teller's own words. */
export function repairDraft(title: string, body: string, tellerMsgs: string[]): { title: string; body: string; removed: string[]; titleReplaced: boolean } {
  const tellerText = tellerMsgs.join('\n');
  const bad = (t: string) => addedStatusPhrases(t, tellerText).length > 0 || hasRhetoricalCadence(t);
  const removed: string[] = [];
  const paragraphs = body.split(/\n{2,}/).map((para) => {
    const sentences = para.split(SENTENCE_SPLIT);
    const kept: string[] = [];
    sentences.forEach((sent, i) => {
      if (!bad(sent)) return void kept.push(sent);
      const rest = [...kept, ...sentences.slice(i + 1)].join(' ') + ' ' + body.replace(para, '');
      const restNums = numbersIn(rest);
      const loses = [...numbersIn(sent)].some((n) => !restNums.has(n));
      if (loses) kept.push(sent);
      else removed.push(sent);
    });
    return kept.join(' ');
  });
  let titleReplaced = false;
  let nextTitle = title;
  if (title && bad(title)) {
    const plain = plainTitleFromTeller(tellerMsgs);
    if (plain) {
      nextTitle = plain;
      titleReplaced = true;
    }
  }
  return { title: nextTitle, body: paragraphs.filter((p) => p.trim()).join('\n\n'), removed, titleReplaced };
}

export function draftProblemDetails(
  body: string,
  tellerText: string,
  maxWords: number | null,
  minWords: number | null = null,
  opts: DraftCheckOptions = {},
): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const known = numbersIn(tellerText);
  const unknown = [...numbersIn(body)].filter((n) => n && !known.has(n));
  if (unknown.length) {
    const detail = unknown.slice(0, 5).join(', ');
    problems.push({ code: 'numbers', detail, message: `numbers the storyteller never wrote: ${detail}` });
  }
  const bodyNums = numbersIn(body);
  const omitted = [...known].filter((n) => n && !bodyNums.has(n));
  if (opts.requireNumbers && omitted.length) {
    const detail = omitted.slice(0, 5).join(', ');
    problems.push({ code: 'omitted_numbers', detail, message: `numbers the storyteller gave that the story leaves out: ${detail} (every number, amount, duration and count they stated goes in, with their own "about")` });
  }
  const cadence = cadencePhrases(body);
  if (cadence.length) {
    const detail = cadence.join(' | ');
    problems.push({ code: 'cadence', detail, message: `rhetorical shapes in your draft, which you must not use: ${cadence.map((c) => `"${c}"`).join(', ')} (no "That is the choice", "That is the question", "That is what", "Here is the", "The question is", "exactly that", no colon before a reveal or a list, no "not X but Y", no "What I want decision-makers to understand is"): write plain first-person sentences instead, one fact per sentence` });
  }
  if (opts.addedStatus !== false) {
    const inBody = addedStatusPhrases(body, tellerText);
    const inTitle = opts.title ? addedStatusPhrases(opts.title, tellerText) : [];
    if (inBody.length || inTitle.length) {
      const named = [...inTitle.map((p) => `"${p}" (in the title)`), ...inBody.map((p) => `"${p}"`)];
      problems.push({ code: 'added_status', detail: [...inTitle, ...inBody].join(', '), message: `facts the storyteller never stated: ${named.join(', ')}. Remove them from the title and the story. Say nothing about whether they work full or part time, how many jobs, who lives with them, or how long or how often something happens unless they said it, and keep a hypothetical a hypothetical ("just have my husband work" becomes "we would live on my husband's pay", never "my husband works")` });
    }
  }
  const words = body.split(/\s+/).filter(Boolean).length;
  if (maxWords && words > Math.round(maxWords * 1.15)) {
    problems.push({ code: 'too_long', detail: String(words), message: `too long (${words} words, limit ${maxWords})` });
  }
  if (minWords && words < Math.round(minWords * 0.85)) {
    problems.push({ code: 'too_short', detail: String(words), message: `too short (${words} words, write at least ${minWords}): use more of what the storyteller said, and add nothing they did not say` });
  }
  if (/[—–]/.test(body)) problems.push({ code: 'dashes', detail: '', message: 'em or en dashes' });
  const freq = addedFrequencyWords(body, tellerText);
  if (freq.length) {
    const detail = freq.join(', ');
    problems.push({ code: 'frequency', detail, message: `frequency words the storyteller never used: ${detail} (say only how often they said it happens)` });
  }
  const family = familyWordMismatches(body, tellerText);
  if (family.length) {
    const detail = family.join(', ');
    problems.push({ code: 'gender', detail, message: `family words that do not match the storyteller: ${detail} (keep every person's gender and number exactly as given)` });
  }
  const share = verbatimShare(body, tellerText);
  if (words >= 60 && share > MAX_VERBATIM_SHARE) {
    const pct = String(Math.round(share * 100));
    problems.push({ code: 'copied', detail: pct, message: `${pct}% of it is the storyteller's own sentences copied; reword every sentence in your own plain words (keep one or two short quoted phrases at most) without adding any fact` });
  }
  const people = addedPeopleWords(body, tellerText);
  if (people.length && !family.length) {
    const detail = people.join(', ');
    problems.push({ code: 'gender', detail, message: `people words the storyteller never used: ${detail} (say "my child", "my partner" and so on until they said otherwise; never assume a gender or a relationship)` });
  }
  const names = newProperNouns(body, tellerText, opts.allow ?? []);
  if (names.length) {
    const detail = names.slice(0, 6).join(', ');
    problems.push({ code: 'names', detail, message: `names or places the storyteller never wrote: ${detail} (remove them or use the storyteller's own wording)` });
  }
  return problems;
}

/** Problems as plain lines for the model's corrective retry. */
export function draftProblems(
  body: string,
  tellerText: string,
  maxWords: number | null,
  minWords: number | null = null,
  opts: DraftCheckOptions = {},
): string[] {
  return draftProblemDetails(body, tellerText, maxWords, minWords, opts).map((p) => p.message);
}

/** Notes for the storyteller when a problem survives the retry. Length and
 *  dash problems are the writer's business, not theirs, so they are skipped. */
export function tellerNotes(problems: DraftProblem[], language: 'en' | 'es'): string[] {
  const es = language === 'es';
  const lines: string[] = [];
  for (const p of problems) {
    switch (p.code) {
      case 'numbers':
        lines.push(es ? `Revise estos números; usted no los escribió en la entrevista: ${p.detail}.` : `Check these numbers; you did not write them in the interview: ${p.detail}.`);
        break;
      case 'frequency':
        lines.push(es ? `Revise estas palabras sobre la frecuencia; usted no las usó: ${p.detail}.` : `Check these words about how often; you did not use them: ${p.detail}.`);
        break;
      case 'gender':
        lines.push(es ? `Revise estas palabras de familia; no coinciden con lo que usted dijo: ${p.detail}.` : `Check these family words; they do not match what you said: ${p.detail}.`);
        break;
      case 'names':
        lines.push(es ? `Revise estos nombres o lugares; usted no los mencionó: ${p.detail}.` : `Check these names or places; you did not mention them: ${p.detail}.`);
        break;
      default:
        break;
    }
  }
  return lines;
}

/** Floor for a draft: about 0.6x the storyteller's own words, 400 at most.
 *  It exists to catch a draft that dropped most of what they said, and for
 *  nothing else. It was 1.8x with a fixed 150-word minimum, which asked for
 *  313 to 400 words from someone who wrote 170 to 250, and the drafts met it
 *  by inventing ("they heard I had a good program", praying, facing it
 *  alone). At 1.2x it still asked for more words than the story held, since
 *  a teller's count includes repeats and refusals, and the retry padded the
 *  draft with lines they never said (live tests, 2026-12-02). */
export function draftWordFloor(tellerWords: number): number {
  return Math.min(400, Math.round(tellerWords * 0.6));
}

/** Aim for a draft: about 1.5x to 2x the storyteller's own words, capped near
 *  300. A little fuller than their raw answers, from their facts only. */
export function draftWordTarget(tellerWords: number): { low: number; high: number } {
  const high = draftWordBudget(tellerWords);
  return { low: Math.min(high, Math.max(60, Math.round(tellerWords * 1.5))), high };
}

/** Length cap for a draft: about 2x the storyteller's own words, 100 to 300.
 *  The story is written, not pasted together, so it may run longer than the
 *  chat answers, but thin material gives a short story and is never padded. */
export function draftWordBudget(tellerWords: number): number {
  return Math.min(300, Math.max(100, Math.round(tellerWords * 2)));
}
