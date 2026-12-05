import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockInsert = vi.fn();
const mockUpdate = vi.fn();
const mockEnqueue = vi.fn();
let campRow: Record<string, unknown> = { status: 'active', is_official: false, campaign_type: 'advocacy', target_level: 'federal', bill_level: 'federal', bill_congress: 119, bill_type: 'hr', bill_number: 1, slug: 'x', direction: 'support', headline: 'H' };
let existingRow: { id: string; delivery_status: string } | null = null;
let signedInId: string | null = null;

vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      if (table === 'campaigns') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: campRow }) }) }) };
      }
      if (table === 'messages') {
        // The lookup chain used by the same-sender check ends in maybeSingle.
        const lookup: Record<string, unknown> = {};
        for (const m of ['eq', 'is', 'gte', 'order', 'limit', 'select']) lookup[m] = () => lookup;
        lookup.maybeSingle = async () => ({ data: existingRow });
        return {
          insert: mockInsert,
          select: () => lookup,
          update: (patch: unknown) => { mockUpdate(patch); return { eq: async () => ({ error: null }) }; },
        };
      }
      return { insert: vi.fn() };
    }),
  })),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: signedInId ? { id: signedInId } : null } }) } })),
}));
vi.mock('@/lib/usage-quota', () => ({
  resolveUsageIdentity: vi.fn(async () => ({ userId: null, ipHash: 'h' })),
  enforceOfficeSendQuota: async () => ({ allowed: true, remaining: 3 }),
  enforceDailyQuota: async () => ({ allowed: true, remaining: 50 }),
  hashIp: (ip: string) => `hash:${ip}`,
}));
vi.mock('@/lib/cwc', () => ({ enqueueCwcDeliveries: (...a: unknown[]) => mockEnqueue(...a) }));
vi.mock('@/lib/cwc/router-basis', () => ({ routerFederalBasis: async () => null }));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstile: async () => true }));
vi.mock('@/lib/env', () => ({
  env: () => ({
    ANTHROPIC_API_KEY: 'k', CLAUDE_MODEL: 'm', CONGRESS_API_KEY: 'k', SUPABASE_SECRET_KEY: 'k',
    NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'a',
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: 'g',
  }),
}));

const CAMPAIGN = '3f9c1a2e-8b4d-4e5f-9a6b-7c8d9e0f1a2b';
const base = {
  advocate_name: 'Sample Person',
  advocate_city: 'Exampleville',
  advocate_state: 'CA',
  legislator_name: 'Official Example',
  legislator_id: 'S000000',
  legislator_party: 'D',
  legislator_level: 'federal',
  legislator_chamber: 'senate',
  issue_area: 'Environment',
  issue_subtopic: 'Parks',
  message_body: 'Invented letter text for the test.',
  delivery_method: 'email' as const,
  delivery_status: 'sent' as const,
};

let ipN = 0;
async function send(extra: Record<string, unknown>) {
  const { POST } = await import('../track-send/route');
  ipN += 1;
  return POST(new NextRequest('http://localhost/api/track-send', {
    method: 'POST',
    body: JSON.stringify({ ...base, ...extra }),
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.7.0.${ipN}` },
  }));
}

describe('track-send share_with_org', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    campRow = { status: 'active', is_official: false, campaign_type: 'advocacy', target_level: 'federal', bill_level: 'federal', bill_congress: 119, bill_type: 'hr', bill_number: 1, slug: 'x', direction: 'support', headline: 'H' };
    existingRow = null;
    signedInId = null;
    process.env.TURNSTILE_SECRET_KEY = '';
    mockInsert.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'm1' }, error: null }) }) });
  });

  it('default is not shared: a campaign send with no flag stores false and no letter text', async () => {
    expect((await send({ campaign_id: CAMPAIGN })).status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect(row.share_with_org).toBe(false);
    expect(row.message_body).toBe('');
  });

  it('opt-out stores false and no letter text', async () => {
    expect((await send({ campaign_id: CAMPAIGN, share_with_org: false })).status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect(row.share_with_org).toBe(false);
    expect(row.message_body).toBe('');
  });

  it('shared send stores true and the letter text', async () => {
    expect((await send({ campaign_id: CAMPAIGN, share_with_org: true })).status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect(row.share_with_org).toBe(true);
    expect(row.message_body).toBe(base.message_body);
  });

  it('a send with no campaign never carries the flag, even if the client sends it', async () => {
    expect((await send({ share_with_org: true })).status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect('share_with_org' in row).toBe(false);
    expect(row.message_body).toBe('');
  });

  it('missing column: retries without the flag and without the letter text, and still succeeds', async () => {
    mockInsert
      .mockReturnValueOnce({ select: () => ({ single: async () => ({ data: null, error: { message: "Could not find the 'share_with_org' column of 'messages' in the schema cache" } }) }) })
      .mockReturnValueOnce({ select: () => ({ single: async () => ({ data: { id: 'm2' }, error: null }) }) });
    const res = await send({ campaign_id: CAMPAIGN, share_with_org: true });
    expect(res.status).toBe(200);
    expect(mockInsert).toHaveBeenCalledTimes(2);
    const retried = mockInsert.mock.calls[1][0];
    expect('share_with_org' in retried).toBe(false);
    expect(retried.message_body).toBe('');
  });

  it('a forged flag on an official campaign is stored false with no letter text', async () => {
    campRow = { status: 'active', is_official: true, campaign_type: 'advocacy', target_level: 'federal', bill_level: 'federal', bill_congress: 119, bill_type: 'hr', bill_number: 1, slug: 'x', direction: 'support', headline: 'H' };
    expect((await send({ campaign_id: CAMPAIGN, share_with_org: true })).status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect('share_with_org' in row).toBe(false);
    expect(row.message_body).toBe('');
  });

  it('a forged flag on a story campaign is not stored', async () => {
    campRow = { status: 'active', is_official: false, campaign_type: 'storytelling' };
    expect((await send({ campaign_id: CAMPAIGN, share_with_org: true })).status).toBe(200);
    expect('share_with_org' in mockInsert.mock.calls[0][0]).toBe(false);
  });

  it('signed-in opt-out keeps the text for their own dashboard, flag false', async () => {
    signedInId = '550e8400-e29b-41d4-a716-446655440000';
    expect((await send({ campaign_id: CAMPAIGN, share_with_org: false, user_id: signedInId })).status).toBe(200);
    const row = mockInsert.mock.calls[0][0];
    expect(row.share_with_org).toBe(false);
    expect(row.message_body).toBe(base.message_body);
  });

  it('dedupe: an opt-out on a reused row sets it back to not shared and clears the text', async () => {
    existingRow = { id: 'old', delivery_status: 'initiated' };
    expect((await send({ campaign_id: CAMPAIGN, advocate_email: 'sample@example.org', share_with_org: false })).status).toBe(200);
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith({ share_with_org: false, message_body: '' });
  });

  it('dedupe: a shared request never flips a reused row to shared', async () => {
    existingRow = { id: 'old', delivery_status: 'initiated' };
    await send({ campaign_id: CAMPAIGN, advocate_email: 'sample@example.org', share_with_org: true });
    for (const call of mockUpdate.mock.calls) expect(call[0]).not.toHaveProperty('share_with_org', true);
  });

  it('retry path makes exactly one queue call', async () => {
    process.env.CWC_DELIVERY_ENABLED = 'true';
    mockEnqueue.mockResolvedValue({ enqueued: 1, held: 0, blockedKeys: [], existing: [], notFederalKeys: [] });
    mockInsert
      .mockReturnValueOnce({ select: () => ({ single: async () => ({ data: null, error: { message: "Could not find the 'share_with_org' column" } }) }) })
      .mockReturnValueOnce({ select: () => ({ single: async () => ({ data: { id: 'm2' }, error: null }) }) });
    const res = await send({
      campaign_id: CAMPAIGN,
      share_with_org: true,
      delivery_method: 'cwc',
      delivery_status: 'cwc_submitted',
      federal_basis: { source: 'router', evidence: 'rule:bill' },
      cwc: { prefix: 'Mr.', street: '1 Main St', zip: '95814', email: 'sample@example.org', subject: 'Please act on parks', senate_class: 1 },
    });
    expect(res.status).toBe(200);
    expect(mockInsert).toHaveBeenCalledTimes(2);
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    delete process.env.CWC_DELIVERY_ENABLED;
  });
});
