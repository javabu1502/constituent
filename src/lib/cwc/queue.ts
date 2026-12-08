import { createAdminClient } from '@/lib/supabase';
import { assertCwcSendable, CwcComplianceError } from './content';
import { RatePermitBackpressureError } from './rate-permit';
import { sendCwcDelivery, type SendCwcOptions, type SendCwcOutcome } from './send';
import { screenMessageForCwc, screeningKeyFor, type GateOutcome, type ScreenSibling } from './compliance-gate';
import { CwcValidationError } from './xml';
import { CWC_MESSAGE_STATUS, WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from './message-status';
import { isValidFederalBasis, logFederalBlock, type FederalBasis } from './federal-gate';
import { reviewRejectedKeys, REVIEW_REJECTED } from './review-rejected';
import { dispatchWebformDrain } from '@/lib/webform/dispatch';
import { rerouteToWebform } from '@/lib/webform/reroute';
import { notifyAdminOutcome, notifyConstituent, type DeliveryRef } from './notify';
import { offJurisdictionLevel } from '@/lib/issue-jurisdiction';
import { findDuplicate, senderHash } from './duplicates';
import type { CwcEnvironment } from './delivery-log';
import type { CwcDelivery } from './types';

/**
 * Durable send queue for bulk CWC deliveries (table: cwc_send_queue; see the
 * 20260827000000 migration for the schema + claim function rationale).
 *
 * Enqueue is idempotent on (messageKey × officeCode × environment) — the same
 * identity the delivery log keys on. Workers claim bounded batches with
 * FOR UPDATE SKIP LOCKED leases (claim_cwc_send_jobs) and push each job
 * through sendCwcDelivery, the ONE gated send path. Exactly-once delivery is
 * the lease + the delivery log's mint-once DeliveryId together: a job
 * reclaimed after a worker died mid-send retries with the SAME id, which the
 * Senate 409s → recorded as delivered, never duplicated at the office.
 *
 * A campaign of any size drains in small per-invocation chunks — no 60-second
 * serverless request is ever held open (Lee's PR #3 review).
 */

type DbClient = ReturnType<typeof createAdminClient>;
let clientFactory: () => DbClient = createAdminClient;

/** Test seam — pass nothing to restore the real admin client. */
export function setSendQueueClientFactory(factory?: () => DbClient): void {
  clientFactory = factory ?? createAdminClient;
}

type EnqueueGate = (opts: {
  messageKey: string;
  delivery: CwcDelivery;
  db: DbClient;
  ipHash?: string | null;
  siblings?: ScreenSibling[];
}) => Promise<GateOutcome>;
let enqueueGate: EnqueueGate = screenMessageForCwc;

/** Test seam — pass nothing to restore the real content-compliance gate. */
export function setEnqueueComplianceGate(fn?: EnqueueGate): void {
  enqueueGate = fn ?? screenMessageForCwc;
}

export interface QueueItem {
  delivery: CwcDelivery;
  /** Stable key for the logical message (e.g. `userId:campaignId`). */
  messageKey: string;
  /** Fail-closed: only explicitly sendable levels can enqueue. */
  billLevel: 'federal' | 'none';
  /** Positive evidence the matter is federal. Without it the item is never queued. */
  federalBasis?: FederalBasis;
  /** campaigns.id when the letter belongs to a campaign. Drives the one-per-office rule. */
  campaignRef?: string | null;
}

export interface SendQueueJob {
  id: number;
  message_key: string;
  office_code: string;
  environment: CwcEnvironment;
  chamber: 'house' | 'senate';
  campaign_id: string;
  delivery: CwcDelivery;
  bill_level: 'federal' | 'none';
  status: string;
  attempts: number;
  max_attempts: number;
}

/** The cwc_send_queue row for an item. Shared with the canary's round trip so both write the same shape. */
export function cwcQueueRow(item: QueueItem, environment: CwcEnvironment, status: 'queued' | 'held') {
  return {
    message_key: item.messageKey,
    office_code: item.delivery.officeCode,
    environment,
    chamber: item.delivery.chamber,
    campaign_id: item.delivery.campaignId,
    delivery: item.delivery,
    bill_level: item.billLevel,
    status,
    sender_hash: item.delivery.constituent?.email ? senderHash(item.delivery.constituent.email) : null,
    campaign_ref: item.campaignRef ?? null,
  };
}

export interface EnqueueResult {
  /** Rows enqueued as 'queued' — claimable by the drainer. */
  enqueued: number;
  /** Rows enqueued as 'held' — awaiting admin review (/admin/compliance). */
  held: number;
  /** Message keys the content gate refused outright — nothing enqueued. */
  blockedKeys: string[];
  /** Message keys refused because nothing marked them a federal matter. Nothing enqueued. */
  notFederalKeys: string[];
  /**
   * What happened to each row that already existed. An empty list means every
   * row was new. A resend used to be an upsert that ignored the duplicate, so
   * a letter refused or failed once could never be sent again and the caller
   * was still told it was queued.
   */
  existing: ExistingRowOutcome[];
}

/**
 * - requeued: the earlier attempt was refused or failed and a new one is now queued.
 * - already_delivered: the office already has this letter; nothing was queued.
 * - already_in_progress: it is queued, leased, held or rerouted; nothing new was queued.
 * - blocked: a reviewer rejected this letter; it is never requeued.
 */
export type ExistingRowOutcome = {
  messageKey: string;
  officeCode: string;
  outcome: 'requeued' | 'already_delivered' | 'already_in_progress' | 'blocked';
};

/** Queue states from which a fresh attempt is allowed. */
const RETRYABLE = ['refused', 'failed'];

/**
 * Enqueue deliveries for background sending. Runs BOTH gates NOW so an
 * unsendable message fails at the boundary (with the full problem list), not
 * minutes later inside a worker:
 *  1. `assertCwcSendable` — format/PII/stance/billLevel rules (throws);
 *  2. the content gate (`screenMessageForCwc`) — one LLM screen per logical
 *     message: 'pass' enqueues as 'queued', 'review' enqueues as 'held' for
 *     the admin queue, 'block' never enqueues.
 * Re-enqueueing an existing (messageKey × office × environment) is a no-op —
 * safe to call from a retried request.
 *
 * A logical message is identified by `screeningKeyFor` (sender + campaign +
 * body without its salutation line), so the copies of one letter addressed
 * to each of a person's officials share one verdict. Every queue message key
 * in the group gets its own audit row.
 *
 * Delivery truth: a held or blocked message writes `cwc_held` / `cwc_blocked`
 * to its messages row (when the delivery carries `messageId`), and a held
 * message emails the constituent once per logical message.
 */
export async function enqueueCwcDeliveries(
  allItems: QueueItem[],
  environment: CwcEnvironment,
  opts: { ipHash?: string | null } = {},
): Promise<EnqueueResult> {
  let items = allItems;
  for (const item of items) {
    assertCwcSendable({
      message: item.delivery.message,
      billLevel: item.billLevel,
      constituent: item.delivery.constituent,
    });
  }
  const db = clientFactory();

  // The federal-matter gate, before anything is read, screened or queued.
  // Fail closed: no valid basis, no delivery to Congress.
  const notFederalKeys: string[] = [];
  const federalItems: QueueItem[] = [];
  for (const item of items) {
    if (isValidFederalBasis(item.federalBasis)) { federalItems.push(item); continue; }
    notFederalKeys.push(item.messageKey);
    logFederalBlock('no_basis', { channel: 'cwc', campaign: false, office: item.delivery.officeCode });
    await setMessageDeliveryStatus(db, item.delivery.messageId, CWC_MESSAGE_STATUS.blocked);
  }
  items = federalItems;

  // Rows that already exist are not silently dropped, and are not screened
  // again: a letter that is delivered or on its way needs no second model call
  // and must never have its delivered status overwritten by a fresh verdict.
  // Each is classified so the caller can say what is true: a refused or failed
  // row gets a new attempt, a delivered or in-flight row is reported as such.
  const existing: ExistingRowOutcome[] = [];
  const have = new Map<string, { id: number; status: string }>();
  if (items.length > 0) {
    const { data: found, error: findErr } = await db
      .from('cwc_send_queue')
      .select('id, message_key, office_code, status')
      .in('message_key', [...new Set(items.map((i) => i.messageKey))])
      .eq('environment', environment);
    if (findErr) throw new Error(`cwc_send_queue lookup failed: ${findErr.message}`);
    for (const r of (found ?? []) as Array<{ id: number; message_key: string; office_code: string; status: string }>) {
      have.set(`${r.message_key}|${r.office_code}`, { id: r.id, status: r.status });
    }
  }
  const rowFor = (i: QueueItem) => have.get(`${i.messageKey}|${i.delivery.officeCode}`);
  const toScreen: QueueItem[] = [];
  for (const item of items) {
    const row = rowFor(item);
    const ref = { messageKey: item.messageKey, officeCode: item.delivery.officeCode };
    if (row && !RETRYABLE.includes(row.status)) {
      existing.push({ ...ref, outcome: row.status === 'sent' ? 'already_delivered' : 'already_in_progress' });
      continue;
    }
    // A different letter from the same person that the office already has
    // under this campaign, or nearly the same letter within a week (see
    // duplicates.ts). Nothing is screened or queued, and this message row
    // says it was not sent, so it is never counted as a second letter.
    const email = item.delivery.constituent?.email;
    const dup = email
      ? await findDuplicate(db, {
          messageKey: item.messageKey,
          officeCode: item.delivery.officeCode,
          environment,
          senderHash: senderHash(email),
          campaignRef: item.campaignRef ?? null,
          body: item.delivery.message.constituentMessage ?? item.delivery.message.organizationStatement ?? '',
        })
      : null;
    if (dup) {
      existing.push({ ...ref, outcome: dup.status === 'sent' ? 'already_delivered' : 'already_in_progress' });
      await setMessageDeliveryStatus(db, item.delivery.messageId, CWC_MESSAGE_STATUS.duplicate);
      console.log(`[cwc-queue] duplicate (${dup.reason}) to ${item.delivery.officeCode}; not queued`);
      continue;
    }
    toScreen.push(item);
  }

  // One content screen per logical message, not per office.
  const byScreen = new Map<string, QueueItem[]>();
  for (const item of toScreen) {
    const key = screeningKeyFor(item.delivery);
    if (!byScreen.has(key)) byScreen.set(key, []);
    byScreen.get(key)!.push(item);
  }
  const statusByKey = new Map<string, 'queued' | 'held'>();
  const blockedKeys: string[] = [];
  const heldGroups: QueueItem[][] = [];
  const blockedItems: QueueItem[] = [];
  for (const group of byScreen.values()) {
    const siblings: ScreenSibling[] = group.map((i) => ({
      messageKey: i.messageKey,
      officeCode: i.delivery.officeCode,
      officialName: i.delivery.officialName,
    }));
    const { decision } = await enqueueGate({
      messageKey: group[0].messageKey,
      delivery: group[0].delivery,
      db,
      ipHash: opts.ipHash,
      siblings,
    });
    const keys = new Set(group.map((i) => i.messageKey));
    if (decision === 'block') {
      for (const k of keys) blockedKeys.push(k);
      blockedItems.push(...group);
    } else {
      for (const k of keys) statusByKey.set(k, decision === 'pass' ? 'queued' : 'held');
      if (decision === 'review') heldGroups.push(group);
    }
  }

  const sendable = toScreen.filter((item) => statusByKey.has(item.messageKey));
  let fresh = sendable;
  if (sendable.length > 0) {
    fresh = [];
    const rejected = await reviewRejectedKeys(db, [...new Set(sendable.map((i) => i.messageKey))]);
    for (const item of sendable) {
      const row = rowFor(item);
      if (!row) { fresh.push(item); continue; }
      const ref = { messageKey: item.messageKey, officeCode: item.delivery.officeCode };
      if (rejected.has(item.messageKey)) {
        existing.push({ ...ref, outcome: 'blocked' });
        continue;
      }
      // A new attempt. The payload is replaced because the person may have
      // corrected the address that was refused. The delivery log keeps the
      // same DeliveryId and refuses to re-POST anything it logged delivered,
      // so this cannot double-deliver.
      const { data: re, error: reErr } = await db
        .from('cwc_send_queue')
        .update({
          delivery: item.delivery,
          status: statusByKey.get(item.messageKey)!,
          attempts: 0,
          run_after: new Date().toISOString(),
          last_error: null,
          leased_by: null,
          lease_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .in('status', RETRYABLE)
        .select('id');
      if (reErr) throw new Error(`cwc_send_queue requeue failed: ${reErr.message}`);
      if ((re ?? []).length > 0) {
        existing.push({ ...ref, outcome: 'requeued' });
        await setMessageDeliveryStatus(
          db,
          item.delivery.messageId,
          statusByKey.get(item.messageKey) === 'held' ? CWC_MESSAGE_STATUS.held : CWC_MESSAGE_STATUS.submitted,
        );
      } else {
        existing.push({ ...ref, outcome: 'already_in_progress' });
      }
    }
  }
  const requeued = existing.filter((e) => e.outcome === 'requeued');
  const rows = fresh.map((item) => cwcQueueRow(item, environment, statusByKey.get(item.messageKey)!));
  let enqueued = 0;
  let held = 0;
  if (rows.length > 0) {
    const { error } = await db
      .from('cwc_send_queue')
      .upsert(rows, {
        onConflict: 'message_key,office_code,environment',
        ignoreDuplicates: true,
      });
    if (error) throw new Error(`cwc_send_queue enqueue failed: ${error.message}`);
    held = rows.filter((r) => r.status === 'held').length;
    enqueued = rows.length - held;
  }
  enqueued += requeued.filter((e) => statusByKey.get(e.messageKey) !== 'held').length;
  held += requeued.filter((e) => statusByKey.get(e.messageKey) === 'held').length;

  // Delivery truth for the messages table, plus the constituent's notice.
  for (const group of heldGroups) {
    for (const item of group) {
      await setMessageDeliveryStatus(db, item.delivery.messageId, CWC_MESSAGE_STATUS.held);
    }
    const first = group[0].delivery;
    await notifyConstituent(
      {
        channel: 'cwc',
        messageId: first.messageId,
        constituentEmail: first.constituent.email,
        officialName: group.map((i) => i.delivery.officialName).filter(Boolean).join(', ') || undefined,
        officeCode: first.officeCode,
        // When the matter plainly belongs to another level of government, the
        // notice says which one instead of promising a delivery.
        heldFor: offJurisdictionLevel(first.message?.constituentMessage ?? ''),
      },
      'held',
    );
  }
  for (const item of blockedItems) {
    await setMessageDeliveryStatus(db, item.delivery.messageId, CWC_MESSAGE_STATUS.blocked);
  }
  for (const e of existing) if (e.outcome === 'blocked' && !blockedKeys.includes(e.messageKey)) blockedKeys.push(e.messageKey);
  return { enqueued, held, blockedKeys, notFederalKeys, existing };
}

export interface HeldResolution {
  /** Rows moved, across both queues. */
  updated: number;
  cwc: number;
  webform: number;
}

/**
 * Release or refuse the HELD queue rows for one reviewed message, in BOTH
 * queues. A held web-form letter lives in webform_send_queue, and this used to
 * touch only cwc_send_queue, so approving one found no row and the admin
 * route answered 409 forever.
 *
 * approve -> 'queued', and the message goes back to its submitted state (it
 *            is no longer waiting on a reviewer). A released web-form row
 *            wakes the worker straight away.
 * reject  -> 'refused', and the message becomes blocked ("Not sent"). It used
 *            to become cwc_refused, which tells the writer their address was
 *            wrong when a person decided not to send it.
 */
export async function resolveHeldMessage(
  messageKey: string,
  resolution: 'approve' | 'reject',
): Promise<HeldResolution> {
  const db = clientFactory();
  const patch = { status: resolution === 'approve' ? 'queued' : 'refused', updated_at: new Date().toISOString() };
  const { data, error } = await db
    .from('cwc_send_queue')
    .update(resolution === 'approve' ? patch : { ...patch, last_error: REVIEW_REJECTED })
    .eq('message_key', messageKey)
    .eq('status', 'held')
    .select('id, delivery');
  if (error) throw new Error(`cwc_send_queue held-resolution failed: ${error.message}`);
  const { data: wdata, error: werr } = await db
    .from('webform_send_queue')
    .update(resolution === 'approve' ? patch : { ...patch, last_error: REVIEW_REJECTED })
    .eq('message_key', messageKey)
    .eq('status', 'held')
    .select('id, message');
  if (werr) throw new Error(`webform_send_queue held-resolution failed: ${werr.message}`);

  for (const r of (data ?? []) as Array<{ delivery: CwcDelivery | null }>) {
    await setMessageDeliveryStatus(
      db,
      r.delivery?.messageId,
      resolution === 'approve' ? CWC_MESSAGE_STATUS.submitted : CWC_MESSAGE_STATUS.blocked,
    );
  }
  for (const r of (wdata ?? []) as Array<{ message: { messageId?: string } | null }>) {
    await setMessageDeliveryStatus(
      db,
      r.message?.messageId,
      resolution === 'approve' ? WEBFORM_MESSAGE_STATUS.submitted : WEBFORM_MESSAGE_STATUS.blocked,
    );
  }
  const webform = (wdata ?? []).length;
  // The worker cannot run on Vercel, so wake it. Never throws.
  if (resolution === 'approve' && webform > 0) await dispatchWebformDrain();
  return { updated: (data ?? []).length + webform, cwc: (data ?? []).length, webform };
}

export interface ProcessQueueOptions {
  /** Identifies this worker in leases (e.g. the Vercel invocation id). */
  workerId: string;
  environment: CwcEnvironment;
  /** Jobs per invocation — keep small; at 5/sec, 20 jobs ≈ 4s. */
  limit?: number;
  leaseSeconds?: number;
  /** Forwarded to sendCwcDelivery (activeOffices, verifier, ratePermit…). */
  sendOptions?: Partial<SendCwcOptions>;
  /** Test seam — defaults to sendCwcDelivery. */
  send?: (delivery: CwcDelivery, opts: SendCwcOptions) => Promise<SendCwcOutcome>;
  now?: () => number;
  /** Test seam: moves a letter whose office left CWC to the web-form queue. */
  reroute?: typeof rerouteToWebform;
  /** SUPERVISED DRAIN: claim ONLY these queue row ids (still only rows that
   *  are 'queued' — held/leased/terminal rows are never touched). Bypasses
   *  the FIFO claim function; used by the admin queue page for the first
   *  sends and for hand-picked retries. Max 20 per call. */
  ids?: number[];
}

export interface ProcessQueueSummary {
  claimed: number;
  sent: number;
  routed: number;
  refused: number;
  deferred: number;
  failed: number;
}

/** How long a paused office's letter waits before the drainer looks again. */
const OFFICE_PAUSE_RECHECK_MS = 60 * 60_000;

/** Exponential backoff for transient errors: 1m, 2m, 4m… capped at 15m. */
function backoffMs(attempts: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 15 * 60_000);
}

/**
 * Claim and process one bounded batch. Sequential within the worker (the
 * cross-instance rate permit at the POST choke point paces the aggregate).
 * Outcome → row status:
 *   delivered/409        → 'sent'  (terminal)
 *   router fallback      → 'routed' (terminal — webform/email path owns it)
 *   not-constituent      → 'refused' (terminal)
 *   retry-later          → back to 'queued' at the hinted/backoff time; the
 *                          claim-time attempt is GIVEN BACK (waiting on
 *                          backpressure/maintenance/429 is not failing)
 *   compliance/validation→ 'failed' (terminal — caller bug, retrying is noise)
 *   transient error      → back to 'queued' with exponential backoff until
 *                          max_attempts, then 'failed' (by the claim fn)
 */
export async function processCwcSendQueue(opts: ProcessQueueOptions): Promise<ProcessQueueSummary> {
  const db = clientFactory();
  const now = opts.now ?? Date.now;
  const send = opts.send ?? sendCwcDelivery;
  const summary: ProcessQueueSummary = { claimed: 0, sent: 0, routed: 0, refused: 0, deferred: 0, failed: 0 };

  let jobs: SendQueueJob[];
  if (opts.ids) {
    if (opts.ids.length === 0 || opts.ids.length > 20) throw new Error('selective drain takes 1–20 queue ids');
    // Atomic conditional update: only rows still 'queued' flip to 'leased',
    // so a concurrent cron claim (which also requires 'queued') cannot
    // double-claim a row.
    const leaseUntil = new Date(now() + (opts.leaseSeconds ?? 120) * 1000).toISOString();
    const { data, error } = await db
      .from('cwc_send_queue')
      .update({ status: 'leased', leased_by: opts.workerId, lease_expires_at: leaseUntil, updated_at: new Date(now()).toISOString() })
      .in('id', opts.ids)
      .eq('status', 'queued')
      .select('id, message_key, office_code, environment, chamber, campaign_id, delivery, bill_level, status, attempts, max_attempts');
    if (error) throw new Error(`cwc_send_queue selective claim failed: ${error.message}`);
    // The SQL claim function bumps attempts at claim time; mirror that here.
    jobs = ((data ?? []) as SendQueueJob[]).map((j) => ({ ...j, attempts: j.attempts + 1 }));
    for (const j of jobs) {
      await db.from('cwc_send_queue').update({ attempts: j.attempts }).eq('id', j.id);
    }
  } else {
    const { data, error } = await db.rpc('claim_cwc_send_jobs', {
      p_worker: opts.workerId,
      p_limit: opts.limit ?? 20,
      p_lease_seconds: opts.leaseSeconds ?? 120,
    });
    if (error) throw new Error(`claim_cwc_send_jobs failed: ${error.message}`);
    jobs = (data ?? []) as SendQueueJob[];
  }
  summary.claimed = jobs.length;

  // Offices we must not deliver to right now (cwc_office_pause). Fail closed:
  // if the list cannot be read, nothing goes out this run.
  let paused = new Map<string, string>();
  if (jobs.length > 0) {
    const { data: pauseRows, error: pauseErr } = await db.from('cwc_office_pause').select('office_code, reason');
    if (pauseErr) {
      console.error('[cwc-queue] office pause list unreadable; deferring this batch:', pauseErr.message);
      paused = new Map(jobs.map((j) => [j.office_code, 'pause list unreadable']));
    } else {
      for (const r of (pauseRows ?? []) as Array<{ office_code: string; reason: string }>) paused.set(r.office_code, r.reason);
    }
  }

  for (const job of jobs) {
    const finish = async (patch: Record<string, unknown>) => {
      const { error: updErr } = await db
        .from('cwc_send_queue')
        .update({ ...patch, leased_by: null, lease_expires_at: null, updated_at: new Date(now()).toISOString() })
        .eq('id', job.id);
      if (updErr) {
        // The lease still expires and the job re-runs idempotently; log only.
        console.error(`cwc_send_queue: failed to update job ${job.id}:`, updErr.message);
      }
    };

    // Terminal outcome: write delivery truth to the messages row and tell
    // the people who need to know. Best-effort; the queue row is authoritative.
    const settle = async (status: 'sent' | 'refused' | 'failed', reason?: string) => {
      const d = job.delivery;
      const ref: DeliveryRef = {
        channel: 'cwc',
        messageId: d.messageId,
        constituentEmail: d.constituent?.email,
        officialName: d.officialName,
        officeCode: job.office_code,
        queueId: job.id,
        messageKey: job.message_key,
      };
      if (status === 'sent') {
        await setMessageDeliveryStatus(db, d.messageId, CWC_MESSAGE_STATUS.delivered);
        await notifyConstituent(ref, 'delivered');
        return;
      }
      await setMessageDeliveryStatus(db, d.messageId, status === 'refused' ? CWC_MESSAGE_STATUS.refused : CWC_MESSAGE_STATUS.failed);
      await notifyAdminOutcome({ ...ref, outcome: status, reason: reason ?? '' });
      await notifyConstituent(ref, status);
    };

    // The claim function has no environment filter: a row enqueued for one
    // environment must never be sent to another. Park it (held = invisible
    // to every claim) rather than sending or burning attempts.
    if (job.environment !== opts.environment) {
      summary.refused++;
      await finish({
        status: 'held',
        attempts: job.attempts - 1,
        last_error: `environment mismatch: row is '${job.environment}', worker drains '${opts.environment}'`,
      });
      continue;
    }

    // A paused office keeps its letters. They wait, without using an attempt,
    // and go out on the first run after the office is taken off the list.
    const pauseReason = paused.get(job.office_code);
    if (pauseReason !== undefined) {
      summary.deferred++;
      await finish({
        status: 'queued',
        attempts: job.attempts - 1,
        run_after: new Date(now() + OFFICE_PAUSE_RECHECK_MS).toISOString(),
        last_error: `office paused: ${pauseReason}`,
      });
      continue;
    }

    try {
      const outcome = await send(job.delivery, {
        messageKey: job.message_key,
        environment: opts.environment,
        billLevel: job.bill_level,
        // Every claimable row passed the content gate at enqueue ('held' rows
        // only become 'queued' through an explicit admin approval).
        complianceGated: true,
        ...opts.sendOptions,
      });
      if (outcome.sent) {
        summary.sent++;
        await finish({ status: 'sent', last_error: null });
        await settle('sent');
      } else if (outcome.fallback === 'retry-later') {
        // Maintenance window / endpoint 429 / geocoder outage / queue depth —
        // wait, don't burn. A hinted delay (window end) beats the backoff.
        summary.deferred++;
        await finish({
          status: 'queued',
          attempts: job.attempts - 1, // a deferral gives the attempt back
          run_after: new Date(now() + (outcome.retryAfterMs ?? backoffMs(job.attempts))).toISOString(),
          last_error: outcome.reason,
        });
      } else if (outcome.fallback === 'rejected') {
        // The endpoint refused the payload (400/401/403…): terminal. The
        // office does NOT have it; surfacing as 'failed' is what makes an
        // inactive key or a schema regression visible instead of silent.
        summary.failed++;
        await finish({ status: 'failed', last_error: outcome.reason });
        await settle('failed', outcome.reason);
      } else if (outcome.fallback === 'router') {
        // The office is not on the CWC list. Move the letter to the web-form
        // queue when that is possible; otherwise it FAILS, visibly. It used
        // to be parked as 'routed' with no message status, no notice to the
        // writer and no alert.
        const reroute = await (opts.reroute ?? rerouteToWebform)(db, job);
        if (reroute.ok) {
          summary.routed++;
          await finish({ status: 'routed', last_error: `rerouted to web form: ${outcome.reason}` });
          await dispatchWebformDrain();
        } else {
          summary.failed++;
          const why = `${outcome.reason}; no other route: ${reroute.reason}`;
          await finish({ status: 'failed', last_error: why });
          await settle('failed', why);
        }
      } else {
        summary.refused++;
        await finish({ status: 'refused', last_error: outcome.reason });
        await settle('refused', outcome.reason);
      }
    } catch (e) {
      const err = e as Error;
      if (e instanceof CwcComplianceError || e instanceof CwcValidationError) {
        // Caller bug baked into the payload — retrying can never succeed.
        summary.failed++;
        await finish({ status: 'failed', last_error: err.message });
        await settle('failed', err.message);
      } else if (e instanceof RatePermitBackpressureError) {
        summary.deferred++;
        await finish({
          status: 'queued',
          attempts: job.attempts - 1,
          run_after: new Date(now() + e.retryAfterMs).toISOString(),
          last_error: err.message,
        });
      } else {
        // Transient (endpoint 5xx, network, DB blip): backoff and let the
        // budget decide.
        const exhausted = job.attempts >= job.max_attempts;
        if (exhausted) summary.failed++;
        else summary.deferred++;
        await finish({
          status: exhausted ? 'failed' : 'queued',
          run_after: new Date(now() + backoffMs(job.attempts)).toISOString(),
          last_error: err.message,
        });
        if (exhausted) await settle('failed', err.message);
      }
    }
  }

  return summary;
}
