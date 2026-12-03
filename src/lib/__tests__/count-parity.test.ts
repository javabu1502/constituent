import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * One campaign with a letter step, a story action and a sign-on action, and
 * the same numbers out of every loader that shows them.
 *
 * Ann writes a letter, shares a story and signs. Bob writes to a step. Cat
 * shares a story and Eve signs. A revoked story, a withdrawn signature and a
 * test sender are in the rows and must be in no number. The totals by kind
 * add up to the campaign, and the people in the campaign are never more than
 * the people in its actions added together.
 */

import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {} }), usePathname: () => '/dashboard/report' }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));

const NOW = new Date('2026-12-03T12:00:00Z').getTime();
const EXPECTED = { people: 4, letters: 2, stories: 2, signatures: 2 };

const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: slug, parent_campaign_id: parent, creator_id: 'org', org_user_id: 'org', campaign_type: type,
  created_at: '2026-10-01T00:00:00Z', direction: 'support', outcome: null, org_name: 'Org', action_count: 999, story_count: 999, ...extra,
});
const msg = (id: string, campaign_id: string, email: string): Row => ({
  id, campaign_id, advocate_name: `P ${id}`, advocate_email: email, advocate_city: 'Reno', advocate_state: 'NV',
  delivery_status: 'cwc_delivered', delivery_method: 'cwc', legislator_id: 'L1', legislator_name: 'Sen. One',
  legislator_party: 'Democratic', legislator_level: 'federal', legislator_chamber: 'senate', message_intent: null,
  created_at: '2026-11-20T00:00:00Z',
});
const story = (id: string, email: string | null, extra: Row = {}): Row => ({
  id, campaign_id: 'st', storyteller_name: email ? 'Sam' : null, storyteller_email: email, status: 'active', revoked_at: null,
  attribution_level: 'named', consent_usage_snapshot: { granted_uses: [] }, state: 'NV', language: 'en', created_at: '2026-11-21T00:00:00Z', ...extra,
});
const sig = (id: string, email: string, extra: Row = {}): Row => ({
  id, campaign_id: 'sg', name: 'Pat', email, city: 'Reno', state: 'NV', withdrawn_at: null, created_at: '2026-11-22T00:00:00Z', ...extra,
});

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    camp('p', 'hb-1', 'advocacy', null, { bill_ref: 'HB 1' }),
    camp('s1', 'hb-1-committee', 'advocacy', 'p', { stage_goal: 'committee' }),
    camp('st', 'hb-1-stories', 'storytelling', 'p'),
    camp('sg', 'hb-1-sign', 'signon', 'p'),
  ];
  tables.messages = [msg('m1', 'p', 'ann@x.org'), msg('m2', 's1', 'bob@x.org')];
  tables.campaign_actions = [];
  tables.stories = [
    story('t1', 'ann@x.org'),
    story('t2', 'cat@x.org'),
    story('t3', 'dan@x.org', { status: 'revoked', revoked_at: '2026-11-23T00:00:00Z' }),
  ];
  tables.campaign_signatures = [
    sig('g1', 'ann@x.org'),
    sig('g2', 'eve@x.org'),
    sig('g3', 'fay@x.org', { withdrawn_at: '2026-11-24T00:00:00Z' }),
    sig('g4', 'canary@x.org', { name: 'Canary' }),
  ];
  tables.social_posts = [];
  tables.campaign_notes = [];
  tables.legislator_positions = [];
  tables.campaign_stakeholders = [];
});

const links = () =>
  (tables.campaigns as Array<{ id: string; slug: string; parent_campaign_id: string | null }>).map((c) => ({ id: c.id, slug: c.slug, parent_campaign_id: c.parent_campaign_id }));
const db = async () => (await import('@/lib/supabase')).createAdminClient() as never;

describe('one fixture through every loader', () => {
  it('dashboard counts', async () => {
    const { loadDashboardCounts } = await import('../campaign-counts');
    const loaded = await loadDashboardCounts(await db(), links());
    expect(loaded!.byInitiative['p']).toEqual({ participants: EXPECTED.people, messages: EXPECTED.letters, stories: EXPECTED.stories, signatures: EXPECTED.signatures });
    expect(loaded!.portfolio).toEqual(loaded!.byInitiative['p']);
  });

  it('the hub and the assistant', async () => {
    const { loadInitiative, getInitiativeCounts } = await import('../campaign-counts');
    const hub = await loadInitiative(await db(), { id: 'p', slug: 'hb-1' }, [
      { id: 's1', slug: 'hb-1-committee' }, { id: 'st', slug: 'hb-1-stories' }, { id: 'sg', slug: 'hb-1-sign' },
    ]);
    expect(hub.summary).toMatchObject({ participants: EXPECTED.people, messages: EXPECTED.letters, stories: EXPECTED.stories, signatures: EXPECTED.signatures });
    const c = await getInitiativeCounts(await db(), 'p');
    expect(c).toMatchObject({ participants: EXPECTED.people, messages: EXPECTED.letters, stories: EXPECTED.stories, signatures: EXPECTED.signatures });
    expect(c.campaignIds.sort()).toEqual(['p', 's1', 'sg', 'st']);
  });

  it('the actions list, and sums by kind equal the campaign', async () => {
    const { loadActionCounts, loadDashboardCounts } = await import('../campaign-counts');
    const own = await loadActionCounts(await db(), links());
    expect(own).toEqual({
      s1: { participants: 1, messages: 1, stories: 0, signatures: 0 },
      st: { participants: 2, messages: 0, stories: 2, signatures: 0 },
      sg: { participants: 2, messages: 0, stories: 0, signatures: 2 },
    });
    const total = (await loadDashboardCounts(await db(), links()))!.byInitiative['p'];
    const actions = Object.values(own!);
    // The parent's own flow holds the letter from Ann.
    expect(actions.reduce((t, a) => t + a.messages, 0) + 1).toBe(total.messages);
    expect(actions.reduce((t, a) => t + a.stories, 0)).toBe(total.stories);
    expect(actions.reduce((t, a) => t + a.signatures, 0)).toBe(total.signatures);
    expect(total.participants).toBeLessThanOrEqual(actions.reduce((t, a) => t + a.participants, 0) + 1);
  });

  it('the campaign report: people include storytellers and signers, letters do not', async () => {
    const { buildCampaignReport } = await import('../report');
    const report = await buildCampaignReport((tables.campaigns as Row[])[0] as never, NOW);
    expect(report.reach.constituents).toBe(EXPECTED.people);
    expect(report.reach.messages).toBe(EXPECTED.letters);
    expect(report.reach.delivered + report.reach.inFlight + report.reach.selfSent).toBe(report.reach.messages);
    expect(report.reach.officialsContacted).toBe(1);
    expect(report.topOfficials.reduce((t, o) => t + o.messages, 0)).toBe(EXPECTED.letters);
    expect(report.reach.stories).toBe(EXPECTED.stories);
    expect(report.reach.signatures).toBe(EXPECTED.signatures);
    expect(report.kinds).toEqual({ letters: true, stories: true, signatures: true });
    // One row per action: the campaign's own first, then the letter step, then the others as added.
    expect(report.actions?.map((a) => `${a.slug}:${a.kind}`)).toEqual(['hb-1:letter', 'hb-1-committee:letter', 'hb-1-stories:story', 'hb-1-sign:signon']);
    const rowSum = (k: 'letters' | 'stories' | 'signatures') => report.actions!.reduce((t, a) => t + a[k], 0);
    expect(rowSum('letters')).toBe(report.reach.messages);
    expect(rowSum('stories')).toBe(report.reach.stories);
    expect(rowSum('signatures')).toBe(report.reach.signatures);
    expect(report.actions!.reduce((t, a) => t + a.people, 0)).toBeGreaterThanOrEqual(report.reach.constituents);
  });

  it('the all-campaign report', async () => {
    const { OrgReportView } = await import('@/components/dashboard/OrgReportView');
    const el = await OrgReportView({ orgUserId: 'org', fallbackOrgName: 'Org' });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html).toContain(`People who took part ${EXPECTED.people}`);
    expect(html).toContain(`Letters sent ${EXPECTED.letters}`);
  });

  it('the actions panel names each kind with its own count', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const el = await CampaignStages({ campaign: { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null, campaign_type: 'advocacy', is_official: false } });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html).toContain('Actions');
    expect(html).toContain('+ Add an action');
    expect(html).toContain('Write to your officials');
    expect(html).toContain('Share your story');
    expect(html).toContain('2 stories');
    expect(html).toContain('2 signatures');
    expect(html).toContain('1 letter sent');
    expect(html).not.toContain('999');
  });

  it('an official weigh-in is never offered Add an action', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const el = await CampaignStages({ campaign: { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null, campaign_type: 'advocacy', is_official: true } });
    const html = renderToStaticMarkup(el as never).replace(/<[^>]+>/g, ' ');
    expect(html).not.toContain('Add an action');
  });

  it('the public campaign page reads the same numbers as the hub', async () => {
    const { publicCampaignCounts } = await import('../public-counts');
    const { loadInitiative } = await import('../campaign-counts');
    const pub = await publicCampaignCounts('p');
    const hub = await loadInitiative(await db(), { id: 'p', slug: 'hb-1' }, [
      { id: 's1', slug: 'hb-1-committee' }, { id: 'st', slug: 'hb-1-stories' }, { id: 'sg', slug: 'hb-1-sign' },
    ]);
    expect(pub).toEqual({ participants: hub.summary.participants, messages: hub.summary.messages, stories: hub.summary.stories, signatures: hub.summary.signatures });
    expect(pub!.messages).toBe(EXPECTED.letters);
  });

  it('the Actions list starts with the campaign own flow and its letters add up to the header', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const { loadDashboardCounts } = await import('../campaign-counts');
    const el = await CampaignStages({ campaign: { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null, campaign_type: 'advocacy', is_official: false } });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html.indexOf('own link')).toBeGreaterThan(-1);
    expect(html.indexOf('HB 1')).toBeLessThan(html.indexOf('hb-1-committee'));
    // Own flow 1 letter (Ann) + step 1 letter (Bob) = the header's letters.
    const total = (await loadDashboardCounts(await db(), links()))!.byInitiative['p'].messages;
    expect(total).toBe(2);
    expect((html.match(/1 letter sent/g) ?? []).length).toBe(2);
  });

  it('a top-level story campaign lists its own flow and offers no Add an action', async () => {
    tables.campaigns = [camp('only', 'just-stories', 'storytelling', null)];
    tables.messages = [];
    tables.stories = [story('x1', 'a@x.org', { campaign_id: 'only' }), story('x2', 'b@x.org', { campaign_id: 'only' })];
    tables.campaign_signatures = [];
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const el = await CampaignStages({ campaign: { id: 'only', slug: 'just-stories', headline: 'Just stories', parent_campaign_id: null, campaign_type: 'storytelling', is_official: false } });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html).toContain('Share your story');
    expect(html).toContain('2 stories');
    expect(html).not.toContain('Add an action');
  });

  it('an action hub shows only the back-link, with no own-flow row', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const el = await CampaignStages({ campaign: { id: 'st', slug: 'hb-1-stories', headline: 'Stories', parent_campaign_id: 'p', campaign_type: 'storytelling' } });
    const html = renderToStaticMarkup(el as never).replace(/<[^>]+>/g, ' ');
    expect(html).toContain('This is an action in');
    expect(html).not.toContain('own link');
  });

  it('the public progress line and the people figure are the people count, in both languages', async () => {
    const { publicCampaignCounts, proofFigures } = await import('../public-counts');
    const { campaignPageCopy } = await import('../copy/campaign-page');
    const pub = await publicCampaignCounts('p');
    const f = proofFigures(false, pub, { actionCount: 999, storyCount: 999 });
    expect(f.progress).toBe(EXPECTED.people);
    expect(f.letters).toBe(EXPECTED.letters);
    expect(campaignPageCopy('en').progressLetters(f.progress)).toBe('4 people have written so far');
    expect(campaignPageCopy('es').progressLetters(f.progress)).toBe('4 personas han escrito hasta ahora');
    expect(campaignPageCopy('en').progressLetters(1)).toBe('1 person has written so far');
    expect(campaignPageCopy('es').progressLetters(1)).toBe('1 persona ha escrito hasta ahora');
    // A story page counts storytellers, and an official weigh-in keeps its counters.
    expect(proofFigures(true, pub, { actionCount: 999, storyCount: 999 }).storytellers).toBe(pub!.participants);
    expect(proofFigures(false, null, { actionCount: 7, storyCount: 3 }).progress).toBe(7);
  });
});
