import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/committees', () => ({ getCommitteeMembers: () => [{ bioguide: 'X000001' }] }));

// The campaign's general action. Present by default, so only the tests about
// the first-action rule have to say otherwise.
const mockGeneral = vi.fn(async () => ({ slug: 'general', headline: 'General', campaign_type: 'advocacy' }) as unknown);
vi.mock('@/lib/general-action-server', () => ({ fetchGeneralAction: () => mockGeneral() }));

const mockGetUser = vi.fn();
const mockInsert = vi.fn();
const mockSelect = vi.fn();
const mockSingle = vi.fn();
const mockEq = vi.fn();
const mockOrder = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
  })),
}));

vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      if (table === 'campaigns') {
        return {
          insert: mockInsert,
          select: vi.fn(() => ({
            eq: mockEq,
          })),
        };
      }
      if (table === 'org_members') {
        // No membership row: the signed-in user is their own organization,
        // which is how every account behaved before teams existed.
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ maybeSingle: async () => ({ data: null }) })),
          })),
        };
      }
      if (table === 'profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { account_type: 'organization' }, error: null })),
            })),
          })),
        };
      }
      return {};
    }),
  })),
}));

vi.mock('@/lib/rate-limit', () => ({
  profileLimiter: { check: vi.fn(() => ({ success: true })) },
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

vi.mock('@/lib/env', () => ({
  env: () => ({
    ANTHROPIC_API_KEY: 'test-key',
    CLAUDE_MODEL: 'test-model',
    CONGRESS_API_KEY: 'test-key',
    SUPABASE_SECRET_KEY: 'test-key',
    NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon',
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: 'test-maps',
  }),
}));

const validCampaign = {
  headline: 'Save Our Parks',
  description: 'A campaign to protect national parks from development',
  issue_area: 'Environment',
  target_level: 'federal' as const,
  direction: 'support' as const,
  distribution_plan: 'Share with our neighborhood association and local environmental groups.',
};

describe('POST /api/campaigns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-123' } } });
    mockSingle.mockResolvedValue({
      data: { id: 'campaign-1', ...validCampaign, slug: 'save-our-parks-abc123' },
      error: null,
    });
    mockSelect.mockReturnValue({ single: mockSingle });
    mockInsert.mockReturnValue({ select: mockSelect });
  });

  it('returns 200 with campaign for valid authenticated request', async () => {
    const { POST } = await import('../campaigns/route');
    const req = new NextRequest('http://localhost/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(validCampaign),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.headline).toBe('Save Our Parks');
  });

  it('returns 401 for unauthenticated request', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const { POST } = await import('../campaigns/route');
    const req = new NextRequest('http://localhost/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(validCampaign),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('returns 400 for invalid JSON', async () => {
    const { POST } = await import('../campaigns/route');
    const req = new NextRequest('http://localhost/api/campaigns', {
      method: 'POST',
      body: 'not json',
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('returns 400 for Zod validation failure (short headline)', async () => {
    const { POST } = await import('../campaigns/route');
    const req = new NextRequest('http://localhost/api/campaigns', {
      method: 'POST',
      body: JSON.stringify({ ...validCampaign, headline: 'AB' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('returns 500 on Supabase insert error', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { message: 'Insert failed' } });

    const { POST } = await import('../campaigns/route');
    const req = new NextRequest('http://localhost/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(validCampaign),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(500);
  });
});

const PARENT = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

describe('POST /api/campaigns: an action under a campaign', () => {
  const parentRow = {
    creator_id: 'user-123', org_user_id: 'user-123', parent_campaign_id: null, campaign_type: 'advocacy', is_official: false,
    language: 'es', bill_level: 'federal', bill_state: null, bill_ref: 'HB 1', bill_title: 'A bill', bill_url: null,
    issue_area: 'Health', issue_subtopic: 'Child care', direction: 'support', message_template: null, slug: 'hb-1', headline: 'HB 1', org_name: 'Org',
    target_level: 'federal',
  };
  const storyChild = {
    campaign_type: 'storytelling',
    headline: 'Share your story',
    description: 'Tell us how child care affects your family',
    usage_statement: 'We may share your story with lawmakers.',
    usage_tags: ['shared_with_legislators'],
    issue_area: '',
    parent_campaign_id: PARENT,
    language: 'en',
  };
  const mockParent = vi.fn();
  const post = async (body: Record<string, unknown>) => {
    const { POST } = await import('../campaigns/route');
    return POST(new NextRequest('http://localhost/api/campaigns', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-123' } } });
    mockParent.mockResolvedValue({ data: parentRow, error: null });
    mockEq.mockReturnValue({ single: mockParent });
    mockSingle.mockResolvedValue({ data: { id: 'child-1', slug: 'share-your-story-abc123' }, error: null });
    mockSelect.mockReturnValue({ single: mockSingle });
    mockInsert.mockReturnValue({ select: mockSelect });
  });

  it('accepts a story collection under a letter campaign, with no stage goal', async () => {
    const res = await post(storyChild);
    expect(res.status).toBe(200);
    const inserted = mockInsert.mock.calls[0][0];
    expect(inserted).toMatchObject({ campaign_type: 'storytelling', parent_campaign_id: PARENT, stage_goal: null });
  });

  it('gives the action the issue and the language of its campaign', async () => {
    await post(storyChild);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ language: 'es', issue_area: 'Health', issue_subtopic: 'Child care' });
  });

  it('keeps the stage goal of a letter step and gives it the campaign language too', async () => {
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', language: 'en' });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ stage_goal: 'floor_house', language: 'es' });
  });

  it('an action under a state campaign with no bill stays in that state', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, campaign_type: 'topic', bill_level: null, bill_ref: null, bill_title: null, target_level: 'state', bill_state: 'WI' }, error: null });
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', target_level: 'state' });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ target_level: 'state', bill_state: 'WI', bill_level: null });
  });

  it('copies the campaign\'s bill onto an action created without one', async () => {
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house' });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ bill_level: 'federal', bill_ref: 'HB 1', bill_title: 'A bill', direction: 'support' });
  });

  it('an action with no points of its own reuses the campaign\'s points and its coverage', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, message_template: 'Cars are good\nWe love Cars', talking_points_coverage: 'fit' }, error: null });
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', talking_points_coverage: 'all' });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ message_template: 'Cars are good\nWe love Cars', talking_points_coverage: 'fit' });
  });

  it('an action with its own points uses its own coverage and not the campaign\'s', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, message_template: 'Cars are good\nWe love Cars', talking_points_coverage: 'fit' }, error: null });
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', message_template: 'Vans are fine\nBuses are fun', talking_points_coverage: 'all' });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ message_template: 'Vans are fine\nBuses are fun', talking_points_coverage: 'all' });
  });

  it('stores an extra recipient on the action\'s own targeting', async () => {
    const extra = { name: 'Assembly Committee on Education', title: 'Public comment inbox', email: 'comment@example.org' };
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', extra_recipients: [extra] });
    expect(mockInsert.mock.calls[0][0].target_filter).toMatchObject({ recipients: [extra] });
  });

  it('stores the committee-inbox mode only for a committee action with an address', async () => {
    const extra = { name: 'Assembly Committee on Education', email: 'comment@example.org' };
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'committee', target_committee: 'HSED', extra_recipients: [extra], recipients_mode: 'when_no_member' });
    expect(mockInsert.mock.calls[0][0].target_filter).toMatchObject({ type: 'committee', recipients_mode: 'when_no_member' });
    mockInsert.mockClear();
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', extra_recipients: [extra], recipients_mode: 'when_no_member' });
    expect(mockInsert.mock.calls[0][0].target_filter).not.toHaveProperty('recipients_mode');
  });

  it('saves "send every letter" on a committee action when that is the choice', async () => {
    const extra = { name: 'Assembly Committee on Education', email: 'comment@example.org' };
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'committee', target_committee: 'HSED', extra_recipients: [extra], recipients_mode: 'always' });
    const tf = mockInsert.mock.calls[0][0].target_filter;
    expect(tf).toMatchObject({ type: 'committee', recipients: [extra] });
    expect(tf).not.toHaveProperty('recipients_mode');
  });

  it('refuses a committee action with no committee, rather than send every letter to its address', async () => {
    const extra = { name: 'Assembly Committee on Education', email: 'comment@example.org' };
    const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'committee', extra_recipients: [extra], recipients_mode: 'when_no_member' });
    expect(res.status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  describe('the first letter action has to be one every supporter can use', () => {
    const noGeneral = () => mockGeneral.mockResolvedValueOnce(null);

    it('refuses a committee action with no address when the campaign has no general action', async () => {
      noGeneral();
      const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'committee', target_committee: 'HSED' });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('needs_general_action');
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it('refuses named officials first as well', async () => {
      noGeneral();
      const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house', target_officials: [{ id: 'X000001', name: 'Rep. X', level: 'federal', state: 'NV' }] });
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('needs_general_action');
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it('takes the same committee action once the campaign has a general action', async () => {
      const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'committee', target_committee: 'HSED' });
      expect(res.status).toBeLessThan(300);
      expect(mockInsert).toHaveBeenCalled();
    });

    it('takes a committee action with an address first: nobody is turned away from it', async () => {
      noGeneral();
      const extra = { name: 'Assembly Committee on Education', email: 'comment@example.org' };
      const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'committee', target_committee: 'HSED', extra_recipients: [extra] });
      expect(res.status).toBeLessThan(300);
      expect(mockGeneral).not.toHaveBeenCalled();
    });

    it('takes a general action first without looking anything up', async () => {
      const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'floor_house' });
      expect(res.status).toBeLessThan(300);
      expect(mockGeneral).not.toHaveBeenCalled();
    });
  });

  it('rejects an action under an action', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, parent_campaign_id: 'grandparent' }, error: null });
    const res = await post(storyChild);
    expect(res.status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects a story collection as the parent', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, campaign_type: 'storytelling' }, error: null });
    const res = await post(storyChild);
    expect(res.status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects any action under an official weigh-in', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, is_official: true }, error: null });
    expect((await post(storyChild)).status).toBe(400);
    expect((await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'custom' })).status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects an action under a campaign the caller does not act for', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, creator_id: 'someone', org_user_id: 'someone' }, error: null });
    expect((await post(storyChild)).status).toBe(403);
  });

  const LETTER = 'Dear Chair Smith, we ask you to fund child care this session.';
  const signonChild = {
    campaign_type: 'signon',
    headline: 'Sign the letter',
    description: 'Add your name to our letter to the committee',
    issue_area: '',
    letter_body: LETTER,
    parent_campaign_id: PARENT,
    language: 'en',
  };

  it('accepts a sign-on letter under a letter campaign, with its letter and no stage goal', async () => {
    const res = await post(signonChild);
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      campaign_type: 'signon', parent_campaign_id: PARENT, stage_goal: null, letter_body: LETTER, message_template: null, target_filter: null,
    });
  });

  it('gives a sign-on action the bill, language, position and issue of its campaign', async () => {
    await post(signonChild);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      language: 'es', issue_area: 'Health', issue_subtopic: 'Child care', direction: 'support',
      bill_level: 'federal', bill_ref: 'HB 1', target_level: 'federal',
    });
  });

  it('lists a sign-on action by the chambers of its campaign', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, target_level: 'state' }, error: null });
    await post({ ...signonChild, target_level: 'federal' });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ target_level: 'state' });
  });

  it('refuses a sign-on action with no letter', async () => {
    const { letter_body: _omit, ...noLetter } = signonChild;
    void _omit;
    expect((await post(noLetter)).status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('never sends the advance email for a sign-on action', async () => {
    const res = await post({ ...signonChild, notify_supporters: true });
    expect(res.status).toBe(200);
    expect((await res.json()).supporter_notify).toBeNull();
  });

  it('rejects a sign-on action under an action', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, parent_campaign_id: 'grandparent' }, error: null });
    expect((await post(signonChild)).status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects a sign-on action under an official weigh-in', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, is_official: true }, error: null });
    expect((await post(signonChild)).status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects a sign-on letter as the parent of an action', async () => {
    mockParent.mockResolvedValue({ data: { ...parentRow, campaign_type: 'signon' }, error: null });
    expect((await post(signonChild)).status).toBe(400);
  });

  it('creates a sign-on letter at the top level with only a letter, a title and a description', async () => {
    const { parent_campaign_id: _p, ...top } = signonChild;
    void _p;
    const res = await post({ ...top, target_level: 'state' });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      campaign_type: 'signon', parent_campaign_id: null, stage_goal: null, letter_body: LETTER, target_level: 'state',
      direction: null, issue_area: 'Other', visibility: 'unlisted',
    });
  });

  it('stores no letter on any other kind of campaign', async () => {
    await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'custom', letter_body: LETTER });
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ letter_body: null });
  });
});

describe('POST /api/campaigns: a campaign made of actions', () => {
  const topic = {
    campaign_type: 'topic',
    headline: 'Fund child care',
    description: 'Child care costs more than rent for many families here.',
    issue_area: '',
    language: 'es',
    direction: 'support',
    bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156', bill_title: 'A bill', bill_url: 'https://example.org/ab156',
  };
  const topicParent = {
    creator_id: 'user-123', org_user_id: 'user-123', parent_campaign_id: null, campaign_type: 'topic', is_official: false,
    language: 'es', bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156', bill_title: 'A bill', bill_url: null,
    issue_area: 'Other', issue_subtopic: null, direction: 'support', message_template: null, slug: 'fund-child-care', headline: 'Fund child care', org_name: 'Org',
  };
  const mockParent = vi.fn();
  const post = async (body: Record<string, unknown>) => {
    const { POST } = await import('../campaigns/route');
    return POST(new NextRequest('http://localhost/api/campaigns', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-123' } } });
    mockParent.mockResolvedValue({ data: topicParent, error: null });
    mockEq.mockReturnValue({ single: mockParent });
    mockSingle.mockResolvedValue({ data: { id: 'topic-1', slug: 'fund-child-care-abc123' }, error: null });
    mockSelect.mockReturnValue({ single: mockSingle });
    mockInsert.mockReturnValue({ select: mockSelect });
  });

  it('creates a topic with no parent, no flow settings and a level taken from its bill', async () => {
    const res = await post(topic);
    expect(res.status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect(row).toMatchObject({
      campaign_type: 'topic', parent_campaign_id: null, stage_goal: null, visibility: 'unlisted',
      target_level: 'state', direction: 'support', language: 'es', bill_ref: 'AB 156', bill_state: 'NV', issue_area: 'Other',
      message_template: null, story_prompt: null, usage_tags: null,
    });
  });

  it('a campaign with no bill can write to one state\'s legislature', async () => {
    const res = await post({ campaign_type: 'topic', headline: 'Fund child care', description: 'Say why this matters.', issue_area: '', target_level: 'state', bill_state: 'WI' });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ campaign_type: 'topic', target_level: 'state', bill_state: 'WI', bill_level: null, bill_ref: null });
  });

  it('a bill still decides the level, whatever was picked', async () => {
    const res = await post({ campaign_type: 'topic', headline: 'Pass H.R. 1', description: 'Say why this bill matters.', issue_area: '', target_level: 'state', bill_state: 'WI', bill_level: 'federal', bill_ref: 'H.R. 1' });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ target_level: 'federal', bill_state: null });
  });

  it('creates a topic with only a name and a description', async () => {
    const res = await post({ campaign_type: 'topic', headline: 'Pass AB 156', description: 'Say why this bill matters.', issue_area: '' });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ campaign_type: 'topic', direction: null, bill_ref: null, target_level: 'federal' });
  });

  it('refuses a topic as a child and any action-only field on a topic', async () => {
    expect((await post({ ...topic, parent_campaign_id: PARENT })).status).toBe(400);
    expect((await post({ ...topic, message_template: 'Please support it.' })).status).toBe(400);
    expect((await post({ ...topic, stage_goal: 'custom' })).status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('adds a letter action under a topic and it inherits bill, language, position and issue', async () => {
    const res = await post({ ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'custom', language: 'en', issue_area: '', direction: undefined });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      campaign_type: 'advocacy', parent_campaign_id: PARENT, language: 'es', direction: 'support',
      bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156', issue_area: 'Other',
    });
  });

  it('adds a sign-on letter under a topic and it inherits bill, language, position and issue', async () => {
    const res = await post({
      campaign_type: 'signon', headline: 'Sign the letter', description: 'Add your name to our letter to the committee',
      letter_body: 'Dear Chair Smith, we ask you to fund child care this session.', issue_area: '', parent_campaign_id: PARENT, language: 'en',
    });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      campaign_type: 'signon', parent_campaign_id: PARENT, stage_goal: null, language: 'es', direction: 'support',
      bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156', issue_area: 'Other',
    });
  });

  it('adds a story collection under a topic', async () => {
    const res = await post({
      campaign_type: 'storytelling', headline: 'Share your story', description: 'Tell us how child care affects your family',
      usage_statement: 'We may share your story.', usage_tags: ['shared_with_legislators'], issue_area: '', parent_campaign_id: PARENT, language: 'en',
    });
    expect(res.status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ campaign_type: 'storytelling', parent_campaign_id: PARENT, stage_goal: null, language: 'es' });
  });

  it('asks a letter action for a position when the topic has none', async () => {
    mockParent.mockResolvedValue({ data: { ...topicParent, direction: null }, error: null });
    const noPosition = { ...validCampaign, parent_campaign_id: PARENT, stage_goal: 'custom', direction: undefined };
    expect((await post(noPosition)).status).toBe(400);
    expect(mockInsert).not.toHaveBeenCalled();
    expect((await post({ ...noPosition, direction: 'oppose' })).status).toBe(200);
    expect(mockInsert.mock.calls[0][0]).toMatchObject({ direction: 'oppose' });
  });

  it('says setup is being updated, not a server error, before the migration has run', async () => {
    mockSingle.mockResolvedValue({
      data: null,
      error: { code: '23514', message: 'new row for relation "campaigns" violates check constraint "campaigns_campaign_type_check"' },
    });
    const res = await post(topic);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('Campaign setup is being updated. Try again in a few minutes.');
  });

  it('still returns a server error for another check failure', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { code: '23514', message: 'violates check constraint "storytelling_never_public"' } });
    expect((await post(topic)).status).toBe(500);
  });
});

describe('GET /api/campaigns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-123' } } });
    mockOrder.mockResolvedValue({
      data: [{ id: 'campaign-1', headline: 'Save Our Parks' }],
      error: null,
    });
    mockEq.mockReturnValue({ order: mockOrder });
  });

  it('returns 200 with campaigns array for authenticated user', async () => {
    const { GET } = await import('../campaigns/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
  });

  it('returns 401 for unauthenticated request', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const { GET } = await import('../campaigns/route');
    const res = await GET();
    expect(res.status).toBe(401);
  });
});
