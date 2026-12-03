import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildIssueTitle,
  buildIssueDescription,
  buildIssueJsonLd,
  buildIssueBreadcrumbs,
  buildIssuesItemList,
  safeJsonLd,
  issueRobots,
  isSitemapIssue,
  sitemapIssueEntries,
  formatReviewedDate,
  type WeighInSeoRow,
} from '../weigh-in-seo';

const federal: WeighInSeoRow = {
  slug: 'federal-minimum-wage-ab12cd',
  headline: 'Should Congress raise the federal minimum wage?',
  description:
    'The federal minimum wage has been $7.25 an hour since 2009. This bill would raise it in steps. Supporters and opponents disagree on the effect on jobs.',
  language: 'en',
  issue_area: 'Economy',
  status: 'active',
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-12-02T09:30:00Z',
  is_bill_specific: true,
  bill_congress: 119,
  bill_type: 'hr',
  bill_number: '4763',
  bill_title: 'Raise the Wage Act',
  case_for: 'Wages have not kept up with prices.',
  case_against: 'A higher wage can reduce hiring.',
  source_for_label: 'Economic Policy Institute',
  source_for_url: 'https://example.org/for',
  source_against_label: 'Cato Institute',
  source_against_url: 'https://example.org/against',
};

const noBill: WeighInSeoRow = {
  ...federal,
  is_bill_specific: false,
  bill_congress: null,
  bill_type: null,
  bill_number: null,
  bill_title: null,
};

describe('buildIssueTitle', () => {
  it('adds the bill identifier, and the site name when the whole fits', () => {
    expect(buildIssueTitle({ ...federal, headline: 'Raise the minimum wage?' })).toBe(
      'Raise the minimum wage? (H.R. 4763) | My Democracy'
    );
  });
  it('drops the site name when the identifier makes it too long', () => {
    expect(buildIssueTitle(federal)).toBe('Should Congress raise the federal minimum wage? (H.R. 4763)');
  });
  it('is just headline and site name without a bill', () => {
    expect(buildIssueTitle(noBill)).toBe('Should Congress raise the federal minimum wage? | My Democracy');
  });
  it('does not repeat an identifier the headline already has', () => {
    const t = buildIssueTitle({ ...federal, headline: 'Should Congress pass H.R. 4763?' });
    expect(t).toBe('Should Congress pass H.R. 4763? | My Democracy');
  });
  it('never cuts the headline, and drops the site name when it will not fit', () => {
    const headline = 'Should Congress raise the federal minimum wage to $17 an hour for every worker?';
    const t = buildIssueTitle({ ...federal, headline });
    expect(t).toBe(`${headline} (H.R. 4763)`);
    expect(t).not.toContain('…');
  });
  it('keeps a very long headline whole', () => {
    const headline =
      'Should Nevada write abortion rights into the state constitution for every resident and visitor?';
    const t = buildIssueTitle({ ...noBill, headline });
    expect(t).toBe(headline);
  });
  it('uses a state reference as the identifier', () => {
    const t = buildIssueTitle({
      ...noBill,
      headline: 'Should Nevada expand school choice?',
      bill_level: 'state',
      bill_state: 'NV',
      bill_ref: 'AB 400',
    });
    expect(t).toBe('Should Nevada expand school choice? (AB 400) | My Democracy');
  });
  it('adds nothing for a decided issue', () => {
    expect(buildIssueTitle({ ...federal, status: 'paused', outcome: 'passed' })).toBe(buildIssueTitle(federal));
  });
});

describe('buildIssueDescription', () => {
  it('trims at a sentence boundary under the target', () => {
    const d = buildIssueDescription(federal);
    expect(d).toBe(federal.description);
    const long = buildIssueDescription({ description: `${federal.description} ${federal.description}` });
    expect(long).toBe(federal.description);
    expect(d.length).toBeLessThanOrEqual(155);
  });
  it('returns a short description whole', () => {
    expect(buildIssueDescription({ description: 'One sentence.' })).toBe('One sentence.');
  });
  it('cuts one long sentence at a word with an ellipsis', () => {
    const d = buildIssueDescription({ description: `${'word '.repeat(60)}end.` });
    expect(d.length).toBeLessThanOrEqual(155);
    expect(d.endsWith('…')).toBe(true);
  });
  it('leads with the outcome note when decided', () => {
    const d = buildIssueDescription({
      ...federal,
      status: 'paused',
      outcome: 'passed',
      outcome_note: 'Became Public Law No: 119-21. (2025-07-04)',
    });
    expect(d.startsWith('Became Public Law No: 119-21 on July 4, 2025.')).toBe(true);
    expect(d.length).toBeLessThanOrEqual(155);
  });
  it('falls back to the description when decided without a note', () => {
    expect(buildIssueDescription({ ...federal, status: 'paused', outcome: 'failed', outcome_note: null })).toBe(
      buildIssueDescription(federal)
    );
  });
});

// Shapes of the JSON-LD the builders return, as far as these tests read them.
interface LdDoc {
  headline: string;
  description: string;
  datePublished: string;
  dateModified: string;
  inLanguage: string;
  isAccessibleForFree: boolean;
  publisher: { name: string };
  mainEntityOfPage: Record<string, string>;
  about?: unknown;
  hasPart: Record<string, unknown>[];
}
interface LdList {
  itemListElement: { position: number; name: string; url: string; item: string }[];
}

describe('buildIssueJsonLd', () => {
  const ld = buildIssueJsonLd(federal) as unknown as LdDoc;
  it('mirrors the visible fields', () => {
    expect(ld.headline).toBe(federal.headline);
    expect(ld.description).toBe(federal.description);
    expect(ld.datePublished).toBe(federal.created_at);
    expect(ld.dateModified).toBe(federal.updated_at);
    expect(ld.inLanguage).toBe('en');
    expect(ld.isAccessibleForFree).toBe(true);
    expect(ld.publisher.name).toBe('My Democracy');
    expect(ld.mainEntityOfPage['@id']).toBe('https://www.mydemocracy.app/campaign/federal-minimum-wage-ab12cd');
  });
  it('describes the bill as Legislation', () => {
    expect(ld.about).toEqual({
      '@type': 'Legislation',
      name: 'Raise the Wage Act',
      legislationIdentifier: 'H.R. 4763',
      legislationJurisdiction: 'US',
      url: 'https://www.congress.gov/bill/119th-congress/house-bill/4763',
    });
  });
  it('omits Legislation with no bill', () => {
    expect('about' in (buildIssueJsonLd(noBill) as object)).toBe(false);
  });
  it('omits Legislation for a ballot question', () => {
    const l = buildIssueJsonLd({ ...noBill, bill_level: 'state', bill_state: 'NV', bill_ref: 'Question 6' });
    expect('about' in (l as object)).toBe(false);
  });
  it('carries both sides as labelled parts with sources and no answer', () => {
    expect(ld.hasPart).toHaveLength(2);
    expect(ld.hasPart[0]).toMatchObject({ name: 'The case for', text: federal.case_for });
    expect(ld.hasPart[0].citation).toEqual({
      '@type': 'CreativeWork',
      name: 'Economic Policy Institute',
      url: 'https://example.org/for',
    });
    expect(ld.hasPart[1]).toMatchObject({ name: 'The case against', text: federal.case_against });
    expect(JSON.stringify(ld)).not.toMatch(/acceptedAnswer|Question"/);
  });
  it('leaves out a citation without both label and url', () => {
    const l = buildIssueJsonLd({ ...federal, source_for_url: null }) as unknown as LdDoc;
    expect('citation' in l.hasPart[0]).toBe(false);
  });
  it('escapes script-closing text', () => {
    const out = safeJsonLd(buildIssueJsonLd({ ...federal, headline: 'Bad </script><script>alert(1)</script> & more' }));
    expect(out).not.toContain('</script>');
    expect(out).not.toContain('<');
    expect(JSON.parse(out).headline).toBe('Bad </script><script>alert(1)</script> & more');
  });
});

describe('breadcrumbs and item list', () => {
  it('includes the topic when the issue area maps to one', () => {
    const b = buildIssueBreadcrumbs(federal) as unknown as LdList;
    expect(b.itemListElement.map((i) => i.name)).toEqual([
      'Home',
      'Issues',
      expect.any(String),
      federal.headline,
    ]);
    expect(b.itemListElement[2].item).toMatch(/\/issues\/[a-z-]+$/);
  });
  it('skips the topic when there is none', () => {
    const b = buildIssueBreadcrumbs({ ...federal, issue_area: 'zzz unknown' }) as unknown as LdList;
    expect(b.itemListElement).toHaveLength(3);
  });
  it('lists issues in the order given', () => {
    const l = buildIssuesItemList([
      { slug: 'a', headline: 'A?' },
      { slug: 'b', headline: 'B?' },
    ]) as unknown as LdList;
    expect(l.itemListElement.map((i) => [i.position, i.name, i.url])).toEqual([
      [1, 'A?', 'https://www.mydemocracy.app/campaign/a'],
      [2, 'B?', 'https://www.mydemocracy.app/campaign/b'],
    ]);
  });
});

describe('robots and dates', () => {
  it('keeps a decided official issue indexable', () => {
    expect(issueRobots({ status: 'paused', outcome: 'passed', is_official: true, visibility: 'public' })).toBeUndefined();
  });
  it('keeps an archived issue out even with an outcome', () => {
    expect(issueRobots({ status: 'archived', outcome: 'passed', is_official: true, visibility: 'public' })).toEqual({
      index: false,
      follow: false,
    });
  });
  it('keeps closed issues without an outcome, and unlisted ones, out', () => {
    expect(issueRobots({ status: 'paused', outcome: null, is_official: true, visibility: 'public' })).toEqual({
      index: false,
      follow: false,
    });
    expect(issueRobots({ status: 'active', is_official: true, visibility: 'unlisted' })).toEqual({
      index: false,
      follow: false,
    });
  });
  it('formats the review date in US Eastern time', () => {
    expect(formatReviewedDate('2026-12-02T23:59:00Z')).toBe('December 2, 2026');
    expect(formatReviewedDate('2026-12-03T00:30:00Z')).toBe('December 2, 2026');
    expect(formatReviewedDate('2026-12-03T05:30:00Z')).toBe('December 3, 2026');
    expect(formatReviewedDate(null)).toBeNull();
  });
});

describe('sitemap rules', () => {
  const base = { is_official: true, visibility: 'public', approval_status: 'approved', campaign_type: 'advocacy' };
  it('includes open issues and closed issues with an outcome', () => {
    expect(isSitemapIssue({ ...base, status: 'active' })).toBe(true);
    expect(isSitemapIssue({ ...base, status: 'paused', outcome: 'failed' })).toBe(true);
  });
  it('includes a closed ballot question with no federal bill fields', () => {
    const row = { ...base, status: 'paused', outcome: 'passed', bill_level: 'state', bill_state: 'NV', bill_ref: 'Question 6' };
    expect(isSitemapIssue(row)).toBe(true);
    const e = sitemapIssueEntries([{ ...row, slug: 'nevada-question-6-abortion-rights', created_at: '2026-01-01' }]);
    expect(e.map((x) => x.url)).toEqual(['https://www.mydemocracy.app/campaign/nevada-question-6-abortion-rights']);
  });
  it('excludes closed without outcome, unofficial, unlisted, unapproved, non-advocacy', () => {
    expect(isSitemapIssue({ ...base, status: 'paused', outcome: null })).toBe(false);
    expect(isSitemapIssue({ ...base, status: 'active', is_official: false })).toBe(false);
    expect(isSitemapIssue({ ...base, status: 'active', visibility: 'unlisted' })).toBe(false);
    expect(isSitemapIssue({ ...base, status: 'active', approval_status: 'pending' })).toBe(false);
    expect(isSitemapIssue({ ...base, status: 'active', campaign_type: 'storytelling' })).toBe(false);
  });
  it('uses updated_at for lastModified and falls back to created_at', () => {
    const e = sitemapIssueEntries([
      { ...base, status: 'active', slug: 'a', created_at: '2026-01-01', updated_at: '2026-02-01' },
      { ...base, status: 'active', slug: 'b', created_at: '2026-01-01', updated_at: null },
      { ...base, status: 'paused', outcome: null, slug: 'c', created_at: '2026-01-01' },
    ]);
    expect(e.map((x) => [x.url, x.lastModified])).toEqual([
      ['https://www.mydemocracy.app/campaign/a', '2026-02-01'],
      ['https://www.mydemocracy.app/campaign/b', '2026-01-01'],
    ]);
  });
});

describe('public/robots.txt', () => {
  const txt = readFileSync(path.resolve(__dirname, '../../../public/robots.txt'), 'utf8');
  const groups = txt
    .split(/\n\s*\n/)
    .map((g) => g.split('\n').filter((l) => l && !l.startsWith('#')))
    .filter((g) => g.some((l) => l.startsWith('User-agent')));
  const agents = [
    'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
    'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'Bingbot',
  ];
  it('names each AI crawler in a group that allows the site and keeps the disallows', () => {
    for (const a of agents) {
      const g = groups.find((x) => x.includes(`User-agent: ${a}`));
      expect(g, a).toBeDefined();
      expect(g).toContain('Allow: /');
      for (const d of ['/api/', '/dashboard/', '/admin/']) expect(g).toContain(`Disallow: ${d}`);
    }
  });
  it('keeps the wildcard group closed to the API and does not block issue pages', () => {
    const star = groups.find((x) => x.includes('User-agent: *'))!;
    expect(star).toContain('Disallow: /api/');
    expect(txt).not.toMatch(/Disallow:\s*\/(campaign|issues)/);
  });
});
