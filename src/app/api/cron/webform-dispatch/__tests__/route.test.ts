import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

let orExpr = '';
let waiting = 0;
vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        or: (expr: string) => { orExpr = expr; return Promise.resolve({ count: waiting, error: null }); },
      }),
    }),
  }),
}));

const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

beforeEach(() => {
  process.env.CRON_SECRET = 's';
  process.env.WEBFORM_DELIVERY_ENABLED = 'true';
  process.env.GITHUB_DISPATCH_TOKEN = 't';
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  waiting = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CRON_SECRET;
  delete process.env.WEBFORM_DELIVERY_ENABLED;
  delete process.env.GITHUB_DISPATCH_TOKEN;
});

const call = async () => {
  const { GET } = await import('../route');
  return (await GET(new NextRequest('http://localhost/api/cron/webform-dispatch', { headers: { authorization: 'Bearer s' } }))).json();
};

describe('webform-dispatch cron', () => {
  it('counts a row whose worker died (expired lease) as work waiting, not only queued rows', async () => {
    waiting = 1;
    await call();
    expect(orExpr).toContain('status.eq.queued');
    expect(orExpr).toContain('status.eq.leased,lease_expires_at.lt.');
  });

  it('wakes the worker when something is waiting, and not otherwise', async () => {
    waiting = 0;
    expect(await call()).toMatchObject({ waiting: 0, dispatched: false });
    expect(fetchMock).not.toHaveBeenCalled();
    waiting = 2;
    expect(await call()).toMatchObject({ waiting: 2, dispatched: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
