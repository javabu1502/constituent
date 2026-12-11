import { describe, it, expect } from 'vitest';
import { collectTrackedBills, summarizeStatus, isFresh, normalizeRef, tallyBillWhips, STATUS_TTL_MS, type TrackerCampaign } from '../bill-tracker';

const camp = (over: Partial<TrackerCampaign>): TrackerCampaign => ({
  id: 'c1', slug: 's1', headline: 'H', bill_level: 'state', bill_state: 'WI', bill_ref: 'AB 1387', ...over,
});

describe('collectTrackedBills', () => {
  it('makes one bill of a campaign and its actions about the same bill, however the number is written', () => {
    const bills = collectTrackedBills(
      [camp({ id: 'p', bill_ref: 'AB 1387' }), camp({ id: 'a', bill_ref: 'A.B. 1387', parent_campaign_id: 'p' }), camp({ id: 'b', bill_ref: 'ab1387' })],
      new Map([['p', 3], ['a', 2]]),
    );
    expect(bills).toHaveLength(1);
    expect(bills[0].campaigns.map((c) => [c.id, c.letters])).toEqual([['p', 3], ['a', 2], ['b', 0]]);
  });

  it('keeps the same number in two states apart, and a federal bill apart from a state one', () => {
    const bills = collectTrackedBills(
      [camp({ id: '1', bill_state: 'WI' }), camp({ id: '2', bill_state: 'NV' }), camp({ id: '3', bill_level: 'federal', bill_state: null, bill_ref: 'AB 1387' })],
      new Map(),
    );
    expect(bills.map((b) => b.key).sort()).toEqual(['federal:US:AB1387', 'state:NV:AB1387', 'state:WI:AB1387']);
  });

  it('leaves out campaigns with no bill, and state bills with no state', () => {
    expect(collectTrackedBills([camp({ bill_ref: null }), camp({ bill_state: null })], new Map())).toEqual([]);
  });

  it('normalizes bill numbers', () => {
    expect(normalizeRef('H.R. 22')).toBe('HR22');
  });
});

describe('summarizeStatus', () => {
  const today = '2026-12-11';
  it('says when nothing was found', () => {
    expect(summarizeStatus({ found: false, actions: [], suggestion: null }, today)).toMatchObject({ found: false, stage: 'No record found', latest: null });
    expect(summarizeStatus(null, today).found).toBe(false);
  });

  it('reads committee, and lists only this week\'s actions as recent', () => {
    const s = summarizeStatus({
      found: true,
      suggestion: null,
      actions: [
        { date: '2026-12-09', description: 'Referred to Committee on Children and Families', chamber: 'lower' },
        { date: '2026-11-20', description: 'Introduced', chamber: 'lower' },
      ],
    }, today);
    expect(s.stage).toBe('In committee');
    expect(s.recent.map((a) => a.date)).toEqual(['2026-12-09']);
  });

  it('calls a signed bill law, with nothing next', () => {
    const s = summarizeStatus({ found: true, suggestion: null, actions: [{ date: '2026-06-01', description: 'Signed by Governor', chamber: null }] }, today);
    expect(s.stage).toBe('Law');
    expect(s.next).toBeNull();
  });
});

describe('summarizeStatus for bills that ended', () => {
  const today = '2026-12-11';
  const one = (description: string) => summarizeStatus({ found: true, suggestion: null, actions: [{ date: '2025-06-03', description, chamber: null }] }, today);
  it('reads a bill the session left behind as stopped, with no advice to recruit cosponsors', () => {
    for (const d of ['(No further action taken.)', '(Pursuant to Joint Standing Rule No. 14.3.3, no further action allowed.)', 'Indefinitely postponed', 'Withdrawn by author']) {
      expect(one(d).stage, d).toBe('Stopped');
      expect(one(d).next, d).toBeNull();
    }
  });
  it('reads a veto as vetoed', () => {
    expect(one('Vetoed by Governor').stage).toBe('Vetoed');
  });
  it('does not read a referral as stopped', () => {
    expect(one('Referred to Committee on Finance').stage).toBe('In committee');
  });
});

describe('isFresh', () => {
  it('is fresh inside 12 hours and stale after', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    expect(isFresh(new Date(now - STATUS_TTL_MS + 60_000).toISOString(), now)).toBe(true);
    expect(isFresh(new Date(now - STATUS_TTL_MS - 60_000).toISOString(), now)).toBe(false);
    expect(isFresh(null, now)).toBe(false);
  });
});

describe('tallyBillWhips', () => {
  const bills = collectTrackedBills([camp({ id: 'p' }), camp({ id: 'a', parent_campaign_id: 'p' }), camp({ id: 'x', bill_ref: 'SB 9' })], new Map());
  it('counts a legislator once per bill, at their latest position across its campaigns', () => {
    const w = tallyBillWhips(bills, [
      { campaign_id: 'p', legislator_id: 'L1', position: 'uncommitted', updated_at: '2026-11-01' },
      { campaign_id: 'a', legislator_id: 'L1', position: 'yes', updated_at: '2026-12-01' },
      { campaign_id: 'a', legislator_id: 'L2', position: 'leaning_no', updated_at: '2026-12-01' },
    ]).get('state:WI:AB1387')!;
    expect(w.counted).toBe(2);
    expect(w.withYou).toBe(1);
    expect(w.tally.yes).toBe(1);
    expect(w.tally.uncommitted).toBe(0);
  });
  it('keeps bills apart and ignores unknown positions', () => {
    const w = tallyBillWhips(bills, [
      { campaign_id: 'x', legislator_id: 'L1', position: 'no' },
      { campaign_id: 'p', legislator_id: 'L3', position: 'maybe' },
    ]);
    expect(w.get('state:WI:SB9')!.tally.no).toBe(1);
    expect(w.has('state:WI:AB1387')).toBe(false);
  });
});
