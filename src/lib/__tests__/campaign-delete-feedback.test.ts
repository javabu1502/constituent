import { describe, it, expect, vi, beforeEach } from 'vitest';
import { query, tables } from './fake-db';
import { afterDeleteAction, deleteDialogView, SLOW_DELETE_NOTE } from '@/lib/delete-campaign-flow';

const revalidatePath = vi.fn();
const revalidateTag = vi.fn();
vi.mock('next/cache', () => ({
  unstable_cache: (fn: unknown) => fn,
  revalidatePath: (...a: unknown[]) => revalidatePath(...a),
  revalidateTag: (...a: unknown[]) => revalidateTag(...a),
}));

let deleteError: unknown = null;
let signedIn: { id: string } | null = { id: 'owner' };
vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      const q = query(t) as Record<string, unknown>;
      q.delete = () => ({ eq: async () => ({ error: deleteError }) });
      return q;
    },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn } }) } }),
}));
vi.mock('@/lib/org-context', () => ({ canActForCampaign: async () => true, resolveOrgContext: async () => ({ orgUserId: 'owner' }) }));

const call = async () => {
  const { DELETE } = await import('@/app/api/campaigns/[slug]/route');
  const { NextRequest } = await import('next/server');
  return DELETE(new NextRequest('http://x/api/campaigns/ab1', { method: 'DELETE' }), { params: Promise.resolve({ slug: 'ab1' }) });
};

beforeEach(() => {
  revalidatePath.mockClear();
  revalidateTag.mockClear();
  deleteError = null;
  signedIn = { id: 'owner' };
  tables.campaigns = [{ id: 'c1', slug: 'ab1', creator_id: 'owner', org_user_id: 'owner' }];
});

describe('DELETE /api/campaigns/[slug] revalidation', () => {
  it('drops the dashboard, hubs, actions lists, embed and counts after a delete', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const paths = revalidatePath.mock.calls.map((c) => c[0]);
    expect(paths).toEqual(expect.arrayContaining(['/dashboard', '/campaign/[slug]', '/embed/[slug]', '/org/[slug]/actions']));
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard', 'layout');
    expect(revalidateTag).toHaveBeenCalledWith('campaign-counts');
  });

  it('revalidates nothing when the delete failed', async () => {
    deleteError = { message: 'boom' };
    const res = await call();
    expect(res.status).toBe(500);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it('revalidates nothing for a signed-out caller', async () => {
    signedIn = null;
    expect((await call()).status).toBe(401);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('delete dialog states', () => {
  it('shows Deleting... and disables both buttons while it runs', () => {
    const v = deleteDialogView({ deleting: true, slow: false });
    expect(v.deleteLabel).toBe('Deleting...');
    expect(v.deleteDisabled).toBe(true);
    expect(v.cancelDisabled).toBe(true);
    expect(v.note).toBeNull();
  });
  it('adds the slow line only after the delay', () => {
    expect(deleteDialogView({ deleting: true, slow: true }).note).toBe(SLOW_DELETE_NOTE);
    expect(deleteDialogView({ deleting: false, slow: true }).note).toBeNull();
  });
  it('is idle by default', () => {
    const v = deleteDialogView({ deleting: false, slow: false });
    expect(v).toMatchObject({ deleteLabel: 'Delete', deleteDisabled: false, cancelDisabled: false });
  });
  it('refreshes on the dashboard and replaces to it everywhere else', () => {
    expect(afterDeleteAction('/dashboard')).toBe('refresh');
    expect(afterDeleteAction('/campaign/ab1/manage')).toBe('replace-dashboard');
    expect(afterDeleteAction(null)).toBe('replace-dashboard');
  });
});
