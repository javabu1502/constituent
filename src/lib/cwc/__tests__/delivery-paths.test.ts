import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  enqueueCwcDeliveries, resolveHeldMessage, processCwcSendQueue,
  setSendQueueClientFactory, setEnqueueComplianceGate,
} from '../queue';
import { enqueueWebformDelivery, setWebformQueueClientFactory, setWebformGate } from '@/lib/webform/queue';
import { rerouteToWebform } from '@/lib/webform/reroute';
import { setRecipeResults, resetRecipeCache } from '@/lib/webform/recipe-eligibility';
import { findSenators } from '@/lib/legislators';
import { resolveOfficeCode } from '../offices';
import { setCwcNotifiers } from '../notify';
import type { GateOutcome } from '../compliance-gate';
import type { CwcDelivery } from '../types';
import { memDb } from './mem-db';

/**
 * The delivery paths that used to lose a letter quietly: a resend after a
 * refusal, a held web-form letter that could not be released, and a CWC row
 * parked as "routed". Nothing here touches the network: the database is an
 * in-memory fake and fetch is stubbed.
 */

const FB = { source: 'campaign', evidence: 'campaign:federal' } as const;
const delivery: CwcDelivery = {
  federalBasis: FB,
  chamber: 'senate',
  officeCode: 'SNY01',
  campaignId: 'campaign-1',
  messageId: 'msg-1',
  constituent: {
    prefix: 'Ms.', firstName: 'Jane', lastName: 'Doe',
    address1: '350 5th Ave', city: 'New York', state: 'NY', zip: '10118', email: 'jane@example.com',
  },
  message: { subject: 'Insulin prices', topics: ['Health'], constituentMessage: 'As a nurse, I see insulin costs hurt my patients.' },
};
const gate = (decision: GateOutcome['decision']) => async (): Promise<GateOutcome> => ({
  decision,
  verdict: { decision, reasons: [], categories: { fakeIdentity: false, threat: false, spam: false, gibberish: false, splitAbuse: false, jurisdiction: false, other: false }, model: 'm', promptVersion: 'v' },
});
const item = { delivery, messageKey: 'k1', billLevel: 'none' as const, federalBasis: FB };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  process.env.GITHUB_DISPATCH_TOKEN = 'test-token';
  setCwcNotifiers({ admin: async () => {}, constituent: async () => 'skipped' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GITHUB_DISPATCH_TOKEN;
  delete process.env.WEBFORM_DELIVERY_ENABLED;
  setSendQueueClientFactory();
  setEnqueueComplianceGate();
  setWebformQueueClientFactory();
  setWebformGate();
  setCwcNotifiers();
  resetRecipeCache();
});

describe('CWC resend', () => {
  it('gives a refused letter a NEW attempt with the corrected address, and resets the message status', async () => {
    const m = memDb({
      cwc_send_queue: [{ id: 5, message_key: 'k1', office_code: 'SNY01', environment: 'production', status: 'refused', attempts: 1, last_error: 'verification failed', delivery }],
      messages: [{ id: 'msg-1', delivery_status: 'cwc_refused' }],
    });
    setSendQueueClientFactory(() => m.db);
    setEnqueueComplianceGate(gate('pass'));
    const fixed = { ...delivery, constituent: { ...delivery.constituent, address1: '350 Fifth Avenue' } };
    const r = await enqueueCwcDeliveries([{ ...item, delivery: fixed }], 'production');
    expect(r.existing).toEqual([{ messageKey: 'k1', officeCode: 'SNY01', outcome: 'requeued' }]);
    expect(r.enqueued).toBe(1);
    const row = m.tables.cwc_send_queue[0];
    expect(row).toMatchObject({ status: 'queued', attempts: 0, last_error: null });
    expect((row.delivery as CwcDelivery).constituent.address1).toBe('350 Fifth Avenue');
    expect(m.tables.messages[0].delivery_status).toBe('cwc_submitted');
    expect(m.upserts).toHaveLength(0);
  });

  it('a failed letter is retried the same way', async () => {
    const m = memDb({ cwc_send_queue: [{ id: 5, message_key: 'k1', office_code: 'SNY01', environment: 'production', status: 'failed', attempts: 8, delivery }] });
    setSendQueueClientFactory(() => m.db);
    setEnqueueComplianceGate(gate('pass'));
    const r = await enqueueCwcDeliveries([item], 'production');
    expect(r.existing[0].outcome).toBe('requeued');
    expect(m.tables.cwc_send_queue[0]).toMatchObject({ status: 'queued', attempts: 0 });
  });

  it('a delivered letter is reported as delivered: no new row, no second screen, status untouched', async () => {
    const m = memDb({
      cwc_send_queue: [{ id: 5, message_key: 'k1', office_code: 'SNY01', environment: 'production', status: 'sent', delivery }],
      messages: [{ id: 'msg-1', delivery_status: 'cwc_delivered' }],
    });
    setSendQueueClientFactory(() => m.db);
    const screen = vi.fn(gate('block'));
    setEnqueueComplianceGate(screen);
    const r = await enqueueCwcDeliveries([item], 'production');
    expect(r).toMatchObject({ enqueued: 0, held: 0, blockedKeys: [], existing: [{ outcome: 'already_delivered' }] });
    expect(screen).not.toHaveBeenCalled();
    expect(m.tables.messages[0].delivery_status).toBe('cwc_delivered');
  });

  it.each(['queued', 'leased', 'held', 'routed'])('a %s letter is reported as already in progress', async (status) => {
    const m = memDb({ cwc_send_queue: [{ id: 5, message_key: 'k1', office_code: 'SNY01', environment: 'production', status, delivery }] });
    setSendQueueClientFactory(() => m.db);
    setEnqueueComplianceGate(gate('pass'));
    const r = await enqueueCwcDeliveries([item], 'production');
    expect(r.existing[0].outcome).toBe('already_in_progress');
    expect(r.enqueued).toBe(0);
    expect(m.tables.cwc_send_queue[0].status).toBe(status);
  });

  it('never requeues a letter a reviewer rejected', async () => {
    const m = memDb({
      cwc_send_queue: [{ id: 5, message_key: 'k1', office_code: 'SNY01', environment: 'production', status: 'refused', delivery }],
      message_compliance: [{ message_key: 'k1', review_decision: 'rejected' }],
    });
    setSendQueueClientFactory(() => m.db);
    setEnqueueComplianceGate(gate('pass'));
    const r = await enqueueCwcDeliveries([item], 'production');
    expect(r.blockedKeys).toEqual(['k1']);
    expect(m.tables.cwc_send_queue[0].status).toBe('refused');
  });

  it('a brand new letter still upserts once', async () => {
    const m = memDb();
    setSendQueueClientFactory(() => m.db);
    setEnqueueComplianceGate(gate('pass'));
    const r = await enqueueCwcDeliveries([item], 'production');
    expect(r).toMatchObject({ enqueued: 1, existing: [] });
    expect(m.upserts).toHaveLength(1);
  });
});

describe('web-form resend', () => {
  const wf = {
    federalBasis: FB, messageKey: 'k1', messageId: 'msg-1', officialId: 'W000779', officialName: 'Ron Wyden', formUrl: 'recipe:W000779',
    constituent: { prefix: 'Mr.', firstName: 'J', lastName: 'B', email: 'j@x.org', street: '1 Main', city: 'Portland', state: 'OR', zip: '97201' },
    message: { subject: 'Hi', body: 'Please act on housing costs.', topic: 'Housing' },
  };
  const seed = (status: string) => memDb({
    webform_send_queue: [{ id: 3, message_key: 'k1', official_id: 'W000779', status, attempts: 3, last_error: 'timeout', constituent: {}, message: {} }],
    messages: [{ id: 'msg-1', delivery_status: 'webform_failed' }],
  });

  it('requeues a failed letter and wakes the worker', async () => {
    const m = seed('failed');
    setWebformQueueClientFactory(() => m.db);
    setWebformGate(gate('pass'));
    expect(await enqueueWebformDelivery(wf)).toEqual({ status: 'queued' });
    expect(m.tables.webform_send_queue[0]).toMatchObject({ status: 'queued', attempts: 0, last_error: null });
    expect(m.tables.messages[0].delivery_status).toBe('webform_submitted');
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports delivered and in-progress honestly, and queues nothing', async () => {
    for (const [status, want] of [['sent', 'already_delivered'], ['queued', 'already_in_progress'], ['leased', 'already_in_progress'], ['held', 'already_in_progress']] as const) {
      const m = seed(status);
      setWebformQueueClientFactory(() => m.db);
      const screen = vi.fn(gate('pass'));
      setWebformGate(screen);
      expect(await enqueueWebformDelivery(wf)).toEqual({ status: want });
      expect(screen).not.toHaveBeenCalled();
      expect(m.tables.webform_send_queue[0].status).toBe(status);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not undo a reviewer rejection', async () => {
    const m = seed('refused');
    m.tables.message_compliance = [{ message_key: 'k1', review_decision: 'rejected' }];
    setWebformQueueClientFactory(() => m.db);
    setWebformGate(gate('pass'));
    expect(await enqueueWebformDelivery(wf)).toEqual({ status: 'blocked' });
    expect(m.tables.webform_send_queue[0].status).toBe('refused');
  });
});

describe('releasing held letters', () => {
  const heldWeb = { id: 3, message_key: 'k1', official_id: 'W000779', status: 'held', message: { messageId: 'msg-w' } };
  const heldCwc = { id: 5, message_key: 'k1', office_code: 'SNY01', environment: 'production', status: 'held', delivery };

  it('approving a held WEB-FORM letter queues it, resets the message and wakes the worker', async () => {
    const m = memDb({ webform_send_queue: [heldWeb], messages: [{ id: 'msg-w', delivery_status: 'webform_held' }] });
    setSendQueueClientFactory(() => m.db);
    const r = await resolveHeldMessage('k1', 'approve');
    expect(r).toEqual({ updated: 1, cwc: 0, webform: 1 });
    expect(m.tables.webform_send_queue[0].status).toBe('queued');
    expect(m.tables.messages[0].delivery_status).toBe('webform_submitted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/actions/workflows/webform-drain.yml/dispatches');
  });

  it('approving a held CWC letter does not wake the web-form worker', async () => {
    const m = memDb({ cwc_send_queue: [heldCwc], messages: [{ id: 'msg-1', delivery_status: 'cwc_held' }] });
    setSendQueueClientFactory(() => m.db);
    const r = await resolveHeldMessage('k1', 'approve');
    expect(r).toEqual({ updated: 1, cwc: 1, webform: 0 });
    expect(m.tables.messages[0].delivery_status).toBe('cwc_submitted');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a letter held in both queues releases both', async () => {
    const m = memDb({ cwc_send_queue: [heldCwc], webform_send_queue: [heldWeb] });
    setSendQueueClientFactory(() => m.db);
    expect((await resolveHeldMessage('k1', 'approve')).updated).toBe(2);
  });

  it('rejecting marks the queue row as a review rejection and the message "Not sent", never "address not found"', async () => {
    const m = memDb({ webform_send_queue: [heldWeb], messages: [{ id: 'msg-w', delivery_status: 'webform_held' }] });
    setSendQueueClientFactory(() => m.db);
    await resolveHeldMessage('k1', 'reject');
    expect(m.tables.webform_send_queue[0]).toMatchObject({ status: 'refused', last_error: 'rejected in review' });
    expect(m.tables.messages[0].delivery_status).toBe('webform_blocked');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('nothing held means nothing updated', async () => {
    const m = memDb();
    setSendQueueClientFactory(() => m.db);
    expect(await resolveHeldMessage('missing', 'approve')).toEqual({ updated: 0, cwc: 0, webform: 0 });
  });
});

describe('a CWC letter whose office left the CWC list ("routed")', () => {
  const nv = findSenators('NV')[0];
  const nvCode = (() => { const c = resolveOfficeCode(nv); return c.ok ? c.code : 'SNV01'; })();
  const nvDelivery: CwcDelivery = { ...delivery, officeCode: nvCode, messageId: 'msg-r', constituent: { ...delivery.constituent, state: 'NV', city: 'Reno', zip: '89501' } };

  it('moves to the web-form queue when we can file that office\'s form, and says so', async () => {
    process.env.WEBFORM_DELIVERY_ENABLED = 'true';
    setRecipeResults({ checkedAt: new Date().toISOString(), binds: [nv.id] });
    const m = memDb({ messages: [{ id: 'msg-r', delivery_status: 'cwc_submitted' }] });
    const r = await rerouteToWebform(m.db, { message_key: 'k9', delivery: nvDelivery });
    expect(r).toEqual({ ok: true, formUrl: `recipe:${nv.id}` });
    expect(m.tables.webform_send_queue[0]).toMatchObject({ message_key: 'k9', official_id: nv.id, status: 'queued' });
    expect((m.tables.webform_send_queue[0].message as { messageId: string }).messageId).toBe('msg-r');
    expect(m.tables.messages[0].delivery_status).toBe('webform_submitted');
  });

  it('says why when there is no route: web form off, House office, or no form we can file', async () => {
    const m = memDb();
    expect(await rerouteToWebform(m.db, { message_key: 'k', delivery: nvDelivery })).toMatchObject({ ok: false, reason: expect.stringContaining('switched off') });
    process.env.WEBFORM_DELIVERY_ENABLED = 'true';
    expect(await rerouteToWebform(m.db, { message_key: 'k', delivery: { ...nvDelivery, chamber: 'house' } })).toMatchObject({ ok: false, reason: expect.stringContaining('House') });
    setRecipeResults({ binds: [] });
    const r = await rerouteToWebform(m.db, { message_key: 'k', delivery: nvDelivery });
    expect(r.ok).toBe(false);
    expect(m.tables.webform_send_queue ?? []).toHaveLength(0);
  });

  it('the drain fails the message visibly when nothing can carry it: status, admin notice, writer notice', async () => {
    const adminSeen: string[] = [];
    const writerSeen: string[] = [];
    setCwcNotifiers({ admin: async (s) => { adminSeen.push(s); }, constituent: async (_to, s) => { writerSeen.push(s); return 'sent'; } });
    const m = memDb({
      cwc_send_queue: [{ id: 7, message_key: 'k9', office_code: nvCode, environment: 'production', status: 'leased', attempts: 1, max_attempts: 8, chamber: 'senate', campaign_id: 'c', delivery: nvDelivery, bill_level: 'none' }],
      messages: [{ id: 'msg-r', delivery_status: 'cwc_submitted' }],
    });
    m.db.rpc = (async () => ({ data: [m.tables.cwc_send_queue[0]], error: null })) as never;
    setSendQueueClientFactory(() => m.db);
    const summary = await processCwcSendQueue({
      workerId: 'w', environment: 'production',
      send: async () => ({ sent: false, fallback: 'router', reason: 'office left the list' }),
      reroute: async () => ({ ok: false, reason: 'no contact form we can file for this office' }),
    });
    expect(summary).toMatchObject({ failed: 1, routed: 0 });
    expect(m.tables.cwc_send_queue[0].status).toBe('failed');
    expect(m.tables.messages[0].delivery_status).toBe('cwc_failed');
    expect(adminSeen.length).toBe(1);
    expect(writerSeen.length).toBe(1);
  });

  it('the drain reroutes, marks the row routed, and wakes the worker', async () => {
    const m = memDb({
      cwc_send_queue: [{ id: 7, message_key: 'k9', office_code: nvCode, environment: 'production', status: 'leased', attempts: 1, max_attempts: 8, chamber: 'senate', campaign_id: 'c', delivery: nvDelivery, bill_level: 'none' }],
      messages: [{ id: 'msg-r', delivery_status: 'cwc_submitted' }],
    });
    m.db.rpc = (async () => ({ data: [m.tables.cwc_send_queue[0]], error: null })) as never;
    setSendQueueClientFactory(() => m.db);
    const summary = await processCwcSendQueue({
      workerId: 'w', environment: 'production',
      send: async () => ({ sent: false, fallback: 'router', reason: 'office left the list' }),
      reroute: async () => ({ ok: true, formUrl: 'recipe:X' }),
    });
    expect(summary).toMatchObject({ routed: 1, failed: 0 });
    expect(m.tables.cwc_send_queue[0].status).toBe('routed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
