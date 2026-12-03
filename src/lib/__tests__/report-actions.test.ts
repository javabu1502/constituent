import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { query, tables, type Row } from './fake-db';

/**
 * One campaign report for a campaign with a letter action, a story action and a
 * sign-on action: the figures, the per-action rows, the period, the stories
 * that may be printed, and the files that cover all of its actions.
 */

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'org' } } }) } }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/campaign/hb-1/report',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: () => { throw new Error('REDIRECT'); },
}));
vi.mock('@/lib/org-context', () => ({ canActForCampaign: vi.fn(async () => true) }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));
vi.mock('@/lib/legislators', () => ({ findSenators: () => [] }));

import { buildCampaignReport, allowsReports, storyCredit } from '../report';
import { GET as storiesCsv } from '@/app/api/campaigns/[slug]/stories/export/route';
import { GET as signaturesRoute } from '@/app/api/campaigns/[slug]/signatures/route';
import type { ReportPeriod } from '../report-period';

const NOW = Date.parse('2026-12-03T20:00:00Z');
const SEPT: ReportPeriod = { from: '2026-09-01', to: '2026-09-30' };

const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: `Headline ${slug}`, parent_campaign_id: parent, creator_id: 'org', org_user_id: 'org', campaign_type: type,
  is_official: false, direction: 'support', support_count: 0, oppose_count: 0, outcome: null, outcome_note: null, org_name: 'Org',
  created_at: '2026-08-01T00:00:00Z', ...extra,
});
const story = (id: string, extra: Row = {}): Row => ({
  id, campaign_id: 'st', status: 'active', revoked_at: null, storyteller_name: 'Pat Doe', storyteller_email: null, attribution_level: 'named',
  consent_usage_snapshot: { granted_uses: ['included_in_reports'] }, state: 'NV', title: `Title ${id}`, body: `Body of ${id}.`, body_en: null,
  summary: null, pull_quote: null, language: 'en', created_at: '2026-09-10T12:00:00Z', ...extra,
});
const sig = (id: string, email: string, extra: Row = {}): Row => ({
  id, campaign_id: 'sg', name: `Signer ${id}`, email, street: '1 Main St', city: 'Reno', state: 'NV', zip: '89501', withdrawn_at: null,
  created_at: '2026-09-12T12:00:00Z', ...extra,
});

const PARENT = () => (tables.campaigns as Row[])[0] as Parameters<typeof buildCampaignReport>[0];

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    camp('p', 'hb-1', 'advocacy', null),
    camp('st', 'hb-1-stories', 'storytelling', 'p', { created_at: '2026-08-03T00:00:00Z' }),
    camp('sg', 'hb-1-sign', 'signon', 'p', { created_at: '2026-08-04T00:00:00Z' }),
  ];
  tables.messages = [
    { id: 'm1', campaign_id: 'p', advocate_name: 'Ann Lee', advocate_email: 'ann@real.org', advocate_city: 'Reno', advocate_state: 'NV', delivery_status: 'cwc_delivered', delivery_method: 'cwc', legislator_id: 'L1', legislator_name: 'Sen. One', legislator_party: 'Democratic', legislator_level: 'federal', legislator_chamber: 'senate', message_intent: null, created_at: '2026-09-05T12:00:00Z' },
  ];
  tables.campaign_actions = [];
  tables.stories = [
    story('s1', { storyteller_name: 'Alice Ortiz', summary: 'A parent lost a slot.', pull_quote: 'We got one week notice.', storyteller_email: 'alice@real.org' }),
    story('s2', { storyteller_name: 'Bob Stone', attribution_level: 'first_name_only' }),
    story('s3', { storyteller_name: 'Cara Moss', attribution_level: 'anonymous' }),
    story('s4', { body: 'NOT ALLOWED TEXT', title: 'NOT ALLOWED TITLE', consent_usage_snapshot: { granted_uses: ['shared_with_legislators'] } }),
    story('s5', { body: 'REVOKED TEXT', status: 'revoked', revoked_at: '2026-09-20T00:00:00Z' }),
    story('s6', { body: 'AUGUST STORY', created_at: '2026-08-20T12:00:00Z' }),
    story('s7', { body: 'NO CONSENT AT ALL', consent_usage_snapshot: null }),
  ];
  tables.campaign_signatures = [
    sig('g1', 'ann@real.org'),
    sig('g2', 'gus@real.org', { created_at: '2026-08-15T12:00:00Z' }),
    sig('g3', 'hal@real.org', { withdrawn_at: '2026-09-13T00:00:00Z' }),
  ];
  tables.social_posts = [];
  tables.campaign_notes = [];
  tables.legislator_positions = [];
  tables.campaign_stakeholders = [];
});

describe('the report of a campaign with a letter, a story and a sign-on action', () => {
  it('reaches people, letters, stories and signatures, each from the live rows', async () => {
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.kinds).toEqual({ letters: true, stories: true, signatures: true });
    expect(r.reach.messages).toBe(1);
    // s5 is revoked and g3 is withdrawn: in no number.
    expect(r.reach.stories).toBe(6);
    expect(r.reach.signatures).toBe(2);
    // Ann wrote a letter and signed: one person. Gus signed. Six stories, each its own person
    // because only Alice's email is kept.
    expect(r.reach.constituents).toBe(1 + 1 + 6);
  });

  it('lists one row per action, its own first, each with its own counts', async () => {
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.actions).toEqual([
      { slug: 'hb-1', headline: 'Headline hb-1', kind: 'letter', goal: null, people: 1, letters: 1, stories: 0, signatures: 0 },
      { slug: 'hb-1-stories', headline: 'Headline hb-1-stories', kind: 'story', goal: null, people: 6, letters: 0, stories: 6, signatures: 0 },
      { slug: 'hb-1-sign', headline: 'Headline hb-1-sign', kind: 'signon', goal: null, people: 2, letters: 0, stories: 0, signatures: 2 },
    ]);
    // Ann is in the letter row and in the sign-on row, once in the total.
    expect(r.actions!.reduce((t, a) => t + a.people, 0)).toBe(r.reach.constituents + 1);
  });

  it('has no table for a campaign with one action', async () => {
    tables.campaigns = [(tables.campaigns as Row[])[0]];
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.actions).toBeNull();
    expect(r.kinds).toEqual({ letters: true, stories: false, signatures: false });
  });

  it('a campaign made of actions has no row for itself', async () => {
    (tables.campaigns as Row[])[0] = camp('p', 'hb-1', 'topic', null);
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.actions!.map((a) => a.slug)).toEqual(['hb-1-stories', 'hb-1-sign']);
  });
});

describe('the period', () => {
  it('limits stories and signatures as well as letters', async () => {
    const r = await buildCampaignReport(PARENT(), NOW, SEPT);
    // s6 was shared in August, and g2 signed in August.
    expect(r.reach.stories).toBe(5);
    expect(r.reach.signatures).toBe(1);
    expect(r.reach.messages).toBe(1);
    expect(r.storyList!.shown.map((s) => s.text)).not.toContain('AUGUST STORY');
    expect(r.actions!.find((a) => a.kind === 'story')!.stories).toBe(5);
    expect(r.actions!.find((a) => a.kind === 'signon')!.signatures).toBe(1);
  });

  it('a period with nothing in it reports zero stories and signatures', async () => {
    const r = await buildCampaignReport(PARENT(), NOW, { from: '2026-01-01', to: '2026-01-31' });
    expect(r.reach.stories).toBe(0);
    expect(r.reach.signatures).toBe(0);
    expect(r.storyList).toBeNull();
  });
});

describe('the stories that may be printed', () => {
  it('shows a story only when its storyteller allowed use in reports', async () => {
    const r = await buildCampaignReport(PARENT(), NOW);
    const text = r.storyList!.shown.map((s) => s.text);
    expect(text).toContain('Body of s1.');
    expect(text).toContain('Body of s2.');
    expect(text).toContain('Body of s3.');
    expect(text).toContain('AUGUST STORY');
    expect(JSON.stringify(r)).not.toContain('NOT ALLOWED TEXT');
    expect(JSON.stringify(r)).not.toContain('NOT ALLOWED TITLE');
    expect(JSON.stringify(r)).not.toContain('NO CONSENT AT ALL');
  });

  it('counts the others and says how many were left out', async () => {
    const r = await buildCampaignReport(PARENT(), NOW);
    // s4 (another use) and s7 (no consent record): counted, not shown.
    expect(r.storyList!.notShown).toBe(2);
    expect(r.storyList!.shown.length + r.storyList!.notShown).toBe(r.reach.stories);
  });

  it('never shows a revoked story, and does not count it', async () => {
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(JSON.stringify(r)).not.toContain('REVOKED TEXT');
    expect(r.reach.stories).toBe(6);
    // A revoked story that reaches the report as a row is dropped there too.
    const { assembleCampaignReport } = await import('../report');
    const revoked = story('x', { status: 'revoked' }) as never;
    const withdrawn = story('y', { revoked_at: '2026-09-20T00:00:00Z' }) as never;
    const a = assembleCampaignReport(PARENT(), { messages: [], stories: [revoked, withdrawn], socialPosts: [], insights: null, actions: null, orgEffort: null, coalition: null }, NOW);
    expect(a.storyList).toBeNull();
    expect(a.storyImpact?.total).toBe(0);
  });

  it('credits each storyteller as they chose', async () => {
    const r = await buildCampaignReport(PARENT(), NOW);
    const byText = Object.fromEntries(r.storyList!.shown.map((s) => [s.text, s]));
    expect(byText['Body of s1.']).toMatchObject({ attribution: 'named', credit: 'Alice Ortiz', summary: 'A parent lost a slot.', pullQuote: 'We got one week notice.' });
    expect(byText['Body of s2.']).toMatchObject({ attribution: 'first_name_only', credit: 'Bob' });
    expect(byText['Body of s3.']).toMatchObject({ attribution: 'anonymous', credit: null });
    // The email of a storyteller is never in the list.
    expect(JSON.stringify(r.storyList)).not.toContain('alice@real.org');
    expect(JSON.stringify(r.storyList)).not.toContain('Cara');
    expect(JSON.stringify(r.storyList)).not.toContain('Stone');
  });

  it('the permission check reads the one stored field', () => {
    expect(allowsReports({ consent_usage_snapshot: { granted_uses: ['included_in_reports'] } })).toBe(true);
    expect(allowsReports({ consent_usage_snapshot: { granted_uses: ['published_web_social'] } })).toBe(false);
    expect(allowsReports({ consent_usage_snapshot: { granted_uses: [] } })).toBe(false);
    expect(allowsReports({ consent_usage_snapshot: null })).toBe(false);
  });

  it('a named story with no name on file is credited as anonymous', () => {
    expect(storyCredit({ attribution_level: 'named', storyteller_name: ' ' })).toEqual({ attribution: 'anonymous', credit: null });
  });
});

describe('the report page', () => {
  const render = async (sp: Record<string, string> = {}) => {
    const { default: Page } = await import('@/app/campaign/[slug]/report/page');
    const html = renderToStaticMarkup((await Page({ params: Promise.resolve({ slug: 'hb-1' }), searchParams: Promise.resolve(sp) })) as never);
    return { html, text: html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
  };

  it('has a tile for each kind, a row for each action and the exports that apply', async () => {
    const { html, text } = await render();
    for (const t of ['People who took part', 'Letters sent', 'Stories shared', 'Signatures', 'Participation by action']) expect(text).toContain(t);
    expect(text).toContain('Write to your officials');
    expect(text).toContain('Share your story');
    expect(text).toContain('Sign the letter');
    for (const href of ['/messages/export', '/participants?', '/stories/export', '/signatures?']) expect(html).toContain(href);
    expect(html).toContain('office=all');
  });

  it('carries the period into every export', async () => {
    const { html } = await render({ from: '2026-09-01', to: '2026-09-30' });
    for (const href of ['messages/export', 'participants', 'stories/export', 'signatures']) {
      const link = html.match(new RegExp(`href="[^"]*${href}[^"]*"`))?.[0] ?? '';
      expect(link, href).toContain('from=2026-09-01');
      expect(link, href).toContain('to=2026-09-30');
    }
  });

  it('lists the allowed stories with their credit, and says how many are not shown', async () => {
    const { text } = await render();
    expect(text).toContain('Stories');
    expect(text).toContain('Alice Ortiz');
    expect(text).toContain('We got one week notice.');
    expect(text).toContain('Anonymous');
    expect(text).toContain('2 stories are counted in this report and not shown here, because their storytellers did not allow use in reports.');
    expect(text).not.toContain('NOT ALLOWED TEXT');
    expect(text).not.toContain('REVOKED TEXT');
    expect(text).not.toContain('alice@real.org');
  });

  it('says in How we count that one person can be counted twice', async () => {
    const { text } = await render();
    expect(text).toContain('A storyteller’s email address is kept only when they agreed to be contacted.');
    expect(text).toContain('may be counted twice');
    expect(text).toContain('Signatures that have not been withdrawn');
  });

  it('leaves out the stories and signatures tiles for a campaign with neither', async () => {
    tables.campaigns = [(tables.campaigns as Row[])[0]];
    tables.stories = [];
    tables.campaign_signatures = [];
    const { text } = await render();
    expect(text).toContain('Letters sent');
    expect(text).not.toContain('Signatures');
    expect(text).not.toContain('Stories shared');
    expect(text).not.toContain('Participation by action');
    expect(text).not.toContain('may be counted twice');
  });

  it('the print rules keep a row, a story and a heading together', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/app/globals.css', 'utf8');
    expect(css).toMatch(/\.report-print section article,[\s\S]*\.report-print section tr,[\s\S]*break-inside: avoid/);
    expect(css).toMatch(/\.report-print thead \{\s*display: table-header-group/);
  });
});

describe('the files for a top-level campaign', () => {
  const get = (path: string) => new NextRequest(`http://localhost/api/campaigns/hb-1/${path}`);
  const params = { params: Promise.resolve({ slug: 'hb-1' }) };

  it('the stories file covers the stories of its actions, and the period', async () => {
    const all = await (await storiesCsv(get('stories/export'), params)).text();
    expect(all).toContain('Body of s1.');
    expect(all).not.toContain('REVOKED TEXT');
    const sept = await storiesCsv(get('stories/export?from=2026-09-01&to=2026-09-30'), params);
    const text = await sept.text();
    expect(text).toContain('Body of s1.');
    expect(text).not.toContain('AUGUST STORY');
    expect(sept.headers.get('Content-Disposition')).toContain('hb-1-stories-2026-09-01_to_2026-09-30.csv');
  });

  it('the signatures file covers the sign-on letters among its actions, and the period', async () => {
    const res = await signaturesRoute(get('signatures?format=csv&office=all'), params);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.split(/\r?\n/)[0]).toBe('Letter,Name,Street,City,State,ZIP,Email,Date signed');
    expect(text).toContain('Headline hb-1-sign');
    expect(text).toContain('gus@real.org');
    expect(text).not.toContain('hal@real.org');
    const sept = await signaturesRoute(get('signatures?format=csv&office=all&from=2026-09-01&to=2026-09-30'), params);
    const septText = await sept.text();
    expect(septText).toContain('ann@real.org');
    expect(septText).not.toContain('gus@real.org');
    expect(sept.headers.get('Content-Disposition')).toContain('hb-1-signatures-2026-09-01_to_2026-09-30.csv');
  });

  it('the signatures list for an office total follows the period too', async () => {
    const res = await signaturesRoute(get('signatures?from=2026-09-01&to=2026-09-30'), params);
    expect((await res.json()).total).toBe(1);
  });

  it('a campaign with no sign-on letter has no signatures file', async () => {
    tables.campaigns = (tables.campaigns as Row[]).filter((c) => c.id !== 'sg');
    expect((await signaturesRoute(get('signatures?format=csv&office=all'), params)).status).toBe(400);
  });

  it('a sign-on action is covered on its own, and an action of another kind is not', async () => {
    const own = { params: Promise.resolve({ slug: 'hb-1-sign' }) };
    expect((await signaturesRoute(new NextRequest('http://localhost/api/campaigns/hb-1-sign/signatures'), own)).status).toBe(200);
    const stories = { params: Promise.resolve({ slug: 'hb-1-stories' }) };
    expect((await signaturesRoute(new NextRequest('http://localhost/api/campaigns/hb-1-stories/signatures'), stories)).status).toBe(400);
  });
});
