import * as fs from 'fs';
import * as path from 'path';
import { createAdminClient } from '@/lib/supabase';
import { findSenators } from '@/lib/legislators';
import { screenMessageForCwc, type GateOutcome } from '@/lib/cwc/compliance-gate';
import { stableMessageKey } from '@/lib/cwc/enqueue-from-send';
import { getActiveOfficeCodesCached } from '@/lib/cwc/send';
import { resolveOfficeCode } from '@/lib/cwc/offices';
import { verifyConstituentForOffice } from '@/lib/cwc/verify';
import { WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from '@/lib/cwc/message-status';
import { notifyConstituent } from '@/lib/cwc/notify';
import { isValidFederalBasis, logFederalBlock, type FederalBasis } from '@/lib/cwc/federal-gate';
import { reviewRejectedKeys } from '@/lib/cwc/review-rejected';
import { hasWorkingRecipe } from '@/lib/webform/recipe-eligibility';
import { dispatchWebformDrain } from '@/lib/webform/dispatch';
import type { CwcDelivery } from '@/lib/cwc/types';

/**
 * Webform delivery: for Senate offices that do NOT participate in CWC but
 * publish a contact form with no CAPTCHA, My Democracy files the message in
 * the office's own form (Claude Vision + Playwright, src/lib/form-automation)
 * from a worker outside Vercel. This module is the DB/gate side only and
 * imports no browser code, so it is safe in Next.js route handlers.
 *
 * Gates, in order: WEBFORM_DELIVERY_ENABLED; senator; not on the live CWC
 * list; form audited CAPTCHA-free; content screen (same screener as CWC:
 * pass → queued, review → held, block → never enqueued).
 */
type DbClient = ReturnType<typeof createAdminClient>;
let clientFactory: () => DbClient = createAdminClient;
export function setWebformQueueClientFactory(factory?: () => DbClient): void { clientFactory = factory ?? createAdminClient; }
type Gate = (opts: { messageKey: string; delivery: CwcDelivery; db: DbClient; ipHash?: string | null }) => Promise<GateOutcome>;
let gate: Gate = screenMessageForCwc;
export function setWebformGate(fn?: Gate): void { gate = fn ?? screenMessageForCwc; }

interface AuditFinding { name: string; url: string; hasCaptcha: boolean; type: string | null; error?: string }
let auditCache: AuditFinding[] | null = null;
function auditFindings(): AuditFinding[] {
  if (auditCache) return auditCache;
  try {
    const file = path.join(process.cwd(), 'src', 'data', 'senate-captcha-audit.json');
    auditCache = (JSON.parse(fs.readFileSync(file, 'utf-8')) as { findings: AuditFinding[] }).findings;
  } catch { auditCache = []; }
  return auditCache;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');

let verifiedCache: Array<{ id?: string; name: string; url: string }> | null = null;
function verifiedForms(): Array<{ id?: string; name: string; url: string }> {
  if (verifiedCache) return verifiedCache;
  try {
    const file = path.join(process.cwd(), 'src', 'data', 'senate-webform-verified.json');
    verifiedCache = (JSON.parse(fs.readFileSync(file, 'utf-8')) as { senators: Array<{ id?: string; name: string; url: string }> }).senators;
  } catch { verifiedCache = []; }
  return verifiedCache;
}

/**
 * Can we file for this senator at all, by either route.
 *
 * Two now. The older one needs a page hand-verified as holding a message
 * form, which covered seven senators. The newer one follows a step-by-step
 * definition of the office's own form, confirmed against the live page by
 * scripts/contact-form-dryrun.ts, which covers most of the rest.
 *
 * The recipe route is tried first because it is checked: a definition is
 * eligible only when the last sweep walked it to the submit step with every
 * required field filled, where the older route trusts a verification from
 * October and a URL.
 */
export function filableFormFor(official: { id?: string; name: string; lastName?: string; contactForm?: string }): 'recipe' | string | null {
  if (hasWorkingRecipe(official.id)) return 'recipe';
  return captchaFreeFormFor(official);
}

/** Contact-form URL for a senator whose form the audit found CAPTCHA-free, else null. */
export function captchaFreeFormFor(official: { id?: string; name: string; lastName?: string; contactForm?: string }): string | null {
  // Exact name only. A surname is not a unique key in the Senate, and the
  // loose match here read Tim Scott's audit entry for Rick Scott.
  const f = auditFindings().find((x) => norm(x.name) === norm(official.name));
  if (!f || f.error || f.hasCaptcha) return null;
  // Being CAPTCHA-free is not enough. The CAPTCHA audit recorded whatever page
  // it was pointed at, and on 2026-10-25 only 17 of those 51 pages actually
  // held a message form; the rest were landing pages whose only submit button
  // was site search. That is what the first production webform send filled.
  // So a senator is automatable only if their form was verified to exist.
  const verified = verifiedFormFor(official);
  if (!verified) return null;
  // The VERIFIED url wins. `official.contactForm` is the roster's landing
  // page, which is exactly the page that holds no message form, so
  // preferring it handed the worker the unverified page the verification
  // step existed to rule out.
  return verified;
}

/**
 * The verified contact form for a senator, or null. See
 * src/data/senate-webform-verified.json for how the list was built.
 *
 * Matched on bioguide id, falling back to an exact full-name match. It used
 * to fall back to `endsWith(surname)`, which is not a unique key in the
 * Senate: Rick Scott matched Tim Scott's entry and was advertised as
 * automatable off another senator's verification.
 */
export function verifiedFormFor(official: { id?: string; name: string } | string, lastName?: string): string | null {
  const o = typeof official === 'string' ? { id: undefined as string | undefined, name: official } : official;
  void lastName;
  const byId = o.id ? verifiedForms().find((x) => x.id && x.id === o.id) : undefined;
  const hit = byId ?? verifiedForms().find((x) => norm(x.name) === norm(o.name));
  return hit?.url ?? null;
}

export function webformDeliveryEnabled(): boolean {
  return process.env.WEBFORM_DELIVERY_ENABLED === 'true';
}

/**
 * Bioguide ids of senators My Democracy can file for through their own form:
 * not on the CWC list, form CAPTCHA-free. Empty unless the flag is on.
 */
const STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];

export async function webformAutomatableSenatorIds(activeCodes?: ReadonlySet<string>): Promise<string[]> {
  if (!webformDeliveryEnabled()) return [];
  const active = activeCodes ?? (await getActiveOfficeCodesCached('senate', { mode: 'production' }));
  const ids: string[] = [];
  for (const st of STATES) {
    for (const s of findSenators(st)) {
      const code = resolveOfficeCode(s);
      if (code.ok && active.has(code.code)) continue;
      if (filableFormFor(s)) ids.push(s.id);
    }
  }
  return ids;
}

export interface WebformQueueItem {
  messageKey: string;
  /** messages.id of the tracked send, so the worker can write the outcome back. */
  messageId?: string;
  officialId: string;
  officialName: string;
  formUrl: string;
  constituent: { prefix: string; firstName: string; lastName: string; email: string; phone?: string; street: string; city: string; state: string; zip: string };
  message: { subject: string; body: string; topic: string };
  /** Why this letter may go to Congress. Without it the item is never queued. */
  federalBasis?: FederalBasis;
}

export type WebformBuild = { ok: true; item: WebformQueueItem } | { ok: false; skip: string };

/** Build a queue item from a track-send body, or say why not (fail-closed). */
export async function buildWebformQueueItem(body: {
  legislator_id: string; legislator_name: string; legislator_level: string; legislator_chamber?: string;
  advocate_name: string; advocate_city: string; advocate_state: string; message_body: string; issue_area: string;
}, cwc: { prefix: string; street: string; zip: string; email: string; subject: string }, campaignRef: string, activeCodes?: ReadonlySet<string>, messageId?: string, federalBasis?: FederalBasis): Promise<WebformBuild> {
  if (!webformDeliveryEnabled()) return { ok: false, skip: 'WEBFORM_DELIVERY_ENABLED is not true' };
  if (body.legislator_level !== 'federal' || body.legislator_chamber !== 'senate') return { ok: false, skip: 'webform delivery is Senate-only' };
  const state = body.advocate_state.trim().toUpperCase().slice(0, 2);
  const senator = findSenators(state).find((s) => s.id === body.legislator_id);
  if (!senator) return { ok: false, skip: `senator ${body.legislator_id} not found for ${state}` };
  const code = resolveOfficeCode(senator);
  const active = activeCodes ?? (await getActiveOfficeCodesCached('senate', { mode: 'production' }));
  if (code.ok && active.has(code.code)) return { ok: false, skip: 'office participates in CWC; use the CWC path' };
  const filable = filableFormFor(senator);
  if (!filable) return { ok: false, skip: 'no contact form we can file on record' };
  // 'recipe' means the worker follows the office's own form definition rather
  // than being handed a URL to analyse.
  const formUrl = filable === 'recipe' ? `recipe:${senator.id}` : filable;
  const parts = body.advocate_name.trim().split(/\s+/);
  if (parts.length < 2) return { ok: false, skip: 'advocate name has no last name' };
  // Confirm the sender is actually represented by this senator. The CWC path
  // enforces this inside sendCwcDelivery, which this path never reaches, so
  // until now the only test was whether the senator matched the state the
  // sender typed. A wrong state in the form was enough to file a message with
  // a senator who does not represent them.
  const verdict = await verifyConstituentForOffice({
    chamber: 'senate',
    officeCode: code.ok ? code.code : `S${state}01`,
    campaignId: campaignRef,
    constituent: {
      prefix: cwc.prefix as CwcDelivery['constituent']['prefix'],
      firstName: parts[0], lastName: parts.slice(1).join(' '),
      address1: cwc.street, city: body.advocate_city, state, zip: cwc.zip, email: cwc.email,
    },
    message: { subject: cwc.subject, topics: [], constituentMessage: body.message_body },
  });
  if (!verdict.ok) {
    return { ok: false, skip: `constituent verification failed (${verdict.reason}): ${verdict.detail}` };
  }
  return {
    ok: true,
    item: {
      messageKey: stableMessageKey({ email: cwc.email, campaignRef, body: body.message_body }),
      messageId,
      federalBasis,
      officialId: senator.id,
      officialName: senator.name,
      formUrl,
      constituent: { prefix: cwc.prefix, firstName: parts[0], lastName: parts.slice(1).join(' '), email: cwc.email.trim(), street: cwc.street, city: body.advocate_city, state, zip: cwc.zip },
      message: { subject: cwc.subject, body: body.message_body, topic: body.issue_area },
    },
  };
}

/** The webform_send_queue row for an item. Shared with the canary's round trip. */
export function webformQueueRow(item: WebformQueueItem, status: 'queued' | 'held') {
  const message = { ...item.message, ...(item.messageId ? { messageId: item.messageId } : {}), ...(item.federalBasis ? { federalBasis: item.federalBasis } : {}) };
  return {
    message_key: item.messageKey, official_id: item.officialId, official_name: item.officialName,
    form_url: item.formUrl, constituent: item.constituent, message, status,
  };
}

export interface WebformEnqueueResult {
  /**
   * queued / held: a row was created, or an earlier refused or failed one got
   * a new attempt. already_delivered / already_in_progress: a row already
   * existed and nothing new was queued, which used to be reported as queued.
   */
  status: 'queued' | 'held' | 'blocked' | 'not_federal' | 'already_delivered' | 'already_in_progress';
}

/**
 * Screen the message (same gate as CWC) and enqueue. The messages row is
 * updated to webform_held / webform_blocked here; the worker writes
 * webform_delivered / webform_failed. The messages.id travels inside the
 * `message` jsonb (no migration) as `messageId`.
 */
export async function enqueueWebformDelivery(item: WebformQueueItem, opts: { ipHash?: string | null } = {}): Promise<WebformEnqueueResult> {
  const db = clientFactory();
  // Federal-matter gate first. Fail closed.
  if (!isValidFederalBasis(item.federalBasis)) {
    logFederalBlock('no_basis', { channel: 'webform', campaign: false, office: item.officialId });
    await setMessageDeliveryStatus(db, item.messageId, WEBFORM_MESSAGE_STATUS.blocked);
    return { status: 'not_federal' };
  }
  const delivery: CwcDelivery = {
    chamber: 'senate',
    officeCode: 'SXX00',
    campaignId: 'webform',
    messageId: item.messageId,
    officialName: item.officialName,
    constituent: { prefix: item.constituent.prefix as CwcDelivery['constituent']['prefix'], firstName: item.constituent.firstName, lastName: item.constituent.lastName, address1: item.constituent.street, city: item.constituent.city, state: item.constituent.state, zip: item.constituent.zip, email: item.constituent.email },
    message: { subject: item.message.subject, topics: ['Government Operations and Politics'], constituentMessage: item.message.body },
  };
  // A row that already exists is classified, never silently ignored.
  const { data: found, error: findErr } = await db
    .from('webform_send_queue')
    .select('id, status')
    .eq('message_key', item.messageKey)
    .eq('official_id', item.officialId)
    .maybeSingle();
  if (findErr) throw new Error(`webform_send_queue lookup failed: ${findErr.message}`);
  const prior = found as { id: number; status: string } | null;
  // Nothing to screen or queue when the letter is already delivered or on its way.
  if (prior?.status === 'sent') return { status: 'already_delivered' };
  if (prior && prior.status !== 'failed' && prior.status !== 'refused') return { status: 'already_in_progress' };
  const { decision } = await gate({ messageKey: item.messageKey, delivery, db, ipHash: opts.ipHash });
  if (decision === 'block') {
    await setMessageDeliveryStatus(db, item.messageId, WEBFORM_MESSAGE_STATUS.blocked);
    return { status: 'blocked' };
  }
  const status = decision === 'pass' ? 'queued' : 'held';
  const message = webformQueueRow(item, status).message;

  if (prior) {
    if ((await reviewRejectedKeys(db, [item.messageKey])).has(item.messageKey)) {
      await setMessageDeliveryStatus(db, item.messageId, WEBFORM_MESSAGE_STATUS.blocked);
      return { status: 'blocked' };
    }
    // A new attempt, with the details as they are now (the address may have
    // been corrected).
    const { data: re, error: reErr } = await db
      .from('webform_send_queue')
      .update({
        form_url: item.formUrl, constituent: item.constituent, message, status,
        attempts: 0, run_after: new Date().toISOString(), last_error: null,
        leased_by: null, lease_expires_at: null, updated_at: new Date().toISOString(),
      })
      .eq('id', prior.id)
      .in('status', ['failed', 'refused'])
      .select('id');
    if (reErr) throw new Error(`webform_send_queue requeue failed: ${reErr.message}`);
    if ((re ?? []).length === 0) return { status: 'already_in_progress' };
    await setMessageDeliveryStatus(db, item.messageId, status === 'held' ? WEBFORM_MESSAGE_STATUS.held : WEBFORM_MESSAGE_STATUS.submitted);
  } else {
    const { error } = await db.from('webform_send_queue').upsert(
      webformQueueRow(item, status),
      { onConflict: 'message_key,official_id', ignoreDuplicates: true },
    );
    if (error) throw new Error(`webform_send_queue enqueue failed: ${error.message}`);
  }
  if (status === 'held') {
    await setMessageDeliveryStatus(db, item.messageId, WEBFORM_MESSAGE_STATUS.held);
    await notifyConstituent(
      { channel: 'webform', messageId: item.messageId, constituentEmail: item.constituent.email, officialName: item.officialName, formUrl: item.formUrl },
      'held',
    );
  } else {
    // Wake the GitHub Actions worker now rather than waiting on GitHub's
    // scheduler, which in practice fires a few times a day, not every twenty
    // minutes (see src/lib/webform/dispatch.ts). Deliberately not awaited and
    // it never throws: the row is durably queued either way, and a send must
    // not fail because the worker could not be woken. The cron in
    // /api/cron/webform-dispatch is the backstop for anything missed here.
    void dispatchWebformDrain();
  }
  return { status };
}
