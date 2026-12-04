/**
 * Turning a Congressional Research Service summary into the plain text shown
 * under "What it does" on a weigh-in page.
 *
 * Congress.gov serves CRS summaries as HTML. The page used to strip the tags
 * and cut the result at 600 characters, which showed literal `&nbsp;`, ran
 * words together where a paragraph ended ("Act of 2025This bill"), and
 * stopped mid-word. This module is the whole path from that HTML to the text
 * on the page, kept free of network and model imports so it can be tested
 * with real CRS markup.
 */

import { endsInAbbreviation } from './sentences';

export const CRS_SUMMARY_LIMIT = 600;

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  sect: '§',
  para: '¶',
  deg: '°',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  cent: '¢',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
  middot: '·',
  times: '×',
  eacute: 'é',
  ntilde: 'ñ',
};

/** Decode named and numeric HTML entities. Unknown names are left as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      // A non-breaking space is a space to a reader.
      return code === 160 ? ' ' : String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

// Tags that end a line or a block. Removing them outright is what joined the
// last word of one paragraph to the first word of the next.
const BLOCK_TAG = /<\/?(?:p|div|br|li|ul|ol|h[1-6]|table|thead|tbody|tr|td|th|blockquote|section|hr)\b[^>]*>/gi;

/** CRS HTML to one line of plain text. */
export function crsHtmlToText(html: string): string {
  let s = html ?? '';
  // CRS opens with the short title alone in bold. The bill card prints the
  // title directly above, and without its paragraph the title reads as the
  // start of the first sentence.
  s = s.replace(/^\s*<p>\s*<(strong|b)>[^<]*<\/\1>\s*<\/p>/i, ' ');
  s = s.replace(BLOCK_TAG, ' ');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/[\s ]+/g, ' ');
  // Stripping a tag can leave a space in front of punctuation.
  s = s.replace(/ ([.,;:!?])/g, '$1');
  return s.trim();
}

// A period after one of these does not end a sentence.
const ABBREVIATION = /(?:^|[^A-Za-z.])(?:U\.S|H\.R|S|H|No|Nos|Sec|Secs|Stat|Pub|L|Rep|Sen|Dr|Mr|Mrs|Ms|Inc|Co|Corp|vs|v|et al|e\.g|i\.e|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|[A-Z])$/;

/**
 * Cut text to at most `limit` characters without stopping mid-sentence. The
 * cut lands on the last sentence end under the limit. When the opening
 * sentence alone is longer than the limit, it lands on a word boundary and an
 * ellipsis says the text continues.
 */
export function truncateAtSentence(text: string, limit: number = CRS_SUMMARY_LIMIT): string {
  if (text.length <= limit) return text;

  let cut = -1;
  const ender = /[.!?]["'’”)]*(?= )/g;
  let m: RegExpExecArray | null;
  while ((m = ender.exec(text)) !== null) {
    const end = m.index + m[0].length;
    if (end > limit) break;
    if (text[m.index] === '.' && (ABBREVIATION.test(text.slice(0, m.index)) || endsInAbbreviation(text.slice(0, m.index + 1)))) continue;
    if (text[m.index] === '.' && /\d/.test(text[end + 1] ?? '')) continue; // "S. 1972"
    // A new sentence starts with a capital, a digit, a quote or a bracket.
    const next = text[end + 1] ?? '';
    if (!/[A-Z0-9"'“‘(]/.test(next)) continue;
    cut = end;
  }
  if (cut > 0) return text.slice(0, cut);

  const room = limit - 1; // the ellipsis
  const head = text.slice(0, room);
  const lastSpace = head.lastIndexOf(' ');
  const wordCut = (lastSpace > 0 ? head.slice(0, lastSpace) : head).replace(/[\s,;:(–—-]+$/, '');
  return `${wordCut}…`;
}

/** The text for "What it does", or null when CRS wrote nothing usable. */
export function cleanCrsSummary(html: string | null | undefined, limit: number = CRS_SUMMARY_LIMIT): string | null {
  const text = crsHtmlToText(html ?? '');
  if (!text) return null;
  return truncateAtSentence(text, limit) || null;
}
