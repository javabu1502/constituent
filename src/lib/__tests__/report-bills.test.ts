import { describe, it, expect, vi, beforeEach } from 'vitest';
import { query, tables, type Row } from './fake-db';

/** A campaign about two bills: the report names each once, with how it ended. */

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));
vi.mock('@/lib/legislators', () => ({ findSenators: () => [] }));

import { buildCampaignReport } from '../report';

const NOW = Date.parse('2026-12-03T20:00:00Z');
const camp = (id: string, slug: string, type: string, parent: string | null, extra: Row = {}): Row => ({
  id, slug, headline: `Headline ${slug}`, parent_campaign_id: parent, creator_id: 'org', org_user_id: 'org', campaign_type: type,
  is_official: false, direction: 'support', support_count: 0, oppose_count: 0, outcome: null, outcome_note: null, org_name: 'Org',
  bill_level: null, bill_state: null, bill_ref: null, bill_title: null, created_at: '2026-08-01T00:00:00Z', ...extra,
});
const STATE = { bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 1', bill_title: 'Budget act' };
const FED = { bill_level: 'federal', bill_state: null, bill_ref: 'H.R. 2184', bill_title: 'Modernizing School Meals Act' };
const PARENT = () => (tables.campaigns as Row[])[0] as Parameters<typeof buildCampaignReport>[0];

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  for (const t of ['messages', 'campaign_actions', 'stories', 'campaign_signatures', 'social_posts', 'campaign_notes', 'legislator_positions', 'campaign_stakeholders']) tables[t] = [];
});

describe('How the bills ended', () => {
  it('lists each distinct bill once, the campaign\'s first, each with its own outcome', async () => {
    tables.campaigns = [
      camp('p', 'fund', 'topic', null, { ...STATE, outcome: 'passed', outcome_note: 'Signed.' }),
      camp('a', 'fund-a', 'advocacy', 'p', { ...STATE, stage_goal: 'committee', created_at: '2026-08-02T00:00:00Z' }),
      camp('b', 'fund-b', 'advocacy', 'p', { ...FED, stage_goal: 'custom', outcome: 'failed', created_at: '2026-08-03T00:00:00Z' }),
      camp('c', 'fund-c', 'signon', 'p', { ...FED, created_at: '2026-08-04T00:00:00Z' }),
    ];
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.bills).toEqual([
      { ref: 'AB 1', title: 'Budget act', result: 'passed', note: 'Signed.', goalMet: true },
      { ref: 'H.R. 2184', title: 'Modernizing School Meals Act', result: 'failed', note: null, goalMet: false },
    ]);
  });

  it('puts the bill on each action row when there is more than one bill', async () => {
    tables.campaigns = [
      camp('p', 'fund', 'topic', null, STATE),
      camp('a', 'fund-a', 'advocacy', 'p', { ...STATE, stage_goal: 'committee' }),
      camp('b', 'fund-b', 'advocacy', 'p', { ...FED, stage_goal: 'custom', created_at: '2026-08-03T00:00:00Z' }),
      camp('s', 'fund-s', 'storytelling', 'p', { created_at: '2026-08-04T00:00:00Z' }),
    ];
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.actions!.map((a) => [a.slug, a.bill])).toEqual([['fund-a', 'AB 1'], ['fund-b', 'H.R. 2184'], ['fund-s', null]]);
  });

  it('a campaign with one bill is reported as before: one bill, no bill on the rows', async () => {
    tables.campaigns = [
      camp('p', 'one', 'advocacy', null, { ...STATE, outcome: 'passed' }),
      camp('a', 'one-a', 'advocacy', 'p', { ...STATE, stage_goal: 'committee' }),
    ];
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.bills).toHaveLength(1);
    expect(r.outcome).toMatchObject({ result: 'passed', goalMet: true });
    expect(r.actions!.every((a) => a.bill === undefined)).toBe(true);
  });

  it('judges an oppose position against how the bill ended', async () => {
    tables.campaigns = [
      camp('p', 'fund', 'topic', null, { ...STATE, direction: 'oppose', outcome: 'failed' }),
      camp('b', 'fund-b', 'advocacy', 'p', { ...FED, direction: 'oppose', stage_goal: 'custom', outcome: 'passed' }),
    ];
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.bills.map((b) => [b.ref, b.goalMet])).toEqual([['AB 1', true], ['H.R. 2184', false]]);
  });
});

describe('each bill is judged against its own position', () => {
  it('a campaign that supports one bill and an action that opposes another', async () => {
    tables.campaigns = [
      camp('p', 'fund', 'topic', null, { ...STATE, direction: 'support', outcome: 'passed' }),
      camp('b', 'fund-b', 'advocacy', 'p', { ...FED, direction: 'oppose', stage_goal: 'custom', outcome: 'passed' }),
      camp('c', 'fund-c', 'advocacy', 'p', { ...FED, bill_ref: 'S. 9', direction: null, stage_goal: 'custom', outcome: 'passed' }),
    ];
    const r = await buildCampaignReport(PARENT(), NOW);
    expect(r.bills.map((b) => [b.ref, b.goalMet])).toEqual([['AB 1', true], ['H.R. 2184', false], ['S. 9', null]]);
  });
});
