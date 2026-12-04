import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * The canary's dry run round-trips the queue tables. It must write only HELD
 * rows in the TEST environment, delete them, and never enqueue, screen or
 * notify anything.
 */
const ops: Array<{ table: string; op: string; row?: Record<string, unknown> }> = [];
let queueError: { code: string; message: string } | null = null;

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        ops.push({ table, op: 'insert', row });
        if (table === 'messages') return { select: () => ({ single: async () => ({ data: { id: 'probe-1' }, error: null }) }) };
        return Promise.resolve({ error: queueError });
      },
      delete: () => {
        const chain = { eq: () => chain, then: (r: (v: unknown) => void) => { ops.push({ table, op: 'delete' }); r({ error: null }); } };
        return chain;
      },
    }),
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
const mockEnqueue = vi.fn();
vi.mock('@/lib/cwc', () => ({ enqueueCwcDeliveries: (...a: unknown[]) => mockEnqueue(...a) }));
vi.mock('@/lib/usage-quota', () => ({
  resolveUsageIdentity: async () => ({ userId: null, ipHash: 'h' }),
  enforceOfficeSendQuota: async () => ({ allowed: true, remaining: 3 }),
  enforceDailyQuota: async () => ({ allowed: true, remaining: 9 }),
  hashIp: (ip: string) => ip,
}));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstile: async () => true }));
vi.mock('@/lib/env', () => ({ env: () => ({}) }));

const body = {
  dry_run: true,
  advocate_name: 'Canary Person', advocate_city: 'Reno', advocate_state: 'NV',
  legislator_name: 'Canary Target', legislator_party: 'Nonpartisan',
  issue_area: 'Housing', issue_subtopic: 'Land use and zoning',
  message_body: 'Daily check that this payload shape still inserts. The row is deleted immediately.',
  delivery_method: 'email', delivery_status: 'email_opened',
  legislator_id: 'C000127', legislator_level: 'federal', legislator_chamber: 'senate',
  cwc: { prefix: 'Ms.', street: '100 Canary Way', zip: '89501', email: 'canary@example.com', subject: 'Daily canary check', senate_class: 1 },
};
const post = async (b: unknown) => {
  const { POST } = await import('../track-send/route');
  const res = await POST(new NextRequest('http://localhost/api/track-send', {
    method: 'POST', body: JSON.stringify(b),
    headers: { 'Content-Type': 'application/json', 'x-canary-secret': 'sekrit', 'x-forwarded-for': '10.7.0.1' },
  }));
  return res.json();
};

beforeEach(() => { ops.length = 0; queueError = null; mockEnqueue.mockReset(); process.env.CANARY_SECRET = 'sekrit'; });
afterEach(() => { delete process.env.CANARY_SECRET; });

describe('canary dry run: queue round trip', () => {
  it('writes held TEST rows to both queues, deletes them, and enqueues nothing', async () => {
    const json = await post(body);
    expect(json).toMatchObject({ ok: true, dryRun: true, queueInsertOk: true });
    const cwc = ops.find((o) => o.table === 'cwc_send_queue' && o.op === 'insert')!;
    expect(cwc.row).toMatchObject({ environment: 'test', status: 'held', office_code: 'SNV01' });
    expect(String(cwc.row!.message_key)).toMatch(/^canary:/);
    const web = ops.find((o) => o.table === 'webform_send_queue' && o.op === 'insert')!;
    expect(web.row).toMatchObject({ status: 'held' });
    for (const t of ['messages', 'cwc_send_queue', 'webform_send_queue']) {
      expect(ops.some((o) => o.table === t && o.op === 'delete'), t).toBe(true);
    }
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it('builds a House row without a webform row', async () => {
    const json = await post({ ...body, legislator_chamber: 'house', advocate_district: '2', cwc: { ...body.cwc, senate_class: undefined } });
    expect(json.queueInsertOk).toBe(true);
    expect(ops.find((o) => o.table === 'cwc_send_queue' && o.op === 'insert')!.row).toMatchObject({ office_code: 'HNV02' });
    expect(ops.some((o) => o.table === 'webform_send_queue')).toBe(false);
  });

  it('fails the check, not silently, when the database refuses the queue row', async () => {
    queueError = { code: '23514', message: 'violates check constraint' };
    const json = await post(body);
    expect(json.ok).toBe(false);
    expect(json.queueInsertError).toMatch(/23514/);
  });

  it('a payload with no cwc block behaves as before (messages round trip only)', async () => {
    const { cwc: _omit, ...plain } = body;
    void _omit;
    const json = await post(plain);
    expect(json.ok).toBe(true);
    expect(json.queueInsertOk).toBeUndefined();
    expect(ops.some((o) => o.table === 'cwc_send_queue')).toBe(false);
  });
});
