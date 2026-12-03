import { describe, it, expect, vi, beforeEach } from 'vitest';

const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const notFound = vi.fn(() => {
  throw new Error('NOT_FOUND');
});
vi.mock('next/navigation', () => ({ redirect, notFound }));

let user: { id: string } | null = { id: 'u1' };
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
}));

let campaign: Record<string, unknown> | null = { id: 'c1', creator_id: 'u1' };
vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: campaign }) }) }) }),
  }),
}));

let allowed = true;
vi.mock('@/lib/org-context', () => ({ canActForCampaign: async () => allowed }));

async function run(slug = 'child-care') {
  const { default: Page } = await import('../page');
  try {
    await Page({ params: Promise.resolve({ slug }) });
  } catch (e) {
    return (e as Error).message;
  }
  return 'NO_REDIRECT';
}

describe('/campaign/[slug]/manage', () => {
  beforeEach(() => {
    user = { id: 'u1' };
    campaign = { id: 'c1', creator_id: 'u1' };
    allowed = true;
  });

  it('sends an owner to the campaign hub', async () => {
    expect(await run()).toBe('REDIRECT:/campaign/child-care/analytics');
  });

  it('sends a signed-out visitor to log in, then back to the hub', async () => {
    user = null;
    expect(await run()).toBe(`REDIRECT:/login?redirectTo=${encodeURIComponent('/campaign/child-care/analytics')}`);
  });

  it('keeps the ownership check', async () => {
    allowed = false;
    expect(await run()).toBe('REDIRECT:/dashboard');
  });

  it('is not found for an unknown campaign', async () => {
    campaign = null;
    expect(await run()).toBe('NOT_FOUND');
  });
});
