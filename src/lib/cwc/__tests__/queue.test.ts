import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  enqueueCwcDeliveries, processCwcSendQueue, setSendQueueClientFactory,
  setEnqueueComplianceGate, type SendQueueJob,
} from '../queue';
import type { GateOutcome } from '../compliance-gate';
import { CwcComplianceError } from '../content';
import { RatePermitBackpressureError } from '../rate-permit';
import type { CwcDelivery } from '../types';
import type { SendCwcOutcome } from '../send';

const FB = { source: 'campaign', evidence: 'campaign:federal' } as const;

const delivery: CwcDelivery = {
  chamber: 'senate',
  officeCode: 'SNY01',
  campaignId: 'campaign-1',
  constituent: {
    prefix: 'Ms.', firstName: 'Jane', lastName: 'Doe',
    address1: '350 5th Ave', city: 'New York', state: 'NY', zip: '10118-0110', email: 'jane@example.com',
  },
  message: {
    subject: 'Please support lowering insulin prices',
    topics: ['Health'],
    constituentMessage: 'As a nurse, I see insulin costs hurt my patients.',
  },
};

/** One delivery with a different letter in it. Two messages are the same
 *  logical message only when sender, campaign, and body all match, so tests
 *  that mean "a different message" have to change the body. */
function withBody(base: CwcDelivery, constituentMessage: string): CwcDelivery {
  return { ...base, message: { ...base.message, constituentMessage } };
}

function job(overrides: Partial<SendQueueJob> = {}): SendQueueJob {
  return {
    id: 1, message_key: 'u1:c1', office_code: 'SNY01', environment: 'test',
    chamber: 'senate', campaign_id: 'campaign-1', delivery,
    bill_level: 'none', status: 'leased', attempts: 1, max_attempts: 8,
    ...overrides,
  };
}

describe('cwc send queue', () => {
  let upserts: Array<{ rows: unknown[]; opts: unknown }>;
  let updates: Array<{ patch: Record<string, unknown>; id: unknown }>;
  let claimArgs: Record<string, unknown> | null;
  let claimed: SendQueueJob[];
  let selectiveClaim: { ids: unknown; status: unknown } | null;

  function emptyChain(): Record<string, unknown> {
    const chain: Record<string, unknown> = {};
    for (const m of ['eq', 'neq', 'in', 'is', 'gte', 'limit', 'order']) chain[m] = () => chain;
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
    return chain;
  }

  function fakeDb() {
    return {
      rpc: async (_fn: string, args: Record<string, unknown>) => {
        claimArgs = args;
        return { data: claimed, error: null };
      },
      from: () => ({
        // Existing-row lookup (enqueue), the reviewer-rejection lookup, the
        // duplicate lookup and the office pause list: every read finds nothing.
        select: () => emptyChain(),
        upsert: async (rows: unknown[], opts: unknown) => {
          upserts.push({ rows, opts });
          return { error: null, count: (rows as unknown[]).length };
        },
        update: (patch: Record<string, unknown>) => ({
          eq: async (_col: string, id: unknown) => {
            updates.push({ patch, id });
            return { error: null };
          },
          // selective claim chain: .in('id', ids).eq('status','queued').select(...)
          in: (_col: string, ids: unknown) => ({
            eq: (_c: string, status: unknown) => ({
              select: async () => {
                selectiveClaim = { ids, status };
                updates.push({ patch, id: ids });
                return { data: claimed, error: null };
              },
            }),
          }),
        }),
      }),
    } as unknown as ReturnType<typeof import('@/lib/supabase').createAdminClient>;
  }

  const gateOutcome = (decision: GateOutcome['decision']): GateOutcome => ({
    decision,
    verdict: {
      decision,
      reasons: [],
      categories: { fakeIdentity: false, threat: false, spam: false, gibberish: false, splitAbuse: false, jurisdiction: false, other: false },
      model: 'test-model',
      promptVersion: 'compliance-v1',
    },
  });
  let gateDecisions: Array<GateOutcome['decision']>;

  beforeEach(() => {
    upserts = [];
    updates = [];
    claimArgs = null;
    selectiveClaim = null;
    claimed = [];
    gateDecisions = [];
    setSendQueueClientFactory(fakeDb);
    // Content gate passes by default; individual tests override.
    setEnqueueComplianceGate(async () => {
      gateDecisions.push('pass');
      return gateOutcome('pass');
    });
  });
  afterEach(() => {
    setSendQueueClientFactory();
    setEnqueueComplianceGate();
  });

  describe('drainer compliance attestation', () => {
    it('every queue-drained send carries complianceGated (rows were screened at enqueue)', async () => {
      claimed = [job()];
      let seenOpts: Record<string, unknown> | null = null;
      await processCwcSendQueue({
        workerId: 'w1',
        environment: 'test',
        send: async (_d, o) => {
          seenOpts = o as unknown as Record<string, unknown>;
          return { sent: true, deliveryId: 'd1', retried: false, result: { ok: true, status: 201 } } as SendCwcOutcome;
        },
      });
      expect(seenOpts).not.toBeNull();
      expect((seenOpts as unknown as { complianceGated?: boolean }).complianceGated).toBe(true);
    });
  });

  describe('enqueueCwcDeliveries', () => {
    it('gates at the boundary: an unsendable item refuses the whole enqueue', async () => {
      await expect(
        enqueueCwcDeliveries(
          [{ delivery, messageKey: 'u1:c1', billLevel: 'state' as never }],
          'test',
        ),
      ).rejects.toThrow(CwcComplianceError);
      expect(upserts).toHaveLength(0);
    });

    it('upserts with ignoreDuplicates on the queue identity (idempotent re-enqueue)', async () => {
      const { enqueued } = await enqueueCwcDeliveries(
        [{ delivery, messageKey: 'u1:c1', billLevel: 'none', federalBasis: FB }],
        'test',
      );
      expect(enqueued).toBe(1);
      expect(upserts[0].opts).toMatchObject({
        onConflict: 'message_key,office_code,environment',
        ignoreDuplicates: true,
      });
      expect(upserts[0].rows[0]).toMatchObject({
        message_key: 'u1:c1', office_code: 'SNY01', environment: 'test',
        chamber: 'senate', bill_level: 'none', status: 'queued',
      });
    });

    it('screens ONCE per logical message, not per office', async () => {
      // Two copies of one letter (they differ only by salutation, as the real
      // drafter writes them) plus a second, different letter.
      const toWarner = withBody(delivery, 'Dear Senator Warner,\n\nAs a nurse, I see insulin costs hurt my patients.');
      const toKaine = { ...withBody(delivery, 'Dear Senator Kaine,\n\nAs a nurse, I see insulin costs hurt my patients.'), officeCode: 'SNY02' };
      const otherLetter = withBody(delivery, 'Dear Senator Warner,\n\nI am writing about the cost of childcare in my county.');
      await enqueueCwcDeliveries(
        [
          { delivery: toWarner, messageKey: 'u1:c1', billLevel: 'none', federalBasis: FB },
          { delivery: toKaine, messageKey: 'u1:c1', billLevel: 'none', federalBasis: FB },
          { delivery: otherLetter, messageKey: 'u2:c1', billLevel: 'none', federalBasis: FB },
        ],
        'test',
      );
      expect(gateDecisions).toHaveLength(2); // two logical messages, three rows
      expect(upserts[0].rows).toHaveLength(3);
    });

    it("a 'review' verdict enqueues the message's rows as HELD", async () => {
      setEnqueueComplianceGate(async () => gateOutcome('review'));
      const result = await enqueueCwcDeliveries(
        [
          { delivery, messageKey: 'u1:c1', billLevel: 'none', federalBasis: FB },
          { delivery: { ...delivery, officeCode: 'SNY02' }, messageKey: 'u1:c1', billLevel: 'none', federalBasis: FB },
        ],
        'test',
      );
      expect(result).toMatchObject({ enqueued: 0, held: 2, blockedKeys: [] });
      expect((upserts[0].rows as Array<{ status: string }>).every((r) => r.status === 'held')).toBe(true);
    });

    it("a 'block' verdict enqueues NOTHING for that message and reports the key", async () => {
      setEnqueueComplianceGate(async ({ messageKey }) =>
        gateOutcome(messageKey === 'bad:msg' ? 'block' : 'pass'),
      );
      const result = await enqueueCwcDeliveries(
        [
          { delivery: withBody(delivery, 'You will regret ignoring this.'), messageKey: 'bad:msg', billLevel: 'none', federalBasis: FB },
          {
            delivery: { ...withBody(delivery, 'As a nurse, I see insulin costs hurt my patients.'), officeCode: 'SNY02' },
            messageKey: 'ok:msg',
            billLevel: 'none',
            federalBasis: FB,
          },
        ],
        'test',
      );
      expect(result).toMatchObject({ enqueued: 1, held: 0, blockedKeys: ['bad:msg'] });
      expect(upserts[0].rows).toHaveLength(1);
      expect(upserts[0].rows[0]).toMatchObject({ message_key: 'ok:msg', status: 'queued' });
    });
  });

  describe('processCwcSendQueue', () => {
    const sent: SendCwcOutcome = { sent: true, deliveryId: 'x'.repeat(32), retried: false, result: { ok: true, status: 201 } };

    it('claims with worker/limit/lease and marks delivered jobs sent', async () => {
      claimed = [job()];
      const send = vi.fn(async () => sent);
      const summary = await processCwcSendQueue({ workerId: 'w1', environment: 'test', limit: 5, leaseSeconds: 60, send });
      expect(claimArgs).toEqual({ p_worker: 'w1', p_limit: 5, p_lease_seconds: 60 });
      expect(send).toHaveBeenCalledWith(delivery, expect.objectContaining({
        messageKey: 'u1:c1', environment: 'test', billLevel: 'none',
      }));
      expect(summary).toMatchObject({ claimed: 1, sent: 1 });
      expect(updates[0].patch).toMatchObject({ status: 'sent', leased_by: null, lease_expires_at: null });
    });

    it('retry-later re-queues with backoff and GIVES BACK the attempt', async () => {
      claimed = [job({ attempts: 3 })];
      const t0 = 1_000_000;
      const send = vi.fn(async (): Promise<SendCwcOutcome> => ({ sent: false, fallback: 'retry-later', reason: 'maintenance' }));
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send, now: () => t0 });
      expect(summary.deferred).toBe(1);
      expect(updates[0].patch).toMatchObject({ status: 'queued', attempts: 2, last_error: 'maintenance' });
      expect(new Date(updates[0].patch.run_after as string).getTime()).toBeGreaterThan(t0);
    });

    it('router: a letter that can move to the web form does; not-constituent is terminal', async () => {
      claimed = [job({ id: 1 }), job({ id: 2, message_key: 'u2:c1' })];
      const outcomes: SendCwcOutcome[] = [
        { sent: false, fallback: 'router', reason: 'not participating' },
        { sent: false, fallback: 'not-constituent', reason: 'state mismatch' },
      ];
      const send = vi.fn(async () => outcomes.shift()!);
      const reroute = vi.fn(async () => ({ ok: true as const, formUrl: 'recipe:X' }));
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send, reroute });
      expect(summary).toMatchObject({ routed: 1, refused: 1 });
      expect(updates.map((u) => u.patch.status)).toEqual(['routed', 'refused']);
      expect(updates[0].patch.last_error).toMatch(/^rerouted to web form/);
    });

    it("router with no other route FAILS the delivery, so it is never dropped silently", async () => {
      claimed = [job({ id: 1 })];
      const send = vi.fn(async (): Promise<SendCwcOutcome> => ({ sent: false, fallback: 'router', reason: 'not participating' }));
      const reroute = vi.fn(async () => ({ ok: false as const, reason: 'no contact form we can file for this office' }));
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send, reroute });
      expect(summary).toMatchObject({ routed: 0, failed: 1 });
      expect(updates[0].patch.status).toBe('failed');
      expect(updates[0].patch.last_error).toMatch(/no other route/);
      // The message row is told too (delivery truth), not left at "Sending".
      expect(updates.some((u) => u.patch.delivery_status === 'cwc_failed')).toBe(false); // job has no messageId in this fixture
    });

    it('compliance errors are terminal failures — retrying a bad payload is noise', async () => {
      claimed = [job()];
      const send = vi.fn(async () => { throw new CwcComplianceError(['bad']); });
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send });
      expect(summary.failed).toBe(1);
      expect(updates[0].patch.status).toBe('failed');
    });

    it('backpressure re-queues at the allocator-hinted time, attempt given back', async () => {
      claimed = [job({ attempts: 2 })];
      const t0 = 500_000;
      const send = vi.fn(async () => { throw new RatePermitBackpressureError('cwc:senate:test', 45_000); });
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send, now: () => t0 });
      expect(summary.deferred).toBe(1);
      expect(updates[0].patch).toMatchObject({ status: 'queued', attempts: 1 });
      expect(new Date(updates[0].patch.run_after as string).getTime()).toBe(t0 + 45_000);
    });

    it("an endpoint REJECTION (400/401/403) is terminal 'failed', never 'sent'", async () => {
      claimed = [job()];
      const send = vi.fn(async (): Promise<SendCwcOutcome> => ({
        sent: false, fallback: 'rejected', reason: 'CWC endpoint rejected the message (HTTP 401)', result: { ok: false, status: 401 },
      }));
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send });
      expect(summary).toMatchObject({ failed: 1, sent: 0 });
      expect(updates[0].patch).toMatchObject({ status: 'failed', last_error: expect.stringContaining('HTTP 401') });
    });

    it('a retry-later with a hinted delay (maintenance window end) parks the row until then', async () => {
      claimed = [job({ attempts: 1 })];
      const t0 = 1_000_000;
      const send = vi.fn(async (): Promise<SendCwcOutcome> => ({ sent: false, fallback: 'retry-later', reason: 'window', retryAfterMs: 4 * 60 * 60_000 }));
      await processCwcSendQueue({ workerId: 'w', environment: 'test', send, now: () => t0 });
      expect(new Date(updates[0].patch.run_after as string).getTime()).toBe(t0 + 4 * 60 * 60_000);
      expect(updates[0].patch.attempts).toBe(0);
    });

    it("never sends a row enqueued for another environment — parks it 'held'", async () => {
      claimed = [job({ environment: 'test' })];
      const send = vi.fn(async () => sent);
      const summary = await processCwcSendQueue({ workerId: 'w', environment: 'production', send });
      expect(send).not.toHaveBeenCalled();
      expect(summary.refused).toBe(1);
      expect(updates[0].patch).toMatchObject({ status: 'held', last_error: expect.stringContaining('environment mismatch') });
    });

    it('selective drain claims ONLY the given ids that are still queued, bypassing FIFO', async () => {
      claimed = [job({ id: 7, attempts: 0 })];
      const send = vi.fn(async () => sent);
      const summary = await processCwcSendQueue({ workerId: 'admin:jared', environment: 'test', send, ids: [7] });
      expect(claimArgs).toBeNull(); // the FIFO rpc was not used
      expect(selectiveClaim).toEqual({ ids: [7], status: 'queued' });
      expect(updates[0].patch).toMatchObject({ status: 'leased', leased_by: 'admin:jared' });
      expect(send).toHaveBeenCalledWith(delivery, expect.objectContaining({ complianceGated: true }));
      expect(summary).toMatchObject({ claimed: 1, sent: 1 });
      expect(updates.at(-1)!.patch).toMatchObject({ status: 'sent' });
      await expect(processCwcSendQueue({ workerId: 'w', environment: 'test', send, ids: [] })).rejects.toThrow(/1–20/);
    });

    it('transient errors back off until the budget is spent, then fail', async () => {
      claimed = [job({ attempts: 2 })];
      const send = vi.fn(async () => { throw new Error('ECONNRESET'); });
      let summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send, now: () => 0 });
      expect(summary.deferred).toBe(1);
      expect(updates[0].patch.status).toBe('queued');
      // 2nd attempt backoff = 2^1 * 60s
      expect(new Date(updates[0].patch.run_after as string).getTime()).toBe(2 * 60_000);

      updates = [];
      claimed = [job({ attempts: 8 })]; // final attempt
      summary = await processCwcSendQueue({ workerId: 'w', environment: 'test', send, now: () => 0 });
      expect(summary.failed).toBe(1);
      expect(updates[0].patch.status).toBe('failed');
    });
  });
});
