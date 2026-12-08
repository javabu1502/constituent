import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * Opening an action from the actions list shows who took part in that action
 * alone, and the list is exactly as long as the number on the action's row.
 */

import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));
const mockUser = { value: 'org' as string | null };
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mockUser.value ? { id: mockUser.value } : null } }) } }),
}));
vi.mock('@/lib/org-context', () => ({
  canActForCampaign: async (userId: string, c: { org_user_id?: string }) => userId === c.org_user_id,
}));
const redirected = { to: '' };
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { redirected.to = to; throw new Error('REDIRECT'); },
  notFound: () => { throw new Error('NOT_FOUND'); },
}));

const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: `Headline ${slug}`, parent_campaign_id: parent, creator_id: 'org', org_user_id: 'org', campaign_type: type,
  is_official: false, created_at: '2026-10-01T00:00:00Z', direction: 'support', ...extra,
});
const msg = (id: string, campaign_id: string, email: string, extra: Row = {}): Row => ({
  id, campaign_id, advocate_name: `Person ${id}`, advocate_email: email, advocate_city: 'Reno', advocate_state: 'NV',
  delivery_status: 'cwc_delivered', delivery_method: 'cwc', legislator_id: 'L1', legislator_name: 'Sen. One',
  legislator_party: 'Democratic', legislator_level: 'federal', legislator_chamber: 'senate', message_intent: null,
  created_at: '2026-11-20T00:00:00Z', ...extra,
});

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  mockUser.value = 'org';
  redirected.to = '';
  tables.campaigns = [
    camp('p', 'hb-1', 'advocacy', null, { bill_ref: 'HB 1' }),
    camp('s1', 'hb-1-committee', 'advocacy', 'p', { stage_goal: 'committee' }),
  ];
  tables.messages = [
    // Ann writes two officials on the campaign's own link.
    msg('m1', 'p', 'ann@x.org'),
    msg('m2', 'p', 'ann@x.org', { legislator_id: 'L2', legislator_name: 'Rep. Two', delivery_status: 'cwc_failed' }),
    // Bob and Cy write on the committee action. A draft counts nowhere.
    msg('m3', 's1', 'bob@x.org', { advocate_name: 'Bob Lee' }),
    msg('m4', 's1', 'cy@x.org'),
    msg('m5', 's1', 'dee@x.org', { delivery_status: 'drafted' }),
  ];
  tables.campaign_actions = [];
  tables.stories = [];
  tables.campaign_signatures = [];
});

const text = (el: unknown) => renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const page = async (slug: string) => {
  const { default: Page } = await import('@/app/campaign/[slug]/people/page');
  return text(await Page({ params: Promise.resolve({ slug }) }));
};

describe('who took part in one action', () => {
  it('every row of the actions list opens that action\'s people', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const html = renderToStaticMarkup((await CampaignStages({ campaign: { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null, campaign_type: 'advocacy', is_official: false } })) as never);
    expect(html).toContain('href="/campaign/hb-1/people"');
    expect(html).toContain('href="/campaign/hb-1-committee/people"');
  });

  it('the campaign\'s own row lists only the people on its own link, with the row\'s numbers', async () => {
    const plain = await page('hb-1');
    expect(plain).toContain('1 person took part · 1 letter sent');
    expect(plain).toContain('Person m1');
    expect(plain).toContain('To Sen. One');
    expect(plain).toContain('To Rep. Two');
    expect(plain).not.toContain('Bob Lee');
  });

  it('an action lists only its own people, and matches its row', async () => {
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const row = text(await CampaignStages({ campaign: { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null, campaign_type: 'advocacy', is_official: false } }));
    expect(row).toContain('2 people took part · 2 letters sent');
    const plain = await page('hb-1-committee');
    expect(plain).toContain('2 people took part · 2 letters sent');
    expect(plain).toContain('Bob Lee');
    expect(plain).toContain('Reno, NV');
    expect(plain).not.toContain('Person m1');
    expect(plain).not.toContain('Person m5');
  });

  it('is for the organization only', async () => {
    mockUser.value = 'someone-else';
    await expect(page('hb-1')).rejects.toThrow('REDIRECT');
    expect(redirected.to).toBe('/campaign/hb-1');
    mockUser.value = null;
    await expect(page('hb-1')).rejects.toThrow('REDIRECT');
    expect(redirected.to).toContain('/login');
  });

  it('never shows an email address', async () => {
    expect(await page('hb-1-committee')).not.toContain('@x.org');
  });
});

describe('actionPeople', () => {
  it('is as long as the people the summary counts', async () => {
    const { buildCountsIndex } = await import('../campaign-counts');
    const { actionPeople } = await import('../action-people');
    const index = buildCountsIndex([{ id: 'p', slug: 'hb-1' }, { id: 's1', slug: 'hb-1-committee', parent_campaign_id: 'p' }], tables.messages as never);
    for (const id of ['p', 's1']) {
      expect(actionPeople(index.ownRows(id)).length).toBe(index.own(id).participants);
    }
  });
});
