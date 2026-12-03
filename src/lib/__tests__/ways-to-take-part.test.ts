import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * The public campaign page lists the ways to take part: under its own card
 * for a top-level campaign with open actions, as the page itself for a
 * campaign made of actions, and as one line back to the campaign on an action.
 * An official weigh-in is unchanged.
 */

import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {} }),
  usePathname: () => '/',
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: () => { throw new Error('REDIRECT'); },
}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/congress-api', () => ({ fetchBillCard: vi.fn(async () => null) }));
vi.mock('@/lib/campaign-topic', () => ({ getCampaignTopic: vi.fn(async () => null), getCampaignTopicWithParent: vi.fn(async () => null) }));
vi.mock('@/components/campaign/BillJourney', () => ({ BillJourney: () => null }));
vi.mock('@/components/campaign/CampaignParticipate', () => ({ CampaignParticipate: () => 'LETTER FLOW' }));
vi.mock('@/components/campaign/StorytellerFlow', () => ({ StorytellerFlow: () => 'STORY FLOW' }));
vi.mock('@/components/campaign/SignOnChoice', () => ({ SignOnChoice: () => 'SIGN FLOW' }));
vi.mock('@/components/campaign/CopyLinkButton', () => ({ CopyLinkButton: () => null }));
vi.mock('@/components/embed/EmbedAutoHeight', () => ({ EmbedAutoHeight: ({ children }: { children: unknown }) => children }));
vi.mock('@/components/embed/EmbedAttribution', () => ({ EmbedAttribution: () => null }));

const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: `Headline ${slug}`, description: 'A description long enough', parent_campaign_id: parent,
  creator_id: 'org', org_user_id: 'org', campaign_type: type, status: 'active', approval_status: 'approved',
  visibility: 'unlisted', language: 'en', is_official: false, target_level: 'federal',
  created_at: '2026-10-01T00:00:00Z', direction: 'support', outcome: null, org_name: 'Org', action_count: 0, story_count: 0, ...extra,
});
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const render = async (slug: string) => {
  const { default: Page } = await import('@/app/campaign/[slug]/page');
  return renderToStaticMarkup((await Page({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) })) as never);
};

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    camp('p', 'hb-1', 'advocacy', null, { headline: 'Pass HB 1' }),
    camp('s1', 'hb-1-committee', 'advocacy', 'p', { stage_goal: 'committee', headline: 'Ask the committee', created_at: '2026-10-02T00:00:00Z' }),
    camp('st', 'hb-1-stories', 'storytelling', 'p', { headline: 'Tell us your story', created_at: '2026-10-03T00:00:00Z' }),
    camp('sg', 'hb-1-sign', 'signon', 'p', { headline: 'Sign our letter', letter_body: 'Dear Chair,\nPlease act.', created_at: '2026-10-04T00:00:00Z' }),
    camp('old', 'hb-1-old', 'advocacy', 'p', { stage_goal: 'custom', headline: 'An old action', status: 'closed', created_at: '2026-10-05T00:00:00Z' }),
  ];
  tables.messages = [];
  tables.campaign_actions = [];
  tables.stories = [];
  tables.campaign_signatures = [];
  tables.social_posts = [];
});

describe('a top-level campaign with open actions', () => {
  it('lists each open action under its own card, with its kind and a link', async () => {
    const html = await render('hb-1');
    const plain = text(html);
    expect(plain).toContain('Other ways to take part');
    for (const t of ['Ask the committee', 'Tell us your story', 'Sign our letter']) expect(plain).toContain(t);
    for (const k of ['Write to your officials', 'Share your story', 'Sign the letter']) expect(plain.lastIndexOf(k)).toBeGreaterThan(plain.indexOf('Other ways to take part'));
    expect(html).toContain('href="/campaign/hb-1-committee"');
    expect(html).toContain('href="/campaign/hb-1-stories"');
    expect(html).toContain('href="/campaign/hb-1-sign"');
    expect(plain.indexOf('LETTER FLOW')).toBeLessThan(plain.indexOf('Other ways to take part'));
  });

  it('omits a closed action', async () => {
    expect(text(await render('hb-1'))).not.toContain('An old action');
  });

  it('has no list when it has no actions, or none are open', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.parent_campaign_id ? { ...c, status: 'closed' } : c));
    expect(text(await render('hb-1'))).not.toContain('Other ways to take part');
    tables.campaigns = [(tables.campaigns as Row[])[0]];
    expect(text(await render('hb-1'))).not.toContain('Other ways to take part');
  });

  it('lists the actions of a story campaign too', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.id === 'p' ? { ...c, campaign_type: 'storytelling', headline: 'Pass HB 1 stories' } : c));
    const plain = text(await render('hb-1'));
    expect(plain).toContain('STORY FLOW');
    expect(plain).toContain('Other ways to take part');
  });

  it('is in Spanish when the campaign is', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => ({ ...c, language: 'es' }));
    const plain = text(await render('hb-1'));
    expect(plain).toContain('Otras formas de participar');
    expect(plain).toContain('Comparta su historia');
    expect(plain).toContain('Firme la carta');
    expect(plain).not.toContain('Other ways to take part');
  });

  it('the embed keeps its own flow and shows no list', async () => {
    const { default: Embed } = await import('@/app/embed/[slug]/page');
    const html = renderToStaticMarkup((await Embed({ params: Promise.resolve({ slug: 'hb-1' }) })) as never);
    expect(html).toContain('LETTER FLOW');
    expect(text(html)).not.toContain('Other ways to take part');
    expect(html).not.toContain('href="/campaign/hb-1-stories"');
  });
});

describe('a campaign made of actions', () => {
  beforeEach(() => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.id === 'p' ? { ...c, campaign_type: 'topic', headline: 'Fund child care' } : c));
  });

  it('keeps its list as the main content, titled Ways to take part', async () => {
    const plain = text(await render('hb-1'));
    expect(plain).toContain('Ways to take part');
    expect(plain).not.toContain('Other ways to take part');
    expect(plain).not.toContain('LETTER FLOW');
    expect(plain).toContain('Tell us your story');
    expect(plain).not.toContain('An old action');
  });
});

describe('an action page', () => {
  it('has one line linking back to its campaign, and no list of its own', async () => {
    const html = await render('hb-1-stories');
    expect(text(html)).toContain('Part of Pass HB 1');
    expect(html).toContain('href="/campaign/hb-1"');
    expect(text(html)).not.toContain('Other ways to take part');
    expect(text(html)).not.toContain('Ways to take part');
  });

  it('says it in Spanish', async () => {
    tables.campaigns = (tables.campaigns as Row[]).map((c) => (c.id === 'st' ? { ...c, language: 'es' } : c));
    expect(text(await render('hb-1-stories'))).toContain('Parte de Pass HB 1');
  });

  it('a campaign that is not an action has no such line', async () => {
    expect(text(await render('hb-1'))).not.toContain('Part of');
  });
});

describe('an official weigh-in', () => {
  const official = () =>
    camp('off', 'official-q', 'advocacy', null, {
      is_official: true, visibility: 'public', headline: 'Should the state fund child care?', description: 'A question the legislature is deciding this session.',
      case_for: 'It helps working families.', case_against: 'It costs the state money.', issue_area: 'Health',
      bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156', bill_title: 'Child care funding', bill_url: 'https://example.org/ab156',
      updated_at: '2026-11-01T00:00:00Z',
    });

  beforeEach(() => {
    tables.campaigns = [official(), camp('c1', 'official-child', 'advocacy', 'off', { headline: 'A child of an official' })];
  });

  it('has the same metadata', async () => {
    const { generateMetadata } = await import('@/app/campaign/[slug]/page');
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'official-q' }), searchParams: Promise.resolve({}) } as never);
    expect({ title: meta.title, description: meta.description, canonical: meta.alternates?.canonical, robots: meta.robots }).toMatchInlineSnapshot(`
      {
        "canonical": "https://www.mydemocracy.app/campaign/official-q",
        "description": "A question the legislature is deciding this session.",
        "robots": undefined,
        "title": "Should the state fund child care? (AB 156) | My Democracy",
      }
    `);
  });

  it('has the same main sections and no list of ways to take part', async () => {
    const html = await render('official-q');
    const plain = text(html);
    const headings = [...html.matchAll(/<h[12][^>]*>(.*?)<\/h[12]>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/<!-- -->/g, ''));
    expect(headings).toMatchInlineSnapshot(`
      [
        "Should the state fund child care?",
        "The two sides",
        "Write to your officials",
      ]
    `);
    expect(plain).toContain('LETTER FLOW');
    expect(plain).not.toContain('Ways to take part');
    expect(plain).not.toContain('A child of an official');
    expect(plain).not.toContain('Part of');
  });
});

describe('the words', () => {
  it('has the new labels in both languages', async () => {
    const { campaignPageCopy } = await import('@/lib/copy/campaign-page');
    const en = campaignPageCopy('en');
    const es = campaignPageCopy('es');
    for (const key of ['actionsTitle', 'otherWaysTitle', 'partOf', 'kindLetter', 'kindStory', 'kindSignon'] as const) {
      expect(typeof en[key], key).toBe('string');
      expect(es[key], key).toBeTruthy();
      expect(es[key], key).not.toBe(en[key]);
    }
    expect([en.actionsTitle, en.otherWaysTitle, en.kindLetter, en.kindStory, en.kindSignon]).toEqual([
      'Ways to take part', 'Other ways to take part', 'Write to your officials', 'Share your story', 'Sign the letter',
    ]);
  });
});
