import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetUser = vi.fn();
const ilike = vi.fn();
const maybeSingle = vi.fn();
const from = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mockGetUser } })),
}));
vi.mock('@/lib/supabase', () => ({ createAdminClient: vi.fn(() => ({ from })) }));
const limiter = vi.hoisted(() => ({ check: vi.fn((): { success: boolean; retryAfter?: number } => ({ success: true })) }));
vi.mock('@/lib/rate-limit', () => ({ profileLimiter: limiter, getClientIp: () => '1.1.1.1' }));

import { GET } from '../me/letter-details/route';

beforeEach(() => {
  vi.clearAllMocks();
  limiter.check.mockReturnValue({ success: true });
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn(() => chain);
  chain.ilike = ilike.mockImplementation(() => chain);
  chain.order = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.maybeSingle = maybeSingle;
  from.mockReturnValue(chain);
  maybeSingle.mockResolvedValue({ data: { advocate_name: 'Jane Doe', advocate_city: 'Reno', advocate_state: 'NV' } });
});

describe('GET /api/me/letter-details', () => {
  it('returns nothing and reads nothing when signed out', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const res = await GET(new Request('http://x/api/me/letter-details?email=victim@x.co'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(from).not.toHaveBeenCalled();
  });

  it('looks up only the session email and ignores any email parameter', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'Me@Example.com' } } });
    const res = await GET(new Request('http://x/api/me/letter-details?email=victim@x.co'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: 'Jane Doe', email: 'me@example.com', city: 'Reno', state: 'NV' });
    expect(from).toHaveBeenCalledWith('messages');
    expect(ilike).toHaveBeenCalledTimes(1);
    expect(ilike).toHaveBeenCalledWith('advocate_email', 'me@example.com');
    expect(JSON.stringify(ilike.mock.calls)).not.toContain('victim');
  });

  it('returns an empty object when there are no letters', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'me@example.com' } } });
    maybeSingle.mockResolvedValue({ data: null });
    const res = await GET(new Request('http://x/api/me/letter-details'));
    expect(await res.json()).toEqual({});
  });

  it('rate limits', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'me@example.com' } } });
    limiter.check.mockReturnValue({ success: false, retryAfter: 30 });
    const res = await GET(new Request('http://x/api/me/letter-details'));
    expect(res.status).toBe(429);
    expect(from).not.toHaveBeenCalled();
  });
});
