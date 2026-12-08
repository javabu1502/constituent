import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * The same campaign, the same numbers, on every organization screen.
 *
 * One fixture goes into a fake database that pages like PostgREST. Each screen
 * that shows a count is then run for real against it: the dashboard's index,
 * the hub's counts, the steps list, the campaign report, and the all-campaign
 * report. If any of them reads a different set of rows or applies a different
 * definition, one of these numbers moves.
 */

import { query, tables, type Row } from './fake-db';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {} }), usePathname: () => '/dashboard/report' }));
vi.mock('@/lib/insights', () => ({ getCachedInsights: vi.fn(async () => null) }));

const NOW = new Date('2026-12-03T12:00:00Z').getTime();
let n = 0;
function msg(campaign_id: string, status: string, extra: Row = {}): Row {
  n += 1;
  return {
    id: `m${n}`,
    campaign_id,
    advocate_name: `Person ${n}`,
    advocate_email: null,
    advocate_city: 'Reno',
    advocate_state: 'NV',
    delivery_status: status,
    delivery_method: 'email',
    legislator_id: 'L1',
    legislator_name: 'Sen. One',
    legislator_party: 'Democratic',
    legislator_level: 'federal',
    legislator_chamber: 'senate',
    message_intent: null,
    created_at: '2026-11-20T00:00:00Z',
    ...extra,
  };
}

beforeEach(() => {
  n = 0;
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null, creator_id: 'org', org_user_id: 'org', campaign_type: 'advocacy', bill_ref: 'HB 1', direction: 'support', outcome: null, org_name: 'Org', created_at: '2026-10-01T00:00:00Z', action_count: 999, story_count: 0 },
    { id: 's1', slug: 'hb-1-committee', headline: 'Committee', stage_goal: 'committee', parent_campaign_id: 'p', creator_id: 'org', org_user_id: 'org', campaign_type: 'advocacy', created_at: '2026-10-05T00:00:00Z', action_count: 999 },
    { id: 's2', slug: 'hb-1-floor', headline: 'Floor', stage_goal: 'floor', parent_campaign_id: 'p', creator_id: 'org', org_user_id: 'org', campaign_type: 'advocacy', created_at: '2026-10-10T00:00:00Z', action_count: 999 },
  ];
  // Recorded participations. Ann is also in messages (once, in a different
  // case), Zed took part and left no message row, and the last two are our own.
  tables.campaign_actions = [
    { id: 'a1', campaign_id: 'p', participant_email: 'ANN@x.org ', participant_name: 'Ann', created_at: '2026-11-01T00:00:00Z' },
    { id: 'a2', campaign_id: 's1', participant_email: 'zed@x.org', participant_name: 'Zed', participant_state: 'NV', created_at: '2026-11-02T00:00:00Z' },
    { id: 'a3', campaign_id: 'p', participant_email: 'jvbusker@gmail.com', participant_name: 'Me', created_at: '2026-11-02T00:00:00Z' },
    { id: 'a4', campaign_id: 'p', participant_email: 'q@x.org', participant_name: 'Test Verification', created_at: '2026-11-02T00:00:00Z' },
  ];
  tables.stories = [];
  tables.social_posts = [];
  tables.campaign_notes = [];
  tables.legislator_positions = [];
  tables.campaign_stakeholders = [];

  const rows: Row[] = [
    // Parent: 3 letters (one in flight), 1 call.
    msg('p', 'cwc_delivered', { advocate_email: 'ann@x.org' }),
    msg('p', 'cwc_submitted', { advocate_email: 'bob@x.org' }),
    msg('p', 'email_opened', { advocate_email: 'cy@x.org', legislator_id: 'L2', legislator_name: 'Sen. Two', legislator_party: 'Republican' }),
    msg('p', 'called', { advocate_email: 'dee@x.org', delivery_method: 'phone' }),
    // Step 1: Ann again (one person across steps), a copy, a form open.
    msg('s1', 'webform_delivered', { advocate_email: 'ann@x.org', delivery_method: 'webform' }),
    msg('s1', 'email_copied', { advocate_email: 'eve@x.org' }),
    msg('s1', 'form_opened', { advocate_email: 'fay@x.org' }),
    // Step 2: a held letter, and rows that count nowhere.
    msg('s2', 'cwc_held', { advocate_email: 'gil@x.org' }),
    msg('s2', 'drafted', { advocate_email: 'hal@x.org' }),
    msg('s2', 'initiated', { advocate_email: 'ivy@x.org' }),
    msg('s2', 'cwc_refused', { advocate_email: 'jon@x.org' }),
    // Our own sends.
    msg('s2', 'email_opened', { advocate_email: 'jvbusker@gmail.com' }),
    msg('p', 'email_opened', { advocate_name: 'Canary' }),
  ];
  tables.messages = rows;
});

// Letters: ann(p), bob, cy, ann(s1), gil = 5. Calls 1. Copy or form 2.
// People: ann, bob, cy, dee, eve, fay, gil = 7, plus zed, who has a recorded participation and no message = 8. Failed: 1.
const EXPECTED = { people: 8, letters: 5, delivered: 2, inFlight: 2, selfSent: 1, calls: 1, copiedOrFormOpened: 2, notDelivered: 1, officials: 2 };

describe('the same campaign on every organization screen', () => {
  const links = () =>
    (tables.campaigns as Array<{ id: string; slug: string; parent_campaign_id: string | null }>).map((c) => ({ id: c.id, slug: c.slug, parent_campaign_id: c.parent_campaign_id }));

  it('dashboard card and tile (the loader the dashboard page calls)', async () => {
    const { loadDashboardCounts } = await import('../campaign-counts');
    const { createAdminClient } = await import('@/lib/supabase');
    const loaded = await loadDashboardCounts(createAdminClient() as never, links());
    expect(loaded).not.toBeNull();
    expect(loaded!.byInitiative['p']).toEqual({ participants: EXPECTED.people, messages: EXPECTED.letters, stories: 0, signatures: 0 });
    expect(loaded!.portfolio).toEqual({ participants: EXPECTED.people, messages: EXPECTED.letters, stories: 0, signatures: 0 });
    // Cards are for top-level campaigns only.
    expect(Object.keys(loaded!.byInitiative)).toEqual(['p']);
  });

  it('a failed read gives no card count, never a stored counter', async () => {
    const { loadDashboardCounts, loadActionCounts } = await import('../campaign-counts');
    const broken = { from: () => ({ select: () => ({ in: () => ({ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: 'x' } }) }) }) }) }) } as never;
    expect(await loadDashboardCounts(broken, links())).toBeNull();
    expect(await loadActionCounts(broken, links())).toBeNull();
  });

  it('campaign hub (the loader the hub page calls) and the assistant counts', async () => {
    const { loadInitiative, getInitiativeCounts } = await import('../campaign-counts');
    const { createAdminClient } = await import('@/lib/supabase');
    const hub = await loadInitiative(createAdminClient() as never, { id: 'p', slug: 'hb-1' }, [{ id: 's1', slug: 'hb-1-committee' }, { id: 's2', slug: 'hb-1-floor' }]);
    expect(hub.summary.participants).toBe(EXPECTED.people);
    expect(hub.summary.messages).toBe(EXPECTED.letters);
    expect(hub.summary.delivered).toBe(EXPECTED.delivered);
    expect(hub.summary.inFlight).toBe(EXPECTED.inFlight);
    expect(hub.summary.selfSent).toBe(EXPECTED.selfSent);
    expect(hub.summary.calls).toBe(EXPECTED.calls);
    expect(hub.summary.copiedOrFormOpened).toBe(EXPECTED.copiedOrFormOpened);
    expect(hub.summary.notDelivered).toBe(EXPECTED.notDelivered);
    expect(hub.summary.officials).toBe(EXPECTED.officials);
    const c = await getInitiativeCounts(createAdminClient() as never, 'p');
    expect(c.participants).toBe(hub.summary.participants);
    expect(c.messages).toBe(hub.summary.messages);
  });

  it('getInitiativeCounts throws instead of reporting zero when the read fails', async () => {
    const { getInitiativeCounts } = await import('../campaign-counts');
    const broken = { from: () => { throw new Error('down'); } } as never;
    await expect(getInitiativeCounts(broken, 'p')).rejects.toThrow();
  });

  it('steps list (the loader the steps page calls)', async () => {
    const { loadActionCounts } = await import('../campaign-counts');
    const { createAdminClient } = await import('@/lib/supabase');
    const steps = await loadActionCounts(createAdminClient() as never, links());
    expect(steps).toEqual({
      s1: { participants: 4, messages: 1, stories: 0, signatures: 0 },
      s2: { participants: 1, messages: 1, stories: 0, signatures: 0 },
    });
  });

  it('campaign report, and its delivery parts add up to its headline', async () => {
    const { buildCampaignReport } = await import('../report');
    const campaign = (tables.campaigns as Row[])[0] as never;
    const report = await buildCampaignReport(campaign, NOW);
    expect(report.reach.constituents).toBe(EXPECTED.people);
    expect(report.reach.messages).toBe(EXPECTED.letters);
    expect(report.reach.delivered + report.reach.inFlight + report.reach.selfSent).toBe(report.reach.messages);
    expect(report.reach.calls).toBe(EXPECTED.calls);
    expect(report.reach.copiedOrFormOpened).toBe(EXPECTED.copiedOrFormOpened);
    expect(report.reach.notDelivered).toBe(EXPECTED.notDelivered);
    expect(report.reach.officialsContacted).toBe(EXPECTED.officials);
    // Breakdowns are of the same rows as the headline.
    const p = report.parties!;
    expect(p.democratic + p.republican + p.other).toBe(report.reach.messages);
    expect(report.delivery.reduce((t, d) => t + d.count, 0)).toBe(report.reach.messages);
    expect(report.topOfficials.reduce((t, o) => t + o.messages, 0)).toBe(report.reach.messages);
    // Growth counts people, not visits.
    expect(report.growth[report.growth.length - 1].cumulative).toBe(EXPECTED.people);
    expect(report.topStates).toEqual([{ state: 'NV', count: EXPECTED.people }]);
  });

  it('steps list and the report step table show the same pair for each step', async () => {
    const { buildCampaignReport } = await import('../report');
    const { CampaignStages } = await import('@/components/campaign/CampaignStages');
    const report = await buildCampaignReport((tables.campaigns as Row[])[0] as never, NOW);
    const byGoal = Object.fromEntries((report.actions ?? []).map((s) => [s.slug, s]));
    // Step 1: ann (letter), eve (copy), fay (form), zed (participation only) -> 4 people, 1 letter. Step 2: gil -> 1 person, 1 letter.
    expect(byGoal['hb-1-committee']).toMatchObject({ people: 4, letters: 1 });
    expect(byGoal['hb-1-floor']).toMatchObject({ people: 1, letters: 1 });

    const el = await CampaignStages({ campaign: { id: 'p', slug: 'hb-1', headline: 'HB 1', parent_campaign_id: null } });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(html).toContain('4 people took part');
    expect(html).toContain('1 letter sent');
    expect(html).toContain('1 person took part');
    // The stored counter appears nowhere.
    expect(html).not.toContain('999');
  });

  it('all-campaign report', async () => {
    const { OrgReportView } = await import('@/components/dashboard/OrgReportView');
    const el = await OrgReportView({ orgUserId: 'org', fallbackOrgName: 'Org' });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
    expect(html).toContain(`People who took part ${EXPECTED.people}`);
    expect(html).toContain(`Letters sent ${EXPECTED.letters}`);
    expect(html).toContain(`${EXPECTED.officials} officials written to.`);
    // The delivery line is under the headline and its parts add up.
    expect(html).toContain("2 delivered by My Democracy · 2 being delivered · 1 opened in the person's own email app. Calls: 1. Text copied or office form opened: 2. 1 failed and is not counted.");
    // The per-campaign row for the bill matches the hub and the report.
    // It is a table row now: people, then letters, in adjacent cells.
    expect(html).toMatch(new RegExp(`People Letters .*? ${EXPECTED.people} ${EXPECTED.letters} `));
  });

  it('the official page counts the same letters, with no cap and no drafts, calls, copies or failures', async () => {
    const { LegislatorIntelView } = await import('@/components/dashboard/LegislatorIntelView');
    // 600 more letters to the same official, past the old 500-row cap.
    for (let i = 0; i < 600; i++) (tables.messages as Row[]).push(msg('p', 'email_opened', { advocate_email: `bulk${i}@x.org` }));
    const el = await LegislatorIntelView({ orgUserId: 'org', legislatorId: 'L1', isDemo: true });
    const html = renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    // L1: ann, bob, ann (step 1), gil = 4 letters, plus the 600.
    expect(html).toContain('604 letters were addressed to this official');
    expect(html).not.toContain('may have received fewer');
  });
});
