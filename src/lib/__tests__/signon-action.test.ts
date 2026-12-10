import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * A sign-on letter as an action: where its letter is shown, what its hub
 * lists, and how its signatures read next to letters and stories.
 */

import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'org' } } }) } }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {} }),
  usePathname: () => '/dashboard/report',
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: () => { throw new Error('REDIRECT'); },
}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));
vi.mock('@/lib/campaign-topic', () => ({ getCampaignTopic: vi.fn(async () => null), getCampaignTopicWithParent: vi.fn(async () => null) }));
vi.mock('@/components/campaign/SignOnChoice', () => ({ SignOnChoice: () => 'SIGN FLOW' }));
vi.mock('@/components/campaign/CampaignParticipate', () => ({ CampaignParticipate: () => 'LETTER FLOW' }));
vi.mock('@/components/campaign/CopyLinkButton', () => ({ CopyLinkButton: () => null }));
vi.mock('@/components/campaign/BillJourney', () => ({ BillJourney: () => null }));
vi.mock('@/lib/congress-api', () => ({ fetchBillCard: vi.fn(async () => null) }));
vi.mock('@/components/embed/EmbedAutoHeight', () => ({ EmbedAutoHeight: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/embed/EmbedAttribution', () => ({ EmbedAttribution: () => null }));
vi.mock('@/components/campaign/SignatoryRolls', async (orig) => {
  const real = await orig<typeof import('@/components/campaign/SignatoryRolls')>();
  return { ...real, SignatoryRolls: ({ targetLevel }: { targetLevel: string | null }) => `ROLLS ${real.rollLevelsFor(targetLevel).join('+')}` };
});
vi.mock('@/components/campaign/CampaignAnalytics', () => ({ CampaignAnalytics: () => null }));
vi.mock('@/components/campaign/BillStatusPanel', () => ({ BillStatusPanel: () => null }));
vi.mock('@/components/campaign/WhipBoard', () => ({ WhipBoard: () => null }));
vi.mock('@/components/campaign/CoalitionPanel', () => ({ CoalitionPanel: () => null }));
vi.mock('@/components/campaign/CampaignInsightsPanel', () => ({ CampaignInsightsPanel: () => null }));
vi.mock('@/components/campaign/CampaignHubToolbar', () => ({
  CampaignHubToolbar: (p: { canEditAction?: boolean; isStep: boolean }) => `TOOLBAR edit=${!p.isStep || !!p.canEditAction}`,
}));
vi.mock('@/components/campaign/CampaignHubTabs', () => ({
  CampaignHubTabs: ({ tabs }: { tabs: Array<{ label: string; panel: unknown }> }) =>
    tabs.filter((t) => t.panel).map((t) => `[${t.label}]`).join(''),
}));
vi.mock('@/lib/legislators', () => ({ findSenators: () => [] }));

const LETTER = 'Dear Chair Smith,\nWe ask you to fund child care this session.';

const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: `Headline ${slug}`, description: 'A description long enough', parent_campaign_id: parent,
  creator_id: 'org', org_user_id: 'org', campaign_type: type, status: 'active', approval_status: 'approved',
  visibility: 'unlisted', language: 'en', is_official: false, target_level: 'federal',
  created_at: '2026-10-01T00:00:00Z', direction: 'support', outcome: null, org_name: 'Org', action_count: 0, story_count: 0, ...extra,
});
const sig = (id: string, email: string, campaign_id = 'sg', extra: Row = {}): Row => ({
  id, campaign_id, name: 'Pat', email, city: 'Reno', state: 'NV', withdrawn_at: null, show_name_publicly: false,
  created_at: '2026-11-22T00:00:00Z', ...extra,
});
const text = (el: unknown) => renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    camp('tp', 'fund-child-care', 'topic', null, { headline: 'Fund child care', target_level: 'state', bill_level: 'state' }),
    camp('sg', 'child-care-sign', 'signon', 'tp', { headline: 'Sign the letter', letter_body: LETTER, target_level: 'state', created_at: '2026-10-04T00:00:00Z' }),
    camp('top', 'stand-alone-sign', 'signon', null, { headline: 'A letter to sign', letter_body: LETTER, language: 'es', target_level: 'federal' }),
  ];
  tables.messages = [];
  tables.campaign_actions = [];
  tables.stories = [];
  tables.campaign_signatures = [sig('g1', 'ann@x.org')];
  tables.social_posts = [];
  tables.campaign_notes = [];
  tables.legislator_positions = [];
  tables.campaign_stakeholders = [];
});

describe('the embed of a sign-on letter', () => {
  const embed = async (slug: string) => {
    const { default: Embed } = await import('@/app/embed/[slug]/page');
    return renderToStaticMarkup((await Embed({ params: Promise.resolve({ slug }) })) as never);
  };

  it('shows the letter in full above the signing form', async () => {
    const html = await embed('child-care-sign');
    expect(text(html)).toContain('Read the letter');
    expect(text(html)).toContain('We ask you to fund child care this session.');
    expect(html).toContain('SIGN FLOW');
    expect(html).not.toContain('LETTER FLOW');
    expect(html.indexOf('We ask you')).toBeLessThan(html.indexOf('SIGN FLOW'));
  });

  it('keeps the line breaks of the letter', async () => {
    expect(await embed('child-care-sign')).toContain('whitespace-pre-wrap');
  });

  it('speaks the language of the campaign', async () => {
    expect(text(await embed('stand-alone-sign'))).toContain('Lea la carta');
  });

  it('says nothing about a letter when the campaign has none', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.id === 'sg' ? { ...c, letter_body: null } : c));
    const html = await embed('child-care-sign');
    expect(text(html)).not.toContain('Read the letter');
    expect(html).toContain('SIGN FLOW');
  });
});

describe('the hub of a sign-on action', () => {
  const hub = async (slug: string) => {
    const { default: Page } = await import('@/app/campaign/[slug]/analytics/page');
    return text(await Page({ params: Promise.resolve({ slug }) }));
  };

  it('lists its signers by the chambers of its campaign', async () => {
    expect(await hub('child-care-sign')).toContain('ROLLS state_upper+state_lower');
    expect(await hub('stand-alone-sign')).toContain('ROLLS federal');
  });

  it('leads with signatures, in the singular for one', async () => {
    const plain = await hub('child-care-sign');
    expect(plain).toContain('1 person took part');
    expect(plain).toContain('1 signature');
    expect(plain).not.toContain('letter sent');
    expect(plain).not.toContain('letters sent');
  });

  it('uses the plural for two, and shows zero rather than nothing', async () => {
    (tables.campaign_signatures as Row[]).push(sig('g2', 'bob@x.org'));
    expect(await hub('child-care-sign')).toContain('2 signatures');
    tables.campaign_signatures = [];
    expect(await hub('child-care-sign')).toContain('0 signatures');
  });

  it('can be edited on its own and has no who-took-part tab while nothing was sent', async () => {
    const plain = await hub('child-care-sign');
    expect(plain).toContain('TOOLBAR edit=true');
    expect(plain).not.toContain('[Who took part]');
  });

  it('its campaign is organised as actions, who took part, and partners, with no sample letter', async () => {
    const plain = await hub('fund-child-care');
    expect(plain).toContain('[Actions][Who took part][Partners]');
    expect(plain).not.toContain('A sample letter');
  });

  it('its campaign shows the signatures of its actions in the header', async () => {
    const plain = await hub('fund-child-care');
    expect(plain).toContain('1 person took part');
    expect(plain).toContain('1 signature');
  });
});

describe('the Actions panel with a sign-on action', () => {
  const topic = { id: 'tp', slug: 'fund-child-care', headline: 'Fund child care', parent_campaign_id: null, campaign_type: 'topic', is_official: false, direction: 'support', target_level: 'state', bill_level: 'state', bill_state: 'NV' };

  it('offers three actions to add, and the third is Sign-on letter', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const html = renderToStaticMarkup((await CampaignStages({ campaign: topic })) as never);
    expect(html).toContain('type=signon');
    expect(html).toContain('target=state');
    expect(html).toContain('state=NV');
    const plain = text(await CampaignStages({ campaign: topic }));
    expect(plain.indexOf('Write to your officials')).toBeLessThan(plain.indexOf('Share your story'));
    expect(plain.indexOf('Share your story')).toBeLessThan(plain.lastIndexOf('Sign-on letter'));
  });

  it('shows the action row with its own signatures, singular then plural', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    expect(text(await CampaignStages({ campaign: topic }))).toContain('1 person took part · 1 signature');
    (tables.campaign_signatures as Row[]).push(sig('g2', 'bob@x.org'));
    expect(text(await CampaignStages({ campaign: topic }))).toContain('2 people took part · 2 signatures');
  });
});

describe('the dashboard card', () => {
  it('reads one signature and two signatures correctly', async () => {
    const { CampaignCard } = await import('@/components/dashboard/CampaignCard');
    const base = { id: 'sg', slug: 'child-care-sign', headline: 'Sign the letter', campaign_type: 'signon', status: 'active' };
    const one = text(CampaignCard({ campaign: base, stages: [], counts: { participants: 1, messages: 0, stories: 0, signatures: 1 } } as never));
    const two = text(CampaignCard({ campaign: base, stages: [], counts: { participants: 2, messages: 0, stories: 0, signatures: 2 } } as never));
    expect(one).toContain('1 signature');
    expect(one).not.toContain('1 signatures');
    expect(one).not.toContain('letters');
    expect(two).toContain('2 signatures');
  });
});

describe('the public page of a sign-on letter', () => {
  const render = async (slug: string) => {
    const { default: Page } = await import('@/app/campaign/[slug]/page');
    return text(await Page({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }));
  };

  it('shows the letter and the number who signed', async () => {
    const plain = await render('child-care-sign');
    expect(plain).toContain('We ask you to fund child care this session.');
    expect(plain).toContain('1 person has signed.');
  });

  it('counts the signatures of a topic as people who took part', async () => {
    const rows = Array.from({ length: 11 }, (_, i) => sig(`x${i}`, `p${i}@x.org`));
    tables.campaign_signatures = rows;
    // A second open action: with only one, the campaign's page opens that action instead of listing it.
    tables.campaigns = [...(tables.campaigns as Row[]), camp('st', 'child-care-stories', 'storytelling', 'tp', { headline: 'Share your story' })];
    const plain = await render('fund-child-care');
    expect(plain).toContain('11 people');
  });

  it('a campaign with one open action opens that action', async () => {
    await expect(render('fund-child-care')).rejects.toThrow(/REDIRECT/);
  });

  it('counts signatures, not letters, on the bar of a sign-on page', async () => {
    tables.campaign_signatures = Array.from({ length: 11 }, (_, i) => sig(`x${i}`, `p${i}@x.org`));
    const plain = await render('child-care-sign');
    expect(plain).toContain('11 signatures');
    expect(plain).toContain('11 people have signed so far');
    expect(plain).not.toContain('letters to officials');
  });
});
