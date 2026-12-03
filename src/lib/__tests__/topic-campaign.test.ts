import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * A campaign that only holds actions ('topic'): the same rows through every
 * loader, the hub, the public page and the embed. The topic has a letter
 * action, a story action and a sign-on action, plus a closed one.
 */

import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {} }),
  usePathname: () => '/dashboard/report',
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: () => { throw new Error('REDIRECT'); },
}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));
vi.mock('@/lib/congress-api', () => ({ fetchBillCard: vi.fn(async () => null) }));
vi.mock('@/lib/campaign-topic', () => ({ getCampaignTopic: vi.fn(async () => null), getCampaignTopicWithParent: vi.fn(async () => null) }));
vi.mock('@/components/campaign/BillJourney', () => ({ BillJourney: () => null }));
vi.mock('@/components/campaign/CampaignParticipate', () => ({ CampaignParticipate: () => 'LETTER FLOW' }));
vi.mock('@/components/campaign/StorytellerFlow', () => ({ StorytellerFlow: () => 'STORY FLOW' }));
vi.mock('@/components/campaign/SignOnChoice', () => ({ SignOnChoice: () => 'SIGN FLOW' }));
vi.mock('@/components/campaign/CopyLinkButton', () => ({ CopyLinkButton: () => null }));
vi.mock('@/components/embed/EmbedAutoHeight', () => ({ EmbedAutoHeight: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/embed/EmbedAttribution', () => ({ EmbedAttribution: () => null }));

const NOW = new Date('2026-12-03T12:00:00Z').getTime();
const EXPECTED = { people: 4, letters: 2, stories: 2, signatures: 2 };

const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: `Headline ${slug}`, description: 'A description long enough', parent_campaign_id: parent,
  creator_id: 'org', org_user_id: 'org', campaign_type: type, status: 'active', approval_status: 'approved',
  visibility: 'unlisted', language: 'en', is_official: false, target_level: 'federal',
  created_at: '2026-10-01T00:00:00Z', direction: 'support', outcome: null, org_name: 'Org', action_count: 999, story_count: 999, ...extra,
});
const msg = (id: string, campaign_id: string, email: string): Row => ({
  id, campaign_id, advocate_name: `P ${id}`, advocate_email: email, advocate_city: 'Reno', advocate_state: 'NV',
  delivery_status: 'cwc_delivered', delivery_method: 'cwc', legislator_id: 'L1', legislator_name: 'Sen. One',
  legislator_party: 'Democratic', legislator_level: 'federal', legislator_chamber: 'senate', message_intent: null,
  created_at: '2026-11-20T00:00:00Z',
});
const story = (id: string, email: string, extra: Row = {}): Row => ({
  id, campaign_id: 'st', storyteller_name: 'Sam', storyteller_email: email, status: 'active', revoked_at: null,
  attribution_level: 'named', consent_usage_snapshot: { granted_uses: [] }, state: 'NV', language: 'en', created_at: '2026-11-21T00:00:00Z', ...extra,
});
const sig = (id: string, email: string, extra: Row = {}): Row => ({
  id, campaign_id: 'sg', name: 'Pat', email, city: 'Reno', state: 'NV', withdrawn_at: null, created_at: '2026-11-22T00:00:00Z', ...extra,
});

const text = (el: unknown) => renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    camp('tp', 'fund-child-care', 'topic', null, { headline: 'Fund child care', target_level: 'federal' }),
    camp('a1', 'child-care-letters', 'advocacy', 'tp', { stage_goal: 'custom', headline: 'Write to Congress', created_at: '2026-10-02T00:00:00Z' }),
    camp('st', 'child-care-stories', 'storytelling', 'tp', { headline: 'Tell us your story', created_at: '2026-10-03T00:00:00Z' }),
    camp('sg', 'child-care-sign', 'signon', 'tp', { headline: 'Sign the letter', created_at: '2026-10-04T00:00:00Z' }),
    camp('old', 'child-care-old', 'advocacy', 'tp', { headline: 'An old action', status: 'closed', created_at: '2026-10-05T00:00:00Z' }),
  ];
  tables.messages = [msg('m1', 'a1', 'ann@x.org'), msg('m2', 'a1', 'bob@x.org')];
  tables.campaign_actions = [];
  tables.stories = [story('t1', 'ann@x.org'), story('t2', 'cat@x.org'), story('t3', 'dan@x.org', { status: 'revoked', revoked_at: '2026-11-23T00:00:00Z' })];
  tables.campaign_signatures = [sig('g1', 'ann@x.org'), sig('g2', 'eve@x.org'), sig('g3', 'fay@x.org', { withdrawn_at: '2026-11-24T00:00:00Z' })];
  tables.social_posts = [];
  tables.campaign_notes = [];
  tables.legislator_positions = [];
  tables.campaign_stakeholders = [];
});

const links = () =>
  (tables.campaigns as Array<{ id: string; slug: string; parent_campaign_id: string | null }>).map((c) => ({ id: c.id, slug: c.slug, parent_campaign_id: c.parent_campaign_id }));
const kids = () => [
  { id: 'a1', slug: 'child-care-letters' }, { id: 'st', slug: 'child-care-stories' },
  { id: 'sg', slug: 'child-care-sign' }, { id: 'old', slug: 'child-care-old' },
];
const db = async () => (await import('@/lib/supabase')).createAdminClient() as never;
const TOPIC_ROW = () => (tables.campaigns as Row[])[0];

describe('the helpers', () => {
  it('a topic has no action of its own; every other row is its own first action', async () => {
    const { ownAction, actionsOf, isTopic } = await import('../campaign-actions');
    expect(isTopic('topic')).toBe(true);
    expect(isTopic('advocacy')).toBe(false);
    expect(ownAction({ campaign_type: 'topic' })).toBeNull();
    const letter = { campaign_type: 'advocacy' };
    expect(ownAction(letter)).toBe(letter);
    const child = { campaign_type: 'storytelling' };
    expect(actionsOf({ campaign_type: 'topic' }, [child])).toEqual([child]);
    expect(actionsOf(letter, [child])).toEqual([letter, child]);
  });
});

describe('one topic fixture through every loader', () => {
  it('dashboard counts, hub and public counts agree', async () => {
    const { loadDashboardCounts, loadInitiative, getInitiativeCounts } = await import('../campaign-counts');
    const { publicCampaignCounts } = await import('../public-counts');
    const want = { participants: EXPECTED.people, messages: EXPECTED.letters, stories: EXPECTED.stories, signatures: EXPECTED.signatures };
    const loaded = await loadDashboardCounts(await db(), links());
    expect(loaded!.byInitiative['tp']).toEqual(want);
    const hub = await loadInitiative(await db(), { id: 'tp', slug: 'fund-child-care' }, kids());
    expect(hub.summary).toMatchObject(want);
    expect(await getInitiativeCounts(await db(), 'tp')).toMatchObject(want);
    expect(await publicCampaignCounts('tp')).toEqual(want);
  });

  it('the actions add up to the campaign', async () => {
    const { loadActionCounts, loadDashboardCounts } = await import('../campaign-counts');
    const own = (await loadActionCounts(await db(), links()))!;
    const total = (await loadDashboardCounts(await db(), links()))!.byInitiative['tp'];
    const all = Object.values(own);
    expect(all.reduce((t, a) => t + a.messages, 0)).toBe(total.messages);
    expect(all.reduce((t, a) => t + a.stories, 0)).toBe(total.stories);
    expect(all.reduce((t, a) => t + a.signatures, 0)).toBe(total.signatures);
    expect(total.participants).toBeLessThanOrEqual(all.reduce((t, a) => t + a.participants, 0));
  });

  it('the campaign report takes totals from its actions', async () => {
    const { buildCampaignReport } = await import('../report');
    const report = await buildCampaignReport(TOPIC_ROW() as never, NOW);
    expect(report.reach.constituents).toBe(EXPECTED.people);
    expect(report.reach.messages).toBe(EXPECTED.letters);
    // No row for the campaign itself: it has no action of its own.
    expect(report.actions?.map((a) => a.slug)).toEqual(['child-care-letters', 'child-care-old', 'child-care-stories', 'child-care-sign']);
  });

  it('the all-campaign report treats the topic as the top-level campaign', async () => {
    const { OrgReportView } = await import('@/components/dashboard/OrgReportView');
    const html = text(await OrgReportView({ orgUserId: 'org', fallbackOrgName: 'Org' }));
    expect(html).toContain(`People who took part ${EXPECTED.people}`);
    expect(html).toContain(`Letters sent ${EXPECTED.letters}`);
    expect(html).toContain('Fund child care');
  });
});

describe('the hub Actions panel', () => {
  const topic = { id: 'tp', slug: 'fund-child-care', headline: 'Fund child care', parent_campaign_id: null, campaign_type: 'topic', is_official: false, direction: 'support' };

  it('lists the actions, offers Add an action and has no own-flow row', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const html = text(await CampaignStages({ campaign: topic }));
    expect(html).toContain('+ Add an action');
    expect(html).not.toContain('this campaign&#x27;s own link');
    expect(html).not.toContain('no actions yet');
    expect(html).toContain('Write to Congress');
    expect(html).toContain('Tell us your story');
    expect(html).toContain('2 stories');
  });

  it('says so when there are no actions yet', async () => {
    tables.campaigns = [(tables.campaigns as Row[])[0]];
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const html = text(await CampaignStages({ campaign: topic }));
    expect(html).toContain('This campaign has no actions yet. Add one to give supporters something to do.');
    expect(html).toContain('+ Add an action');
  });

  it('asks a letter action for a position when the campaign has none', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const el = await CampaignStages({ campaign: { ...topic, direction: null } });
    expect(renderToStaticMarkup(el as never)).toContain('needs_direction=1');
    const el2 = await CampaignStages({ campaign: topic });
    expect(renderToStaticMarkup(el2 as never)).not.toContain('needs_direction=1');
  });
});

describe('the public page of a topic', () => {
  const render = async (slug = 'fund-child-care') => {
    const { default: Page } = await import('@/app/campaign/[slug]/page');
    return renderToStaticMarkup((await Page({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) })) as never);
  };

  it('shows the headline, a list of its open actions with kind labels, and no letter flow', async () => {
    const html = await render();
    const plain = html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(plain).toContain('Fund child care');
    expect(plain).toContain('Ways to take part');
    expect(plain).toContain('Write to Congress');
    expect(plain).toContain('Write to your officials');
    expect(plain).toContain('Share your story');
    expect(plain).toContain('Sign the letter');
    expect(plain).not.toContain('An old action');
    expect(html).toContain('href="/campaign/child-care-letters"');
    expect(html).toContain('href="/campaign/child-care-stories"');
    expect(html).not.toContain('LETTER FLOW');
  });

  it('says there is nothing to do when no action is open', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.parent_campaign_id ? { ...c, status: 'closed' } : c));
    const plain = (await render()).replace(/<[^>]+>/g, ' ');
    expect(plain).toContain('There is nothing to do here yet.');
  });

  it('is in Spanish when the campaign is', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.id === 'tp' ? { ...c, language: 'es' } : c));
    const plain = (await render()).replace(/<[^>]+>/g, ' ');
    expect(plain).toContain('Formas de participar');
    expect(plain).toContain('Comparta su historia');
  });

  it('the embed of a topic lists its actions, each opening in a new tab', async () => {
    const { default: Embed } = await import('@/app/embed/[slug]/page');
    const html = renderToStaticMarkup((await Embed({ params: Promise.resolve({ slug: 'fund-child-care' }) })) as never);
    expect(html).toContain('href="/campaign/child-care-letters"');
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain('LETTER FLOW');
  });

  it('an official weigh-in with children still renders its own page, unchanged', async () => {
    tables.campaigns = [
      ...(tables.campaigns as Row[]),
      camp('off', 'official-q', 'advocacy', null, { is_official: true, visibility: 'public', headline: 'Official question' }),
    ];
    const html = await render('official-q');
    expect(html).toContain('LETTER FLOW');
    expect(html).not.toContain('Ways to take part');
  });
});

describe('sitemap and official pages with topic and child rows present', () => {
  it('only official, public, approved advocacy issues are listed', async () => {
    const { sitemapIssueEntries } = await import('../weigh-in-seo');
    const official = { ...camp('off', 'official-q', 'advocacy', null, { is_official: true, visibility: 'public' }), updated_at: null } as never;
    const rows = [...(tables.campaigns as Row[]), official] as never[];
    const entries = sitemapIssueEntries(rows);
    expect(entries.map((e) => e.url)).toEqual(['https://www.mydemocracy.app/campaign/official-q']);
    expect(sitemapIssueEntries([official])).toEqual(entries);
  });
});
