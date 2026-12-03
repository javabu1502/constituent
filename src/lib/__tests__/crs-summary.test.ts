import { describe, it, expect } from 'vitest';
import { cleanCrsSummary, crsHtmlToText, decodeEntities, truncateAtSentence, CRS_SUMMARY_LIMIT } from '../crs-summary';
import { isServableCard, latestCrsSummaryHtml, BILL_CARD_CACHE_PREFIX, type BillCard } from '../congress-api';

/**
 * Markup in the shape congress.gov serves it: a bold short title in its own
 * paragraph, then paragraphs and lists, with &nbsp; and typographic entities.
 */
const CRS_SHORT =
  '<p><strong>Child Care for Working Families Act</strong></p> <p>This bill provides funds and otherwise revises certain child care and early learning programs for low- to moderate-income families.</p>';

const CRS_LONG =
  '<p><strong>Trade Review Act of 2025</strong></p><p>This bill requires the President to notify Congress within 48&nbsp;hours of imposing or increasing a duty on imports.</p><p>Specifically, the notification must include (1) an explanation of the reasoning for the duty, and (2) an assessment of the duty&rsquo;s potential impact on U.S. businesses and consumers.</p><ul><li>A new duty expires after 60 days unless Congress enacts a joint resolution of approval.</li><li>Congress may also end a duty at any time by enacting a joint resolution of disapproval.</li></ul><p>The bill does not apply to antidumping and countervailing duties, which are imposed under separate authority &amp; procedures that the Department of Commerce and the U.S. International Trade Commission administer under existing law.</p>';

describe('CRS HTML to text', () => {
  it('decodes entities instead of printing them', () => {
    const text = crsHtmlToText(CRS_LONG);
    expect(text).not.toMatch(/&[a-z#0-9]+;/i);
    expect(text).toContain('within 48 hours');
    expect(text).toContain('the duty’s potential impact');
    expect(text).toContain('authority & procedures');
  });

  it('decodes numeric entities and leaves unknown names alone', () => {
    expect(decodeEntities('5&#160;years &#8212; &#x2014; &sect;&nbsp;101 &bogus; AT&T')).toBe(
      '5 years — — § 101 &bogus; AT&T'
    );
  });

  it('keeps words apart where a block tag was', () => {
    const text = crsHtmlToText(CRS_LONG);
    expect(text).toContain('on imports. Specifically,');
    expect(text).toContain('joint resolution of approval. Congress may also');
    expect(text).toContain('resolution of disapproval. The bill does not');
    expect(crsHtmlToText('one<br>two<br/>three')).toBe('one two three');
  });

  it('does not open an inline tag into a gap', () => {
    expect(crsHtmlToText('<p>The <em>Fair Labor Standards Act</em>, as amended.</p>')).toBe(
      'The Fair Labor Standards Act, as amended.'
    );
  });

  it('drops the bold title paragraph the card already prints', () => {
    expect(crsHtmlToText(CRS_SHORT)).toBe(
      'This bill provides funds and otherwise revises certain child care and early learning programs for low- to moderate-income families.'
    );
  });

  it('collapses whitespace', () => {
    expect(crsHtmlToText('<p>  One\n\n two&nbsp;&nbsp; three. </p>\n')).toBe('One two three.');
  });
});

describe('truncating a summary', () => {
  it('returns a summary under the limit whole', () => {
    const out = cleanCrsSummary(CRS_SHORT);
    expect(out).toMatch(/moderate-income families\.$/);
  });

  it('ends on a full sentence when over the limit', () => {
    const out = cleanCrsSummary(CRS_LONG)!;
    expect(out.length).toBeLessThanOrEqual(CRS_SUMMARY_LIMIT);
    expect(out).toMatch(/joint resolution of disapproval\.$/);
    expect(out).not.toContain('…');
  });

  it('does not treat U.S. as the end of a sentence', () => {
    const text = 'The bill affects U.S. businesses and consumers in every state. A second sentence follows here that is long.';
    expect(truncateAtSentence(text, 30)).toBe('The bill affects U.S.…');
    expect(truncateAtSentence(text, 70)).toBe('The bill affects U.S. businesses and consumers in every state.');
  });

  it('falls back to a word boundary with an ellipsis when the first sentence is too long', () => {
    const text = `This bill ${'requires agencies to report annually and '.repeat(30)}stops.`;
    const out = truncateAtSentence(text, 120);
    expect(out.length).toBeLessThanOrEqual(120);
    expect(out.endsWith('…')).toBe(true);
    // The character before the ellipsis ends a whole word from the source.
    const body = out.slice(0, -1);
    expect(text.startsWith(body)).toBe(true);
    expect(text[body.length]).toBe(' ');
  });

  it('never cuts mid-word on real markup at any limit', () => {
    const full = crsHtmlToText(CRS_LONG);
    for (let limit = 40; limit < full.length; limit += 7) {
      const out = truncateAtSentence(full, limit);
      expect(out.length, `limit ${limit}`).toBeLessThanOrEqual(limit);
      const body = out.endsWith('…') ? out.slice(0, -1) : out;
      expect(full.startsWith(body), `limit ${limit}`).toBe(true);
      expect(/^[\s,;:)]|^$/.test(full[body.length] ?? ''), `limit ${limit}: "${out.slice(-20)}"`).toBe(true);
    }
  });

  it('gives null for an empty summary', () => {
    expect(cleanCrsSummary('')).toBeNull();
    expect(cleanCrsSummary(null)).toBeNull();
    expect(cleanCrsSummary('<p>&nbsp;</p>')).toBeNull();
  });
});

describe('which summary and which cached card', () => {
  it('picks the most recent CRS summary that has text', () => {
    expect(
      latestCrsSummaryHtml([
        { actionDate: '2025-03-01', text: '<p>Introduced version.</p>' },
        { actionDate: '2025-09-01', text: '<p>Reported version.</p>' },
        { actionDate: '2025-10-01', text: '' },
      ])
    ).toBe('<p>Reported version.</p>');
    expect(latestCrsSummaryHtml([])).toBeNull();
    expect(latestCrsSummaryHtml(undefined)).toBeNull();
  });

  const base = {
    ref: 'H.R. 1',
    title: 'A bill',
    url: 'https://www.congress.gov/',
    sponsor: null,
    cosponsorCount: null,
    latestAction: null,
    latestActionDate: null,
  };

  it('refuses a cached card from before summaries recorded their source', () => {
    // The shape cached while a model wrote the summary from the title.
    const old = { ...base, summary: 'Invests in AI research.' } as Partial<BillCard>;
    expect(isServableCard(old)).toBe(false);
    expect(isServableCard({ ...base, summary: 'Text.', summarySource: null })).toBe(false);
  });

  it('serves a card whose summary is from CRS, or that has none', () => {
    expect(isServableCard({ ...base, summary: 'Text.', summarySource: 'crs' })).toBe(true);
    expect(isServableCard({ ...base, summary: null, summarySource: null })).toBe(true);
  });

  it('caches under a key the old cards were never written to', () => {
    expect(BILL_CARD_CACHE_PREFIX).not.toBe('bill-card-');
    expect(BILL_CARD_CACHE_PREFIX.startsWith('bill-card-v')).toBe(true);
  });
});
