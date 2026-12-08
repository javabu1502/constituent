import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * An action can be about a bill of its own. Create and edit through the real
 * routes over a small in-memory database, so a parent edit can be followed to
 * its actions.
 */

type Row = Record<string, unknown>;
const db: { campaigns: Row[]; inserted: Row[] } = { campaigns: [], inserted: [] };

function table(name: string) {
  const rows = () => (name === 'campaigns' ? db.campaigns : name === 'profiles' ? [{ user_id: 'u1', account_type: 'organization' }] : []);
  const make = (filter: (r: Row) => boolean) => {
    const sel = () => rows().filter(filter).map((r) => ({ ...r }));
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (col: string, v: unknown) => make((r) => filter(r) && r[col] === v),
      in: (col: string, vs: unknown[]) => make((r) => filter(r) && vs.includes(r[col])),
      order: () => q,
      single: async () => ({ data: sel()[0] ?? null, error: sel()[0] ? null : { message: 'none' } }),
      maybeSingle: async () => ({ data: sel()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: sel(), error: null }),
    };
    return q;
  };
  return {
    ...make(() => true),
    insert: (row: Row) => {
      const stored = { id: `new-${db.inserted.length + 1}`, ...row };
      db.inserted.push(stored);
      db.campaigns.push(stored);
      return { select: () => ({ single: async () => ({ data: stored, error: null }) }) };
    },
    update: (payload: Row) => {
      const apply = (filter: (r: Row) => boolean) => {
        const hit = db.campaigns.filter(filter);
        hit.forEach((r) => Object.assign(r, payload));
        const done = {
          select: () => ({ single: async () => ({ data: hit[0] ?? null, error: null }) }),
          then: (resolve: (v: unknown) => void) => resolve({ error: null }),
        };
        return done;
      };
      return {
        eq: (col: string, v: unknown) => apply((r) => r[col] === v),
        in: (col: string, vs: unknown[]) => apply((r) => vs.includes(r[col])),
      };
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }) }));
vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => table(t) }) }));
vi.mock('@/lib/org-context', () => ({
  resolveOrgContext: async (id: string) => ({ orgUserId: id }),
  canActForCampaign: async () => true,
}));
vi.mock('@/lib/rate-limit', () => ({ profileLimiter: { check: () => ({ success: true }) }, getClientIp: () => '1.1.1.1' }));
vi.mock('@/lib/resend', () => ({ sendAdminNotification: async () => {} }));
vi.mock('@/lib/revalidate-campaign', () => ({ revalidateCampaignViews: () => {} }));
vi.mock('@/lib/campaign-updates', () => ({ sendStageAdvanceEmails: async () => ({ eligible: 0, sent: 0 }) }));
vi.mock('@/lib/committees', () => ({ getCommitteeMembers: () => ['X000001'] }));
// The campaign already has an action every supporter can use.
vi.mock('@/lib/general-action-server', () => ({ fetchGeneralAction: async () => ({ slug: 'general', headline: 'General', campaign_type: 'advocacy' }) }));
vi.mock('@/lib/state-committees', () => ({ getStateCommitteeMembers: () => ['NV-1'] }));

const STATE = { bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 1', bill_title: 'The budget act', bill_url: 'https://x/ab1' };
const FED = { bill_level: 'federal', bill_state: null, bill_ref: 'H.R. 2184', bill_title: 'Modernizing School Meals Act', bill_url: 'https://x/hr2184' };
const NONE = { bill_level: null, bill_state: null, bill_ref: null, bill_title: null, bill_url: null };

const PID = '11111111-1111-4111-8111-111111111111';
const parent = (over: Row = {}): Row => ({
  id: PID, slug: 'fund-child-care', headline: 'Fund Child Care', creator_id: 'u1', org_user_id: 'u1', parent_campaign_id: null,
  campaign_type: 'topic', is_official: false, target_level: 'state', language: 'en', issue_area: 'Education', issue_subtopic: null,
  direction: 'support', message_template: null, talking_points_coverage: 'all', org_name: 'Org', target_filter: null, ...STATE, ...over,
});

const post = async (body: Row) => {
  const { POST } = await import('../campaigns/route');
  return POST(new NextRequest('http://x/api/campaigns', { method: 'POST', body: JSON.stringify(body) }));
};
const patch = async (slug: string, body: Row) => {
  const { PATCH } = await import('../campaigns/[slug]/route');
  return PATCH(new NextRequest(`http://x/api/campaigns/${slug}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ slug }) });
};

const letter = (over: Row = {}) => ({
  campaign_type: 'advocacy', headline: 'Ask the Senate to act', description: 'Ask your senators to act on this bill.',
  target_level: 'state', direction: 'support', stage_goal: 'custom', issue_area: 'Education', distribution_plan: 'Share with our members and partners.', parent_campaign_id: PID, notify_supporters: false, ...over,
});
const signon = (over: Row = {}) => ({
  campaign_type: 'signon', headline: 'Sign our letter', description: 'Sign the letter to the committee.',
  letter_body: 'Dear Chair Smith, we ask you to fund child care this session.', parent_campaign_id: PID, issue_area: 'Education', ...over,
});

const own = (b: Record<string, unknown>) => ({ bill_level: b.bill_level, bill_state: b.bill_state ?? undefined, bill_ref: b.bill_ref, bill_title: b.bill_title, bill_url: b.bill_url });

beforeEach(() => {
  db.campaigns = [parent()];
  db.inserted = [];
});

describe('creating an action', () => {
  it('stores a bill of its own on the action instead of the campaign\'s', async () => {
    expect((await post(letter(own(FED)))).status).toBe(200);
    expect(db.inserted[0]).toMatchObject({ bill_ref: 'H.R. 2184', bill_level: 'federal', bill_state: null, bill_title: 'Modernizing School Meals Act' });
  });

  it('a federal bill on an action under a state campaign writes to Congress', async () => {
    await post(letter(own(FED)));
    expect(db.inserted[0].target_level).toBe('federal');
  });

  it('a state bill on an action under a federal campaign writes to that state', async () => {
    db.campaigns = [parent({ ...FED, target_level: 'federal' })];
    await post(letter({ ...own(STATE), target_level: 'federal' }));
    expect(db.inserted[0]).toMatchObject({ bill_ref: 'AB 1', bill_state: 'NV', target_level: 'state' });
  });

  it('refuses a state bill with no state', async () => {
    const res = await post(letter({ ...own(STATE), bill_state: undefined }));
    expect(res.status).toBe(400);
    expect(db.inserted).toHaveLength(0);
  });

  it('takes the campaign\'s whole bill when the request carries none', async () => {
    await post(letter());
    expect(db.inserted[0]).toMatchObject({ ...STATE, target_level: 'state' });
  });

  it('never mixes: a request with only a bill level does not pick up half of the campaign\'s bill', async () => {
    await post(letter({ bill_level: 'federal' }));
    expect(db.inserted[0]).toMatchObject({ ...STATE });
  });

  it('a sign-on action can have its own bill, and follows its level', async () => {
    await post(signon(own(FED)));
    expect(db.inserted[0]).toMatchObject({ campaign_type: 'signon', bill_ref: 'H.R. 2184', target_level: 'federal' });
  });

  it('a sign-on action with none takes the campaign\'s bill and level', async () => {
    await post(signon());
    expect(db.inserted[0]).toMatchObject({ bill_ref: 'AB 1', target_level: 'state' });
  });

  it('a story collection never has a bill', async () => {
    await post({
      campaign_type: 'storytelling', headline: 'Tell your story', description: 'Share how this affects your family.',
      usage_statement: 'We may share your story.', usage_tags: ['shared_with_legislators'], parent_campaign_id: PID, issue_area: 'Education', ...own(FED),
    });
    expect(db.inserted[0]).toMatchObject({ bill_ref: null, bill_level: null });
  });

  it('a committee action\'s committee must belong to its own bill\'s legislature', async () => {
    const bad = await post(letter({ ...own(FED), stage_goal: 'committee', target_committee: 'HSED', target_committee_state: 'NV' }));
    expect(bad.status).toBe(400);
    const good = await post(letter({ ...own(FED), stage_goal: 'committee', target_committee: 'HSED' }));
    expect(good.status).toBe(200);
    const stateBad = await post(letter({ ...own(STATE), stage_goal: 'committee', target_committee: '22222222-2222-4222-8222-222222222222' }));
    expect(stateBad.status).toBe(400);
    const stateGood = await post(letter({ ...own(STATE), stage_goal: 'committee', target_committee: '22222222-2222-4222-8222-222222222222', target_committee_state: 'nv' }));
    expect(stateGood.status).toBe(200);
  });
});

describe('editing an action\'s bill', () => {
  beforeEach(() => {
    db.campaigns = [
      parent(),
      { id: 'a', slug: 'act-a', parent_campaign_id: PID, campaign_type: 'advocacy', creator_id: 'u1', org_user_id: 'u1', target_level: 'state', target_filter: null, headline: 'A', ...STATE },
      { id: 's', slug: 'sign-s', parent_campaign_id: PID, campaign_type: 'signon', creator_id: 'u1', org_user_id: 'u1', target_level: 'state', target_filter: null, headline: 'S', ...STATE },
    ];
  });

  it('gives a letter action a bill of its own, and its recipients follow', async () => {
    const res = await patch('act-a', own(FED));
    expect(res.status).toBe(200);
    expect(db.campaigns[1]).toMatchObject({ bill_ref: 'H.R. 2184', bill_level: 'federal', target_level: 'federal' });
  });

  it('clearing goes back to the campaign\'s bill, copied again', async () => {
    await patch('act-a', own(FED));
    const res = await patch('act-a', { use_campaign_bill: true });
    expect(res.status).toBe(200);
    expect(db.campaigns[1]).toMatchObject({ ...STATE, target_level: 'state' });
  });

  it('a letter action still cannot be edited in any other way', async () => {
    const res = await patch('act-a', { headline: 'Another title', ...own(FED) });
    expect(res.status).toBe(400);
    expect(db.campaigns[1]).toMatchObject({ bill_ref: 'AB 1' });
  });

  it('a sign-on action takes an own bill and goes back', async () => {
    await patch('sign-s', { headline: 'New title', letter_body: 'Dear Chair Smith, please fund child care now.', ...own(FED) });
    expect(db.campaigns[2]).toMatchObject({ bill_ref: 'H.R. 2184', target_level: 'federal' });
    await patch('sign-s', { use_campaign_bill: true });
    expect(db.campaigns[2]).toMatchObject({ bill_ref: 'AB 1', target_level: 'state' });
  });

  it('a committee action keeps its committee\'s legislature: an own bill from another level is refused', async () => {
    db.campaigns[1].target_filter = { type: 'committee', committee_id: '22222222-2222-4222-8222-222222222222', state: 'NV' };
    expect((await patch('act-a', own(FED))).status).toBe(400);
    expect(db.campaigns[1]).toMatchObject({ bill_ref: 'AB 1' });
  });
});

describe('changing the campaign\'s bill', () => {
  beforeEach(() => {
    db.campaigns = [
      parent(),
      { id: 'inherits', slug: 'inh', parent_campaign_id: PID, campaign_type: 'advocacy', creator_id: 'u1', org_user_id: 'u1', target_level: 'state', target_filter: null, ...STATE },
      { id: 'owns', slug: 'own', parent_campaign_id: PID, campaign_type: 'advocacy', creator_id: 'u1', org_user_id: 'u1', target_level: 'federal', target_filter: null, ...FED },
      { id: 'story', slug: 'stor', parent_campaign_id: PID, campaign_type: 'storytelling', creator_id: 'u1', org_user_id: 'u1', target_level: 'federal', target_filter: null, ...NONE },
    ];
  });

  it('actions that inherit follow the new bill, with their recipients; own-bill actions and stories do not move', async () => {
    const NEW = { bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 77', bill_title: 'Child care funding', bill_url: 'https://x/ab77' };
    const res = await patch('fund-child-care', own(NEW));
    expect(res.status).toBe(200);
    expect(db.campaigns[0]).toMatchObject({ bill_ref: 'AB 77' });
    expect(db.campaigns[1]).toMatchObject({ bill_ref: 'AB 77', bill_title: 'Child care funding' });
    expect(db.campaigns[2]).toMatchObject({ bill_ref: 'H.R. 2184', target_level: 'federal' });
    expect(db.campaigns[3]).toMatchObject({ bill_ref: null });
  });

  it('a change of level moves the inheriting action\'s recipients with it', async () => {
    await patch('fund-child-care', own({ ...FED, bill_ref: 'S. 5' }));
    expect(db.campaigns[1]).toMatchObject({ bill_ref: 'S. 5', bill_level: 'federal', target_level: 'federal' });
  });

  it('an action that was given the campaign\'s new bill by hand is the same as one that follows it', async () => {
    await patch('own', { use_campaign_bill: true });
    expect(db.campaigns[2]).toMatchObject({ bill_ref: 'AB 1', target_level: 'state' });
  });
});

describe('an action\'s position', () => {
  const OPP = { direction: 'oppose' };

  it('an action on its own bill keeps its own position, even against the campaign\'s', async () => {
    await post(letter({ ...own(FED), ...OPP }));
    expect(db.inserted[0]).toMatchObject({ bill_ref: 'H.R. 2184', direction: 'oppose' });
  });

  it('an action on its own bill may take no position', async () => {
    await post(letter({ ...own(FED), direction: null }));
    expect(db.inserted[0].direction).toBeNull();
  });

  it('an own-bill action that says nothing starts from the campaign\'s position', async () => {
    await post(letter({ ...own(FED), direction: undefined }));
    expect(db.inserted[0].direction).toBe('support');
  });

  it('an action on the campaign\'s bill follows the campaign, whatever the request says', async () => {
    await post(letter(OPP));
    expect(db.inserted[0]).toMatchObject({ bill_ref: 'AB 1', direction: 'support' });
  });

  it('a sign-on action on its own bill takes its own position', async () => {
    await post(signon({ ...own(FED), ...OPP }));
    expect(db.inserted[0]).toMatchObject({ campaign_type: 'signon', direction: 'oppose' });
  });

  describe('editing', () => {
    beforeEach(() => {
      db.campaigns = [
        parent(),
        { id: 'a', slug: 'act-a', parent_campaign_id: PID, campaign_type: 'advocacy', creator_id: 'u1', org_user_id: 'u1', target_level: 'state', target_filter: null, headline: 'A', direction: 'support', ...STATE },
      ];
    });

    it('gives an action its own bill and its own position, and keeps the position when the bill is its own', async () => {
      expect((await patch('act-a', { ...own(FED), direction: 'oppose' })).status).toBe(200);
      expect(db.campaigns[1]).toMatchObject({ bill_ref: 'H.R. 2184', direction: 'oppose' });
      expect((await patch('act-a', { direction: null })).status).toBe(200);
      expect(db.campaigns[1].direction).toBeNull();
    });

    it('ignores a position for an action on the campaign\'s bill', async () => {
      await patch('act-a', { direction: 'oppose' });
      expect(db.campaigns[1].direction).toBe('support');
    });

    it('going back to the campaign\'s bill resets the position to the campaign\'s', async () => {
      await patch('act-a', { ...own(FED), direction: 'oppose' });
      await patch('act-a', { use_campaign_bill: true });
      expect(db.campaigns[1]).toMatchObject({ bill_ref: 'AB 1', direction: 'support' });
    });

    it('when the campaign\'s position changes, actions on its bill follow and own-bill actions keep theirs', async () => {
      db.campaigns.push({ id: 'b', slug: 'act-b', parent_campaign_id: PID, campaign_type: 'advocacy', creator_id: 'u1', org_user_id: 'u1', target_level: 'federal', target_filter: null, headline: 'B', direction: 'oppose', ...FED });
      db.campaigns.push({ id: 's', slug: 'act-s', parent_campaign_id: PID, campaign_type: 'storytelling', creator_id: 'u1', org_user_id: 'u1', target_filter: null, headline: 'S', direction: null, ...NONE });
      expect((await patch('fund-child-care', { direction: 'oppose' })).status).toBe(200);
      expect(db.campaigns[0].direction).toBe('oppose');
      expect(db.campaigns[1].direction).toBe('oppose');
      expect(db.campaigns[2].direction).toBe('oppose');
      expect(db.campaigns[3].direction).toBeNull();
      await patch('fund-child-care', { direction: 'support' });
      expect(db.campaigns[1].direction).toBe('support');
      // Its own bill, its own position: still opposed.
      expect(db.campaigns[2].direction).toBe('oppose');
    });
  });
});
