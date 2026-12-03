import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'org' } } }) } }),
}));
vi.mock('@/lib/org-context', () => ({ canActForCampaign: vi.fn(async () => true) }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));

import { buildCampaignReport } from '../report';
import { GET as lettersCsv } from '@/app/api/campaigns/[slug]/messages/export/route';
import { GET as peopleCsv } from '@/app/api/campaigns/[slug]/participants/route';
import { GET as storiesCsv } from '@/app/api/campaigns/[slug]/stories/export/route';
import { getCountsIndex } from '../campaign-counts';
import { filterByPeriod, type ReportPeriod } from '../report-period';

const NOW = Date.parse('2026-12-03T20:00:00Z');
let n = 0;
function msg(created_at: string, status = 'cwc_delivered', extra: Row = {}): Row {
  n += 1;
  return {
    id: `m${n}`, campaign_id: 'c1', advocate_name: `Person ${n}`, advocate_email: `p${n}@real.org`, advocate_city: 'Reno', advocate_state: 'NV',
    delivery_status: status, delivery_method: 'email', legislator_id: 'L1', legislator_name: 'Sen. One', legislator_party: 'Democratic',
    legislator_level: 'federal', legislator_chamber: 'senate', message_intent: null, created_at, ...extra,
  };
}
const CAMPAIGN: Parameters<typeof buildCampaignReport>[0] = { id: 'c1', slug: 'hb-1', headline: 'HB 1', org_name: 'Org', is_official: false, direction: 'support', campaign_type: 'advocacy', support_count: 7, oppose_count: 3, created_at: '2026-08-01T00:00:00Z', outcome: null, outcome_note: null };
const SEPT: ReportPeriod = { from: '2026-09-01', to: '2026-09-30' };

beforeEach(() => {
  n = 0;
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [CAMPAIGN];
  tables.messages = [
    msg('2026-08-31T20:00:00Z'), // 31 Aug Pacific: out
    msg('2026-09-01T07:00:00Z'), // first moment of 1 Sep: in
    msg('2026-09-10T12:00:00Z', 'email_opened'),
    msg('2026-09-10T13:00:00Z', 'called'),
    msg('2026-09-11T13:00:00Z', 'cwc_failed'),
    msg('2026-09-12T13:00:00Z', 'drafted'),
    msg('2026-10-01T06:59:59Z'), // last moment of 30 Sep: in
    msg('2026-10-01T07:00:00Z'), // 1 Oct: out
    msg('2026-11-15T12:00:00Z'),
  ];
  tables.campaign_actions = [
    { id: 'a1', campaign_id: 'c1', participant_email: 'only-action@real.org', participant_name: 'Ana Action', participant_city: 'Reno', participant_state: 'NV', messages_sent: 2, created_at: '2026-09-20T12:00:00Z' },
    { id: 'a2', campaign_id: 'c1', participant_email: 'late@real.org', participant_name: 'Lee Late', participant_city: 'Reno', participant_state: 'NV', messages_sent: 1, created_at: '2026-11-20T12:00:00Z' },
  ];
  tables.stories = [];
  tables.social_posts = [];
  tables.campaign_notes = [];
  tables.legislator_positions = [];
  tables.campaign_stakeholders = [];
});

const request = (qs: string) => new NextRequest(`http://localhost/api/x${qs}`);
const params = { params: Promise.resolve({ slug: 'hb-1' }) };

describe('a report for a period', () => {
  it('counts exactly the rows created in the period', async () => {
    const all = await buildCampaignReport(CAMPAIGN, NOW);
    const sep = await buildCampaignReport(CAMPAIGN, NOW, SEPT);
    // In September: 2 delivered (1 Sep 07:00Z, 30 Sep 06:59Z), 1 own email = 3 letters.
    expect(sep.reach.messages).toBe(3);
    expect(sep.reach.delivered).toBe(2);
    expect(sep.reach.selfSent).toBe(1);
    expect(sep.reach.calls).toBe(1);
    expect(sep.reach.notDelivered).toBe(1);
    // Four people with a counted letter or call, plus the one with only a participation.
    expect(sep.reach.constituents).toBe(5);
    expect(all.reach.messages).toBe(6);
    expect(all.reach.constituents).toBe(9);
    expect(sep.period).toEqual(SEPT);
  });

  it('gives the same figures as counting the filtered rows directly', async () => {
    const index = await getCountsIndex(
      { from: (t: string) => query(t) } as never,
      [{ id: 'c1', slug: 'hb-1' }],
      SEPT,
    );
    const direct = index!.portfolio;
    const report = await buildCampaignReport(CAMPAIGN, NOW, SEPT);
    expect(report.reach.messages).toBe(direct.messages);
    expect(report.reach.constituents).toBe(direct.participants);
    expect(report.delivery.reduce((s, d) => s + d.count, 0)).toBe(report.reach.messages);
    expect(report.topOfficials[0].messages).toBe(report.reach.messages);
  });

  it('ends the growth chart at the people in the period', async () => {
    const sep = await buildCampaignReport(CAMPAIGN, NOW, SEPT);
    expect(sep.growth[sep.growth.length - 1].cumulative).toBe(sep.reach.constituents);
    expect(sep.growthStart).toBe('2026-09-01');
    const all = await buildCampaignReport(CAMPAIGN, NOW);
    expect(all.growthStart).toBe('2026-08-01');
    expect(all.growth[all.growth.length - 1].cumulative).toBe(all.reach.constituents);
  });

  it('keeps the figures that cannot be limited as they are', async () => {
    const sep = await buildCampaignReport(CAMPAIGN, NOW, SEPT);
    expect(sep.stance).toEqual({ support: 7, oppose: 3 });
  });

  it('is all time when no period is given', async () => {
    const r = await buildCampaignReport(CAMPAIGN, NOW);
    expect(r.period).toEqual({ from: null, to: null });
  });
});

describe('exports filter the same way', () => {
  const lines = (csv: string) => csv.trim().split('\n').slice(1);

  it('letters: the rows in the file are the counted rows of the period', async () => {
    const res = await lettersCsv(request('?from=2026-09-01&to=2026-09-30'), params);
    const body = await res.text();
    // 2 delivered + own email + call + failed. The draft is never in the file.
    expect(lines(body)).toHaveLength(5);
    const report = await buildCampaignReport(CAMPAIGN, NOW, SEPT);
    expect(lines(body).length).toBe(report.reach.messages + report.reach.calls + report.reach.notDelivered);
    expect(res.headers.get('Content-Disposition')).toContain('hb-1-letters-2026-09-01_to_2026-09-30.csv');
  });

  it('letters: invalid dates export everything', async () => {
    const res = await lettersCsv(request('?from=nope&to=2026-09-30'), params);
    expect(lines(await res.text())).toHaveLength(8);
    expect(res.headers.get('Content-Disposition')).toContain('hb-1-letters-all-dates.csv');
  });

  it('people: only visits in the period', async () => {
    const res = await peopleCsv(request('?format=csv&from=2026-09-01&to=2026-09-30'), params);
    const body = await res.text();
    expect(body).toContain('only-action@real.org');
    expect(body).not.toContain('late@real.org');
    expect(res.headers.get('Content-Disposition')).toContain('hb-1-people-2026-09-01_to_2026-09-30.csv');
  });

  it('stories: only stories created in the period', async () => {
    tables.campaigns = [{ ...CAMPAIGN, campaign_type: 'storytelling' }];
    tables.stories = [
      { id: 's1', campaign_id: 'c1', status: 'active', created_at: '2026-08-31T20:00:00Z', attribution_level: 'named', storyteller_name: 'A', title: 'before', body: 'x', consent_usage_snapshot: { granted_uses: ['included_in_reports'] }, state: 'NV' },
      { id: 's2', campaign_id: 'c1', status: 'active', created_at: '2026-09-05T20:00:00Z', attribution_level: 'named', storyteller_name: 'B', title: 'during', body: 'x', consent_usage_snapshot: { granted_uses: ['included_in_reports'] }, state: 'NV' },
    ];
    const res = await storiesCsv(request('?from=2026-09-01&to=2026-09-30'), params);
    const body = await res.text();
    expect(body).toContain('during');
    expect(body).not.toContain('before');
    expect(res.headers.get('Content-Disposition')).toContain('hb-1-stories-2026-09-01_to_2026-09-30.csv');
  });

  it('use one rule: filterByPeriod on the same rows gives the same set the report counts', () => {
    const rows = tables.messages as Array<{ created_at: string }>;
    expect(filterByPeriod(rows, SEPT)).toHaveLength(6);
  });
});
