import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { memDb } from '@/lib/cwc/__tests__/mem-db';
import { setSendQueueClientFactory } from '@/lib/cwc/queue';

let mem = memDb();
vi.mock('@/lib/supabase', () => ({ createAdminClient: () => mem.db }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) } }),
}));
vi.mock('@/lib/admin-auth', () => ({ isAdmin: () => true }));

const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  process.env.GITHUB_DISPATCH_TOKEN = 't';
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GITHUB_DISPATCH_TOKEN;
  setSendQueueClientFactory();
});

const patch = async (body: unknown) => {
  const { PATCH } = await import('../route');
  const res = await PATCH(new NextRequest('http://localhost/api/admin/compliance', { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
  return { status: res.status, data: await res.json() };
};

describe('admin compliance release of a held WEB-FORM letter (used to answer 409)', () => {
  it('approving a screener verdict whose letter is in the web-form queue releases it', async () => {
    mem = memDb({
      message_compliance: [{ id: 'v1', message_key: 'k1', decision: 'review', reviewed_at: null }],
      webform_send_queue: [{ id: 3, message_key: 'k1', official_id: 'W1', status: 'held', message: { messageId: 'm1' } }],
      messages: [{ id: 'm1', delivery_status: 'webform_held' }],
    });
    setSendQueueClientFactory(() => mem.db);
    const { status, data } = await patch({ complianceId: 'v1', action: 'approve' });
    expect(status).toBe(200);
    expect(data.releasedRows).toBe(1);
    expect(mem.tables.webform_send_queue[0].status).toBe('queued');
    expect(mem.tables.messages[0].delivery_status).toBe('webform_submitted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a held web-form letter with no recorded verdict is releasable by its webform- id', async () => {
    mem = memDb({
      webform_send_queue: [{ id: 3, message_key: 'k1', official_id: 'W1', status: 'held', message: {} }],
    });
    setSendQueueClientFactory(() => mem.db);
    const { status, data } = await patch({ complianceId: 'webform-3', action: 'approve' });
    expect(status).toBe(200);
    expect(data.released).toBe(1);
    expect(mem.tables.webform_send_queue[0].status).toBe('queued');
    expect(mem.tables.message_compliance[0]).toMatchObject({ review_decision: 'approved' });
  });

  it('still answers 409 when there is genuinely nothing held to release', async () => {
    mem = memDb({ message_compliance: [{ id: 'v1', message_key: 'k1', decision: 'review', reviewed_at: null }] });
    setSendQueueClientFactory(() => mem.db);
    expect((await patch({ complianceId: 'v1', action: 'approve' })).status).toBe(409);
  });
});
