/**
 * Talking-point coverage.
 *
 * An organization's talking points are the one thing it is paying for in
 * every letter, so a campaign can require that every point is MADE (in the
 * constituent's own words) rather than merely available. These helpers split
 * a free-text template into points and check a draft for each point's key
 * ideas. The verbatim-run check elsewhere keeps the points paraphrased, so
 * coverage never becomes copying.
 */

const STOP = new Set([
  'about', 'after', 'again', 'against', 'because', 'before', 'being', 'below', 'between', 'could', 'should', 'would',
  'during', 'every', 'their', 'there', 'these', 'those', 'through', 'under', 'until', 'where', 'which', 'while',
  'other', 'people', 'families', 'family', 'state', 'federal', 'congress', 'support', 'oppose', 'please', 'legislation',
  'bill', 'important', 'ensure', 'provide', 'including', 'without', 'within', 'across', 'million', 'billion', 'percent',
  'years', 'communities', 'community', 'nevada', 'america', 'american', 'americans', 'government', 'program', 'programs',
]);

export const MAX_REQUIRED_POINTS = 5;

/** Letters and digits in a string: a "point" with fewer than three is never a point ("H.R." has two). */
const contentChars = (t: string): number => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;

/** Words whose period does not end a sentence: titles, "No.", "St.", and bill prefixes ("H.R.", "S.", "U.S."). */
const ABBREVIATION = /(?:^|[\s("“'])(?:(?:[A-Za-z]\.){2,}$|(?:Dr|Mr|Mrs|Ms|Mx|Prof|Sen|Sens|Rep|Reps|Gov|Lt|Col|Gen|Sgt|Hon|Jr|Sr|St|Mt|Ft|No|Nos|Vol|Inc|Co|Corp|Ltd|vs|etc|e\.g|i\.e|cf|approx|Dept|Assn|Res|Con|Ch|Sec|Art|Ave|Blvd)\.$)/;
/** A bare capital letter and a period that sits in front of a number: "S. 1318". */
const BILL_LETTER = /(?:^|\s)[A-Z]\.$/;

/** Sentence split that never breaks inside "H.R. 2184", "S. 1318", "U.S.", "Dr.", "Sen.", "Rep.", "No. 5" or a decimal. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?]+["”')\]]*\s+(?=[A-Z0-9"“])/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const end = m.index + m[0].length;
    const head = text.slice(start, m.index + m[0].trimEnd().length);
    const next = text.slice(end);
    const endsWithDot = /\.$/.test(head);
    if (endsWithDot && ABBREVIATION.test(head)) continue;
    // "S. 1318": a single capital letter and a period, then a number.
    if (endsWithDot && BILL_LETTER.test(head) && /^\d/.test(next)) continue;
    out.push(head.trim());
    start = end;
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

/**
 * A list marker: a bullet, "1." or "2)", "a)" or "B)", or a lowercase "a.". An upper-case letter and a period is never a marker:
 * "S. 1972 adds..." and "H. Res. 5 ..." start with the bill, not a list item.
 */
const LIST_MARKER = /^\s*(?:[-*•▪·]|\d+[.)]|[A-Za-z]\)|[a-z]\.(?!\s*\d))\s+/;

/** Split a template into points: one per line, bullet, or numbered item; sentences as a fallback. */
export function parseTalkingPoints(template: string | null | undefined): string[] {
  const text = (template || '').replace(/\r/g, '').trim();
  if (!text) return [];
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(LIST_MARKER, '').trim())
    .filter((l) => contentChars(l) >= 3);
  if (lines.length >= 2) return lines;
  // One paragraph: fall back to sentences.
  return splitSentences(text).filter((s) => contentChars(s) >= 3);
}

/** Function words that never identify a point, short ones included. */
const FUNCTION_WORDS = new Set([
  'the', 'and', 'are', 'was', 'were', 'but', 'for', 'not', 'you', 'all', 'any', 'can', 'has', 'have', 'had', 'its', 'our',
  'out', 'who', 'how', 'why', 'too', 'she', 'him', 'her', 'his', 'they', 'them', 'than', 'then', 'that', 'this', 'with',
  'from', 'into', 'over', 'will', 'just', 'very', 'some', 'what', 'when', 'your', 'been', 'does', 'did', 'got', 'get',
  'let', 'may', 'now', 'one', 'own', 'per', 'see', 'too', 'use', 'way', 'yes', 'also', 'more', 'most', 'much', 'such',
]);

/**
 * Distinctive terms that stand for a point: numbers and content words, lightly
 * stemmed. Short words count ("Cars are good" is made of short words), so a
 * short point is never "covered" for lack of terms to look for.
 */
export function pointKeyTerms(point: string): string[] {
  const numbers = point.match(/\$?\d[\d,.]*%?/g) ?? [];
  const words = (point.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? [])
    .map((w) => w.replace(/'s$/, ''))
    .filter((w) => !STOP.has(w) && !FUNCTION_WORDS.has(w));
  const stems = [...new Set(words.map((w) => (w.length <= 4 ? w.replace(/s$/, '') : w.slice(0, 6))))];
  return [...new Set([...numbers.map((n) => n.replace(/[,$%]/g, '').replace(/\.$/, '')), ...stems])];
}

function hasTerm(hay: string, term: string): boolean {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Short stems match the whole word with an optional plural; longer ones by prefix.
  return term.length <= 3 ? new RegExp(`\\b${esc}(?:s|es)?\\b`).test(hay) : new RegExp(`\\b${esc}`).test(hay);
}

/**
 * Which points a draft makes. A point counts as covered when one of its
 * numbers appears, or when at least 40% of its distinctive terms (minimum
 * two; a point built from short words needs all of them) appear anywhere in the draft.
 */
export function talkingPointCoverage(body: string, points: string[]): { covered: string[]; missing: string[] } {
  const hay = body.toLowerCase();
  const hayNums = new Set((body.match(/\$?\d[\d,.]*%?/g) ?? []).map((n) => n.replace(/[,$%]/g, '').replace(/\.$/, '')));
  const covered: string[] = [];
  const missing: string[] = [];
  for (const point of points) {
    const terms = pointKeyTerms(point);
    if (terms.length === 0) {
      // Nothing to look for, so the check cannot confirm it. The judge decides.
      missing.push(point);
      continue;
    }
    const numHit = terms.some((t) => /^\d/.test(t) && hayNums.has(t));
    const wordTerms = terms.filter((t) => !/^\d/.test(t));
    // Long terms carry a point that has several of them: 40%, at least two.
    // A point built from short words ("Cars are good") needs all of its terms.
    const longTerms = wordTerms.filter((t) => t.length >= 5);
    const judged = longTerms.length >= 2 ? longTerms : wordTerms;
    const hits = judged.filter((t) => hasTerm(hay, t)).length;
    const need = longTerms.length >= 2 ? Math.max(2, Math.ceil(longTerms.length * 0.4)) : judged.length;
    if (numHit || (judged.length > 0 && hits >= need)) covered.push(point);
    else missing.push(point);
  }
  return { covered, missing };
}

/**
 * Which coverage a campaign actually gets. 'all' is the default and the only
 * mode in which every letter must carry every point. Official weigh-ins and
 * thank-you steps are never forced, so they behave as 'fit' and the page says
 * so truthfully.
 */
export function effectiveCoverage(c: {
  talking_points_coverage?: string | null;
  is_official?: boolean | null;
  stage_goal?: string | null;
}): 'all' | 'fit' {
  if (c.is_official || c.stage_goal === 'thank_you') return 'fit';
  return c.talking_points_coverage === 'fit' ? 'fit' : 'all';
}

/** A yes/no judge: does the letter make this point, in substance? */
export type PointJudge = (point: string, letter: string) => Promise<boolean>;

/**
 * Points the letter does not make. The deterministic check runs first. A point
 * it cannot confirm goes to the judge (a strict yes/no on the cheapest model),
 * since a rewording ("cars are great") shares no words with the point. With no
 * judge, or when the judge fails, an unconfirmed point counts as missing:
 * adding a point twice costs a sentence, dropping one breaks the promise.
 */
export async function missingPoints(body: string, points: string[], judge?: PointJudge): Promise<string[]> {
  const { missing } = talkingPointCoverage(body, points);
  if (!judge) return missing;
  const out: string[] = [];
  for (const point of missing) {
    let ok = false;
    try {
      ok = await judge(point, body);
    } catch {
      ok = false;
    }
    if (!ok) out.push(point);
  }
  return out;
}

/** A talking point as one plain sentence in the writer's voice. */
function asSentence(point: string): string {
  const t = point.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
}

/**
 * Last resort: the points still missing go in a final paragraph of the body,
 * which sits before the closing ask, rather than being left out.
 */
export function appendMissingPoints(body: string, missing: string[]): string {
  if (missing.length === 0) return body;
  return `${body.trimEnd()}\n\n${missing.map(asSentence).join(' ')}`;
}
