import { describe, it, expect } from 'vitest';
import {
  actionBill, sameBill, billColumns, targetLevelForBill, propagateParentBill, ownBillOutcomes, billOutcomes, inheritingRows,
} from '../action-bill';
import { getCampaignTopicWithParent } from '../campaign-topic';
import { campaignGuideContext } from '../campaign-guide-turn';

const STATE = { bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 1', bill_title: 'The budget act', bill_url: 'https://x/ab1' };
const FED = { bill_level: 'federal', bill_state: null, bill_ref: 'H.R. 2184', bill_title: 'Modernizing School Meals Act', bill_url: 'https://x/hr2184' };
const NONE = { bill_level: null, bill_state: null, bill_ref: null, bill_title: null, bill_url: null };

describe('actionBill', () => {
  it('an action holding a copy of its campaign\'s bill inherits it', () => {
    expect(actionBill({ ...STATE }, STATE)).toMatchObject({ own: false, bill_ref: 'AB 1', bill_level: 'state', bill_state: 'NV' });
  });
  it('an action with a different bill owns it', () => {
    expect(actionBill(FED, STATE)).toMatchObject({ own: true, bill_ref: 'H.R. 2184', bill_level: 'federal' });
  });
  it('the same number in another state is another bill', () => {
    expect(actionBill({ ...STATE, bill_state: 'CA' }, STATE).own).toBe(true);
  });
  it('ignores case and spacing in the reference', () => {
    expect(actionBill({ ...STATE, bill_ref: ' ab  1 ' }, STATE).own).toBe(false);
  });
  it('an action with no bill is never own, whatever its campaign has', () => {
    expect(actionBill(NONE, STATE).own).toBe(false);
    expect(actionBill(NONE, NONE).own).toBe(false);
  });
  it('an action with a bill under a campaign with none owns it', () => {
    expect(actionBill(FED, NONE).own).toBe(true);
  });
  it('a top-level campaign has no parent and is not an own-bill action', () => {
    expect(actionBill(FED, null).own).toBe(false);
  });
  it('an existing child, a whole copy of its parent, inherits', () => {
    expect(actionBill({ ...FED }, { ...FED }).own).toBe(false);
  });
});

describe('small helpers', () => {
  it('sameBill treats two missing bills as the same', () => expect(sameBill(NONE, {})).toBe(true));
  it('billColumns drops a stale state from a federal bill', () => {
    expect(billColumns({ ...FED, bill_state: 'NV' }).bill_state).toBeNull();
  });
  it('a federal bill goes to Congress and a state bill to its state', () => {
    expect(targetLevelForBill(FED)).toBe('federal');
    expect(targetLevelForBill(STATE)).toBe('state');
    expect(targetLevelForBill(NONE)).toBeNull();
  });
});

/** A tiny admin client over one array of campaign rows. */
function fakeAdmin(rows: Array<Record<string, unknown>>) {
  return {
    from: () => ({
      select: () => ({ eq: (col: string, v: unknown) => Promise.resolve({ data: rows.filter((r) => r[col] === v), error: null }) }),
      update: (payload: Record<string, unknown>) => ({
        eq: (_c: string, id: unknown) => {
          const row = rows.find((r) => r.id === id);
          if (row) Object.assign(row, payload);
          return Promise.resolve({ error: null });
        },
      }),
    }),
  };
}

describe('propagateParentBill', () => {
  const kid = (id: string, bill: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    id, parent_campaign_id: 'p', campaign_type: 'advocacy', target_level: 'state', target_filter: null, ...bill, ...extra,
  });

  it('moves the actions that held the old bill, leaves own-bill actions and stories alone', async () => {
    const rows = [
      kid('inherits', STATE),
      kid('own', FED, { target_level: 'federal' }),
      kid('story', NONE, { campaign_type: 'storytelling', target_level: 'federal' }),
      kid('signon', STATE, { campaign_type: 'signon' }),
    ];
    const NEW = { bill_level: 'federal', bill_state: null, bill_ref: 'S. 77', bill_title: 'Child Care Act', bill_url: 'https://x/s77' };
    const moved = await propagateParentBill(fakeAdmin(rows), 'p', STATE, NEW);
    expect(moved).toBe(2);
    expect(rows[0]).toMatchObject({ bill_ref: 'S. 77', bill_level: 'federal', target_level: 'federal' });
    expect(rows[3]).toMatchObject({ bill_ref: 'S. 77', target_level: 'federal' });
    expect(rows[1]).toMatchObject({ bill_ref: 'H.R. 2184' });
    expect(rows[2]).toMatchObject({ bill_ref: null });
  });

  it('does nothing when the bill did not change', async () => {
    const rows = [kid('a', STATE)];
    expect(await propagateParentBill(fakeAdmin(rows), 'p', STATE, { ...STATE })).toBe(0);
  });

  it('leaves a committee action at the level its committee was made for', async () => {
    const rows = [kid('c', STATE, { target_filter: { type: 'committee', committee_id: 'X', state: 'NV' } })];
    await propagateParentBill(fakeAdmin(rows), 'p', STATE, FED);
    expect(rows[0]).toMatchObject({ bill_ref: 'H.R. 2184', target_level: 'state' });
  });

  it('a campaign that gains a bill passes it to actions that had none', async () => {
    const rows = [kid('a', NONE, { target_level: 'federal' })];
    await propagateParentBill(fakeAdmin(rows), 'p', NONE, STATE);
    expect(rows[0]).toMatchObject({ bill_ref: 'AB 1', target_level: 'state' });
  });
});

describe('outcomes of several bills', () => {
  const kids = [
    { campaign_type: 'advocacy', ...STATE, outcome: 'passed', direction: 'support' },
    { campaign_type: 'advocacy', ...FED, outcome: 'failed', direction: 'support' },
    { campaign_type: 'signon', ...FED, outcome: null, direction: 'support' },
    { campaign_type: 'storytelling', ...NONE },
  ];
  const campaign = { ...STATE, outcome: 'passed', outcome_note: 'Signed.', direction: 'support' };

  it('lists the campaign\'s bill, then each distinct bill an action holds, once', () => {
    const list = billOutcomes(campaign, kids);
    expect(list.map((b) => b.ref)).toEqual(['AB 1', 'H.R. 2184']);
    expect(list[0]).toMatchObject({ result: 'passed', note: 'Signed.' });
    expect(list[1]).toMatchObject({ result: 'failed' });
  });
  it('ownBillOutcomes leaves out the campaign\'s own bill', () => {
    expect(ownBillOutcomes(campaign, kids).map((b) => b.ref)).toEqual(['H.R. 2184']);
  });
  it('a campaign with one bill lists one', () => {
    expect(billOutcomes(campaign, [kids[0]]).map((b) => b.ref)).toEqual(['AB 1']);
  });
});

describe('inheritingRows', () => {
  it('drops the actions about another bill and keeps everything else', () => {
    const rows = [
      { id: 'p', parent_campaign_id: null, ...STATE },
      { id: 'a', parent_campaign_id: 'p', ...STATE },
      { id: 'b', parent_campaign_id: 'p', ...FED },
    ];
    expect(inheritingRows(rows).map((r) => r.id)).toEqual(['p', 'a']);
  });
});

describe('the guide and the topic phrase use the action\'s own bill', () => {
  it('names the action\'s own bill in the guide subject', () => {
    const ctx = campaignGuideContext({ ...FED, language: 'en', direction: 'support', ask: null, message_template: null, story_prompt: null, stage_goal: 'custom' } as never, 'support' as never, null, []);
    expect(JSON.stringify(ctx)).toContain('H.R. 2184');
    expect(JSON.stringify(ctx)).not.toContain('AB 1');
  });

  it('an action about its own bill does not borrow its campaign\'s topic phrase', async () => {
    const get = async (c: { id: string }) => (c.id === 'parent' ? 'state budget funding' : null);
    const parent = { id: 'parent', headline: 'Fund child care', ...STATE };
    expect(await getCampaignTopicWithParent({ id: 'kid', headline: 'Write', ...FED }, parent, get)).toBeNull();
    // An inheriting action still does.
    expect(await getCampaignTopicWithParent({ id: 'kid', headline: 'Write', ...STATE }, parent, get)).toBe('state budget funding');
  });
});

import { actionPosition, isNeutralAction } from '../action-bill';

describe('actionPosition', () => {
  const P = { ...STATE, direction: 'support' };
  it('an action on the campaign\'s bill follows the campaign, even over a stale copy', () => {
    expect(actionPosition({ ...STATE, direction: 'oppose' }, P)).toEqual({ own: false, direction: 'support' });
  });
  it('an action on its own bill keeps its own position, or none', () => {
    expect(actionPosition({ ...FED, direction: 'oppose' }, P)).toEqual({ own: true, direction: 'oppose' });
    expect(actionPosition({ ...FED, direction: null }, P)).toEqual({ own: true, direction: null });
  });
  it('an action keeps the position it was given when its campaign takes none', () => {
    expect(actionPosition({ ...STATE, direction: 'oppose' }, { ...STATE, direction: null }).direction).toBe('oppose');
  });
  it('a neutral action is an action with no position, not a campaign without one', () => {
    expect(isNeutralAction({ direction: null, parent_campaign_id: 'p' })).toBe(true);
    expect(isNeutralAction({ direction: null, parent_campaign_id: null })).toBe(false);
    expect(isNeutralAction({ direction: null, parent_campaign_id: 'p', is_official: true })).toBe(false);
    expect(isNeutralAction({ direction: 'oppose', parent_campaign_id: 'p' })).toBe(false);
  });
});

import { campaignLeavesPositionOpen } from '../campaign-interview-prompt';

describe('the guide for a neutral action', () => {
  it('leaves the position open, and not for an action that takes a side', () => {
    expect(campaignLeavesPositionOpen({ direction: null, parent_campaign_id: 'p' }, null)).toBe(true);
    expect(campaignLeavesPositionOpen({ direction: 'oppose', parent_campaign_id: 'p' }, null)).toBe(false);
    expect(campaignLeavesPositionOpen({ direction: null, parent_campaign_id: null }, null)).toBe(false);
  });
});
