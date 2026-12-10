import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * A teammate saving the organization's settings. Maia at WECA, 2026-12-08:
 * her own profile is a personal one, and the save wrote the organization's
 * name and logo onto it instead of onto the organization.
 */

const updates: Array<{ patch: Record<string, unknown>; filters: Record<string, unknown> }> = [];
const ctx = { orgUserId: 'org-1', role: 'member', onTeam: true };

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'maia' } } }) } })),
}));
vi.mock('@/lib/org-context', () => ({ resolveOrgContext: async () => ctx }));
vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({
    from: () => ({
      update: (patch: Record<string, unknown>) => {
        const filters: Record<string, unknown> = {};
        const q = {
          eq: (col: string, val: unknown) => { filters[col] = val; return q; },
          select: () => q,
          single: async () => { updates.push({ patch, filters }); return { data: { ...patch, user_id: filters.user_id }, error: null }; },
        };
        return q;
      },
    }),
  }),
}));
vi.mock('@/lib/rate-limit', () => ({
  profileLimiter: { check: () => ({ success: true }) },
  getClientIp: () => '127.0.0.1',
}));

const patch = async (body: unknown) => {
  const { PATCH } = await import('../profile/route');
  return PATCH(new NextRequest('http://localhost/api/profile', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
};

beforeEach(() => {
  updates.length = 0;
  ctx.orgUserId = 'org-1';
  ctx.onTeam = true;
});

describe('PATCH /api/profile from a teammate', () => {
  it('saves the organization\'s settings to the organization, not to the teammate', async () => {
    const res = await patch({ org_name: 'Wisconsin Early Childhood Association', brand_color: '#166534' });
    expect(res.status).toBe(200);
    expect(updates).toHaveLength(1);
    expect(updates[0].filters).toMatchObject({ user_id: 'org-1', account_type: 'organization' });
    expect(updates[0].patch).toEqual({ org_name: 'Wisconsin Early Childhood Association', brand_color: '#166534' });
  });

  it('keeps the teammate\'s own address on their own profile', async () => {
    await patch({ org_name: 'WECA', city: 'Madison' });
    expect(updates.find((u) => u.filters.user_id === 'org-1')?.patch).toEqual({ org_name: 'WECA' });
    expect(updates.find((u) => u.filters.user_id === 'maia')?.patch).toEqual({ city: 'Madison' });
  });

  it('an organization\'s own account still saves to itself', async () => {
    ctx.orgUserId = 'maia';
    ctx.onTeam = false;
    await patch({ org_name: 'My Org' });
    expect(updates).toHaveLength(1);
    expect(updates[0].filters.user_id).toBe('maia');
  });
});
