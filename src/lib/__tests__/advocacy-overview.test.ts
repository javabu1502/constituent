import { describe, it, expect } from 'vitest';
import { buildAdvocacyOverview } from '../advocacy-overview';
import { chamberOf, partyLetter } from '@/components/dashboard/AdvocacyOfficials';
import type { CountedRow } from '../campaign-counts';

const campaigns = [
  { id: 'parent', slug: 'ab-1', headline: 'Pass AB 1', bill_ref: 'AB 1', bill_state: 'WI', parent_campaign_id: null, status: 'active', outcome: null },
  { id: 'child', slug: 'ab-1-committee', headline: 'Committee', parent_campaign_id: 'parent', status: 'active', outcome: null },
  { id: 'old', slug: 'sb-9', headline: 'Stop SB 9', bill_ref: 'SB 9', parent_campaign_id: null, status: 'active', outcome: 'failed' },
];
const letter = (over: Partial<CountedRow>): CountedRow => ({
  campaign_id: 'parent', bucket: 'delivered' as CountedRow['bucket'], legislator_id: 'L1', legislator_name: 'Ana Ruiz',
  legislator_party: 'D', legislator_chamber: 'lower', legislator_level: 'state', advocate_email: 'a@example.com',
  created_at: '2026-11-01T10:00:00Z', ...over,
});

describe('the Advocacy page numbers', () => {
  const overview = buildAdvocacyOverview({
    campaigns,
    letters: [
      letter({}),
      letter({ campaign_id: 'child', created_at: '2026-11-05T10:00:00Z' }),
      letter({ advocate_email: 'b@example.com' }),
      letter({ legislator_id: 'L2', legislator_name: 'Bo Chen', advocate_email: 'c@example.com' }),
    ],
    positions: [
      { campaign_id: 'parent', legislator_id: 'L1', legislator_name: 'Ana Ruiz', position: 'leaning_yes', updated_at: '2026-11-02T00:00:00Z' },
      { campaign_id: 'old', legislator_id: 'L1', legislator_name: 'Ana Ruiz', position: 'no', updated_at: '2026-06-01T00:00:00Z' },
      { campaign_id: 'child', legislator_id: 'L3', legislator_name: 'Cy Diaz', position: 'yes', updated_at: '2026-11-03T00:00:00Z' },
      { campaign_id: 'parent', legislator_id: 'L9', legislator_name: 'Bad Row', position: 'for', updated_at: '2026-11-03T00:00:00Z' },
    ],
    notes: [
      { campaign_id: 'parent', legislator_id: 'L1', legislator_name: 'Ana Ruiz', hours: 1.5, created_at: '2026-11-20T00:00:00Z' },
      { campaign_id: 'parent', legislator_id: null, hours: 2, created_at: '2026-11-21T00:00:00Z' },
    ],
  });
  const ana = overview.officials.find((o) => o.id === 'L1')!;

  it('counts letters and different people per official', () => {
    expect(ana.letters).toBe(3);
    expect(ana.people).toBe(2);
    expect(overview.officials[0].id).toBe('L1');
  });

  it('shows the most recent position, and how many campaigns have one', () => {
    expect(ana.position).toBe('leaning_yes');
    expect(ana.positionCampaigns).toBe(2);
  });

  it('last contact is the latest letter, position or meeting', () => {
    expect(ana.lastContact).toBe('2026-11-20T00:00:00Z');
    expect(ana.meetings).toBe(1);
    expect(ana.hours).toBe(1.5);
  });

  it('lists an official the team counted even with no letters', () => {
    const cy = overview.officials.find((o) => o.id === 'L3')!;
    expect(cy.letters).toBe(0);
    expect(cy.position).toBe('yes');
  });

  it('ignores a position outside the scale', () => {
    expect(overview.officials.some((o) => o.id === 'L9')).toBe(false);
  });

  it('rolls an action\'s count into its campaign, open campaigns first', () => {
    expect(overview.voteCounts.map((c) => c.id)).toEqual(['parent', 'old']);
    expect(overview.voteCounts[0].tally).toMatchObject({ leaning_yes: 1, yes: 1 });
    // The bill is not repeated when the headline already names it.
    expect(overview.voteCounts[0].title).toBe('Pass AB 1');
    expect(overview.voteCounts[1].closed).toBe(true);
  });

  it('totals count meetings with officials, not partner conversations', () => {
    expect(overview.totals).toEqual({ officials: 3, letters: 4, meetings: 1, hours: 1.5 });
  });

  it('breaks an official down by campaign, an action counted under its campaign', () => {
    expect(ana.campaigns).toEqual([
      { id: 'parent', slug: 'ab-1', title: 'Pass AB 1', letters: 3, position: 'leaning_yes', meetings: 1 },
      { id: 'old', slug: 'sb-9', title: 'Stop SB 9', letters: 0, position: 'no', meetings: 0 },
    ]);
  });

  it('takes the state from the supporters who wrote, or from the campaign', () => {
    const o = buildAdvocacyOverview({
      campaigns,
      letters: [letter({ advocate_state: 'wi' }), letter({ advocate_state: 'WI', advocate_email: 'z@example.com' })],
      positions: [{ campaign_id: 'parent', legislator_id: 'L3', legislator_name: 'Cy Diaz', position: 'yes' }],
      notes: [],
    });
    expect(o.officials.find((x) => x.id === 'L1')!.state).toBe('WI');
    expect(o.officials.find((x) => x.id === 'L3')!.state).toBe('WI');
  });

  it('adds the rest of the roster as officials with nothing recorded, after the active ones', () => {
    const o = buildAdvocacyOverview({
      campaigns,
      letters: [letter({})],
      positions: [],
      notes: [],
      roster: [
        { id: 'L1', name: 'Ana Ruiz', party: 'Democratic', chamber: 'lower', level: 'state', state: 'WI' },
        { id: 'R1', name: 'New Member', party: 'Republican', chamber: 'upper', level: 'state', state: 'WI' },
      ],
    });
    expect(o.officials.map((x) => [x.id, x.active])).toEqual([['L1', true], ['R1', false]]);
    expect(o.officials[1]).toMatchObject({ letters: 0, position: null, state: 'WI', campaigns: [] });
    // The count at the top is officials with activity, not the whole roster.
    expect(o.totals.officials).toBe(1);
  });
});

describe('the Advocacy filters', () => {
  it('tells the four chambers apart from either spelling', () => {
    expect(chamberOf({ id: 'ocd-person/1', chamber: 'upper', level: 'state' })).toBe('state-senate');
    expect(chamberOf({ id: 'ocd-person/1', chamber: 'lower', level: null })).toBe('state-house');
    expect(chamberOf({ id: 'B001230', chamber: 'senate', level: 'federal' })).toBe('us-senate');
    expect(chamberOf({ id: 'A000369', chamber: 'house', level: 'federal' })).toBe('us-house');
    expect(chamberOf({ id: 'ocd-person/2', chamber: 'senate', level: 'state' })).toBe('state-senate');
    expect(chamberOf({ id: 'x', chamber: null, level: null })).toBeNull();
  });

  it('reads the party from a letter or a full name', () => {
    expect(partyLetter('Democratic')).toBe('D');
    expect(partyLetter('R')).toBe('R');
    expect(partyLetter('Independent')).toBe('I');
    expect(partyLetter(null)).toBeNull();
  });
});
