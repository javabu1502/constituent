import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockInsert = vi.fn();

vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      if (table === 'campaigns') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { status: 'active' } }) }) }) };
      }
      return { insert: table === 'messages' ? mockInsert : vi.fn() };
    }),
  })),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } })),
}));
vi.mock('@/lib/usage-quota', () => ({
  resolveUsageIdentity: vi.fn(async () => ({ userId: null, ipHash: 'h' })),
  enforceOfficeSendQuota: async () => ({ allowed: true, remaining: 3 }),
  enforceDailyQuota: async () => ({ allowed: true, remaining: 50 }),
  hashIp: (ip: string) => `hash:${ip}`,
}));
vi.mock('@/lib/cwc', () => ({ enqueueCwcDeliveries: vi.fn() }));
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
});
