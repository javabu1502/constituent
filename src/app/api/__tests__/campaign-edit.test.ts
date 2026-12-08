import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockGetUser = vi.fn();
const mockSelectSingle = vi.fn();
const mockUpdatePayload = { value: null as Record<string, unknown> | null };
const mockUpdateSingle = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
  })),
}));

vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        // org_members has no row, so resolveOrgContext falls back to "you are
        // your own organization" -- the behaviour these tests assert.
        eq: vi.fn(() => ({ single: mockSelectSingle, maybeSingle: async () => ({ data: null }) })),
      })),
      update: vi.fn((payload: Record<string, unknown>) => {
        mockUpdatePayload.value = payload;
        return {
          eq: vi.fn(() => ({
            select: vi.fn(() => ({ single: mockUpdateSingle })),
          })),
        };
      }),
    })),
  })),
}));

vi.mock('@/lib/resend', () => ({
  sendAdminNotification: vi.fn(async () => {}),
}));

vi.mock('@/lib/rate-limit', () => ({
  profileLimiter: { check: vi.fn(() => ({ success: true })) },
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

vi.mock('@/lib/env', () => ({
  env: () => ({
    NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon',
    SUPABASE_SECRET_KEY: 'test-key',
  }),
}));

const ownedCampaign = {
  id: 'campaign-1',
  creator_id: 'creator-1',
  campaign_type: 'advocacy',
  parent_campaign_id: null,
  headline: 'Original headline',
  org_url: 'https://childrenscabinet.org',
  custom_domain: null,
};

function patchRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/campaigns/my-campaign', {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

async function callPatch(body: Record<string, unknown>) {
  const { PATCH } = await import('../campaigns/[slug]/route');
  return PATCH(patchRequest(body), { params: Promise.resolve({ slug: 'my-campaign' }) });
}

describe('PATCH /api/campaigns/[slug]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdatePayload.value = null;
    mockGetUser.mockResolvedValue({ data: { user: { id: 'creator-1' } } });
    mockSelectSingle.mockResolvedValue({ data: ownedCampaign, error: null });
    mockUpdateSingle.mockResolvedValue({ data: { ...ownedCampaign, headline: 'New headline' }, error: null });
  });

  it('requires authentication', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const res = await callPatch({ headline: 'New headline' });
    expect(res.status).toBe(401);
  });

  it('rejects non-creators', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'someone-else' } } });
    const res = await callPatch({ headline: 'New headline' });
    expect(res.status).toBe(403);
  });

  it('rejects stage campaigns', async () => {
    mockSelectSingle.mockResolvedValue({
      data: { ...ownedCampaign, parent_campaign_id: 'parent-1' },
      error: null,
    });
    const res = await callPatch({ headline: 'New headline' });
    expect(res.status).toBe(400);
  });

  describe('the address rule of a committee action', () => {
    const extra = { name: 'Assembly Committee on Education', email: 'comment@example.org' };
    const committeeAction = (filter: Record<string, unknown>) =>
      mockSelectSingle.mockResolvedValue({
        data: { ...ownedCampaign, parent_campaign_id: 'parent-1', target_filter: { type: 'committee', committee_id: 'HSED', recipients: [extra], ...filter } },
        error: null,
      });

    it('can change to sending every letter, keeping the committee and its address', async () => {
      committeeAction({ recipients_mode: 'when_no_member' });
      const res = await callPatch({ recipients_mode: 'always' });
      expect(res.status).toBe(200);
      expect(mockUpdatePayload.value?.target_filter).toEqual({ type: 'committee', committee_id: 'HSED', recipients: [extra] });
    });

    it('can change back to only when no legislator sits on the committee', async () => {
      committeeAction({});
      const res = await callPatch({ recipients_mode: 'when_no_member' });
      expect(res.status).toBe(200);
      expect(mockUpdatePayload.value?.target_filter).toEqual({ type: 'committee', committee_id: 'HSED', recipients: [extra], recipients_mode: 'when_no_member' });
    });

    it('is still the only thing besides the bill a letter action can change', async () => {
      committeeAction({});
      const res = await callPatch({ recipients_mode: 'always', headline: 'New headline' });
      expect(res.status).toBe(400);
    });
  });

  it('lets a story action be edited, and leaves its issue to its campaign', async () => {
    mockSelectSingle.mockResolvedValue({
      data: { ...ownedCampaign, campaign_type: 'storytelling', parent_campaign_id: 'parent-1' },
      error: null,
    });
    const res = await callPatch({ headline: 'New headline', issue_area: 'Other', story_prompt: 'Tell us more' });
    expect(res.status).toBe(200);
    expect(mockUpdatePayload.value).toMatchObject({ headline: 'New headline', story_prompt: 'Tell us more' });
    expect(mockUpdatePayload.value).not.toHaveProperty('issue_area');
  });

  it('lets a sign-on action be edited: its letter changes, its level, bill and position stay with its campaign', async () => {
    mockSelectSingle.mockResolvedValue({
      data: { ...ownedCampaign, campaign_type: 'signon', parent_campaign_id: 'parent-1' },
      error: null,
    });
    const res = await callPatch({
      headline: 'New headline', letter_body: 'Dear Chair Smith, please fund child care.', issue_area: 'Other',
      target_level: 'state', bill_ref: 'HB 9', direction: 'oppose', message_template: 'sneaky', story_prompt: 'sneaky',
    });
    expect(res.status).toBe(200);
    expect(mockUpdatePayload.value).toEqual({ headline: 'New headline', letter_body: 'Dear Chair Smith, please fund child care.' });
  });

  it('lets a top-level sign-on letter change its level and bill as well', async () => {
    mockSelectSingle.mockResolvedValue({ data: { ...ownedCampaign, campaign_type: 'signon' }, error: null });
    await callPatch({ letter_body: 'Dear Chair Smith, please fund child care.', target_level: 'state', bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156' });
    expect(mockUpdatePayload.value).toMatchObject({ target_level: 'state', bill_ref: 'AB 156', letter_body: 'Dear Chair Smith, please fund child care.' });
  });

  it('ignores a letter sent for any other kind of campaign', async () => {
    await callPatch({ headline: 'New headline', letter_body: 'Dear Chair Smith, please fund child care.' });
    expect(mockUpdatePayload.value).not.toHaveProperty('letter_body');
  });

  it('edits apply in place: the campaign stays live (orgs are account-vetted)', async () => {
    const res = await callPatch({ headline: 'New headline' });
    expect(res.status).toBe(200);
    expect(mockUpdatePayload.value).toMatchObject({ headline: 'New headline' });
    expect(mockUpdatePayload.value).not.toHaveProperty('approval_status');
    expect(mockUpdatePayload.value).not.toHaveProperty('status');
  });

  it('drops story-only fields on advocacy campaigns', async () => {
    await callPatch({ headline: 'New headline', story_prompt: 'sneaky', usage_tags: ['shared_with_media'] });
    expect(mockUpdatePayload.value).not.toHaveProperty('story_prompt');
    expect(mockUpdatePayload.value).not.toHaveProperty('usage_tags');
  });

  it('stores a letter campaign\'s opening question in story_prompt, normalised, and can clear it', async () => {
    await callPatch({ headline: 'New headline', opening_question: ' How does the clinic help you ' });
    expect(mockUpdatePayload.value).toMatchObject({ story_prompt: 'How does the clinic help you?' });
    expect(mockUpdatePayload.value).not.toHaveProperty('opening_question');
    await callPatch({ headline: 'New headline', opening_question: null });
    expect(mockUpdatePayload.value).toMatchObject({ story_prompt: null });
  });

  it('never lets an opening question touch a story campaign\'s prompt', async () => {
    mockSelectSingle.mockResolvedValue({ data: { ...ownedCampaign, campaign_type: 'storytelling' }, error: null });
    await callPatch({ headline: 'New headline', opening_question: 'Sneaky?' });
    expect(mockUpdatePayload.value).not.toHaveProperty('story_prompt');
    expect(mockUpdatePayload.value).not.toHaveProperty('opening_question');
  });

  it('saves the details of a campaign made of actions and drops the rest', async () => {
    mockSelectSingle.mockResolvedValue({ data: { ...ownedCampaign, campaign_type: 'topic' }, error: null });
    const res = await callPatch({
      headline: 'New headline', description: 'A description that is long enough', direction: null, language: 'es',
      bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 156', bill_title: 'A bill',
      message_template: 'sneaky', ask: 'sneaky', redirect_url: 'https://childrenscabinet.org/x', target_level: 'state',
    });
    expect(res.status).toBe(200);
    expect(mockUpdatePayload.value).toMatchObject({ headline: 'New headline', direction: null, language: 'es', bill_ref: 'AB 156', bill_state: 'NV' });
    for (const k of ['message_template', 'ask', 'redirect_url', 'target_level']) expect(mockUpdatePayload.value).not.toHaveProperty(k);
  });

  it('drops advocacy-only fields on storytelling campaigns', async () => {
    mockSelectSingle.mockResolvedValue({
      data: { ...ownedCampaign, campaign_type: 'storytelling' },
      error: null,
    });
    await callPatch({ headline: 'New headline', direction: 'oppose', distribution_plan: 'a plan long enough' });
    expect(mockUpdatePayload.value).not.toHaveProperty('direction');
    expect(mockUpdatePayload.value).not.toHaveProperty('distribution_plan');
  });

  it('rejects logo URLs outside our storage bucket', async () => {
    await callPatch({ headline: 'New headline', org_logo_url: 'https://evil.example.com/logo.png' });
    expect(mockUpdatePayload.value).toMatchObject({ org_logo_url: null });
  });

  it('rejects invalid field values', async () => {
    const res = await callPatch({ headline: 'ab' });
    expect(res.status).toBe(400);
  });

  // Both of these used to be absent from updateCampaignSchema, so the form
  // sent them and the route threw them away without saying so.
  it('saves the ask, which the edit form has always sent', async () => {
    await callPatch({ ask: 'Sign on as an original cosponsor before Friday.' });
    expect(mockUpdatePayload.value).toMatchObject({
      ask: 'Sign on as an original cosponsor before Friday.',
    });
  });

  it('saves a redirect on the org own domain', async () => {
    await callPatch({ redirect_url: 'https://childrenscabinet.org/thank-you' });
    expect(mockUpdatePayload.value).toMatchObject({
      redirect_url: 'https://childrenscabinet.org/thank-you',
    });
  });

  // The whole reason redirect_url could not simply be added to the schema.
  it('refuses a redirect to a host the org has not claimed', async () => {
    const res = await callPatch({ redirect_url: 'https://evil.example.com/landing' });
    expect(res.status).toBe(400);
    expect(mockUpdatePayload.value).toBeNull();
  });

  it('refuses a lookalike host', async () => {
    const res = await callPatch({ redirect_url: 'https://notchildrenscabinet.org/thanks' });
    expect(res.status).toBe(400);
  });

  // org_url and the redirect can change in one request, so the check has to
  // run against what the campaign will be, not what it was.
  it('allows a redirect to the org url being set in the same request', async () => {
    await callPatch({ org_url: 'https://geears.org', redirect_url: 'https://geears.org/thanks' });
    expect(mockUpdatePayload.value).toMatchObject({ redirect_url: 'https://geears.org/thanks' });
  });
});
