/**
 * Webform delivery worker: files queued messages in a Senate office's OWN
 * contact form (offices not on CWC, CAPTCHA-free). Runs OUTSIDE Vercel
 * (Playwright + Chromium): GitHub Actions on a schedule, or locally.
 *
 * Every row was content-screened at enqueue. Each attempt: claim with a
 * lease, run the form engine with submit: true, record the result. A
 * validation/CAPTCHA/network failure re-queues with backoff up to
 * max_attempts (3); success or exhaustion is terminal.
 *
 * Delivery truth: a sent row writes `webform_delivered` to its messages row
 * and emails the constituent; an exhausted row writes `webform_failed`,
 * emails the admin (ADMIN_NOTIFY_EMAIL) with the last error, and emails the
 * constituent. The worker needs RESEND_API_KEY and ADMIN_NOTIFY_EMAIL in its
 * environment for those emails; without them the notifier logs a skip.
 *
 * Kill switch: WEBFORM_DELIVERY_ENABLED must be 'true' or the worker exits.
 * Run: WEBFORM_DELIVERY_ENABLED=true npx tsx scripts/webform-drain.ts
 */
import dotenv from 'dotenv';
dotenv.config({ path: process.env.CWC_ENV_FILE ?? '.env.local' });
import { createClient } from '@supabase/supabase-js';
import { WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from '../src/lib/cwc/message-status';
import { notifyAdminWebformFailed, notifyConstituent, type DeliveryRef } from '../src/lib/cwc/notify';
import { missingNotificationEnv, workerEnvAnnotations } from '../src/lib/webform/worker-env';

const LIMIT = Number(process.env.WEBFORM_DRAIN_LIMIT ?? 5);
/** Comfortably longer than a healthy run (about half a minute) and well
 *  inside the 300-second claim lease. */
const JOB_DEADLINE_MS = Number(process.env.WEBFORM_JOB_DEADLINE_MS ?? 180_000);

class DeadlineError extends Error {}

/** Reject if `work` has not settled within `ms`. The browser the engine owns
 *  is torn down by its own finally block when the process moves on. */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DeadlineError(`form engine exceeded ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface WebformJob {
  id: number;
  message_key: string;
  official_id: string;
  official_name: string;
  form_url: string;
  attempts: number;
  max_attempts: number;
  constituent: Record<string, string>;
  message: { subject: string; body: string; topic: string; messageId?: string };
}

(async () => {
  if (process.env.WEBFORM_DELIVERY_ENABLED !== 'true') {
    // A run that does nothing still ends green. Say so where the run summary shows it.
    console.log('::warning title=Webform worker is switched off::WEBFORM_DELIVERY_ENABLED is not "true", so no queued letter will be filed.');
    return;
  }
  // Fail loudly, in the log, when the worker cannot tell anyone what happened.
  // Delivery itself does not need these, so the run still proceeds.
  const envProblems = missingNotificationEnv();
  for (const line of workerEnvAnnotations(envProblems)) console.error(line);
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!);
  const workerId = `webform:${process.env.GITHUB_RUN_ID ?? 'local'}:${Date.now()}`;
  const { data, error } = await sb.rpc('claim_webform_send_jobs', { p_worker: workerId, p_limit: LIMIT, p_lease_seconds: 300 });
  if (error) throw new Error(`claim failed: ${error.message}`);
  const jobs = (data ?? []) as WebformJob[];
  console.log(`claimed ${jobs.length} job(s)`);
  if (jobs.length === 0) return;

  const { submitToRepresentative, shutdown } = await import('../src/lib/form-automation');
  // Two ways to file. A `recipe:` url means the office has a step-by-step
  // definition of its own form, which names every field, so there is nothing
  // for the vision analyser to guess at.
  const { submitByRecipe, recipeBioguide } = await import('../src/lib/form-automation/recipe-submit');
  for (const job of jobs) {
    const finish = async (patch: Record<string, unknown>) => {
      const { error: e } = await sb.from('webform_send_queue').update({ ...patch, leased_by: null, lease_expires_at: null, updated_at: new Date().toISOString() }).eq('id', job.id);
      if (e) console.error(`update ${job.id} failed:`, e.message);
    };
    const ref: DeliveryRef = {
      channel: 'webform',
      messageId: job.message.messageId,
      constituentEmail: job.constituent.email,
      officialName: job.official_name,
      officeCode: job.official_id,
      queueId: job.id,
      messageKey: job.message_key,
      formUrl: job.form_url,
    };
    // Terminal failure: delivery truth + both notices. Best-effort.
    const settleFailed = async (reason: string) => {
      await setMessageDeliveryStatus(sb, job.message.messageId, WEBFORM_MESSAGE_STATUS.failed);
      await notifyAdminWebformFailed({ ...ref, reason, attempts: job.attempts });
      const told = await notifyConstituent(ref, 'failed');
      if (told !== 'sent') console.error(`::error title=Writer not told::#${job.id} failed and the writer was NOT emailed (${envProblems.map((p) => p.name).join(', ') || 'sender refused'}). Their letter did not reach ${job.official_name}.`);
    };
    try {
      const c = job.constituent;
      // A job must never outlive its lease. The engine drives a real browser
      // and calls a vision model per page, so a site that misbehaves can
      // stall it; without a ceiling the lease expires mid-run and the row is
      // retried while the first attempt is still going.
      const bioguide = recipeBioguide(job.form_url);
      const r = await withDeadline(
        bioguide
          ? submitByRecipe(bioguide, {
              prefix: c.prefix, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone,
              street: c.street, city: c.city, state: c.state, zip: c.zip,
              topic: job.message.topic, subject: job.message.subject, message: job.message.body,
            }, { headless: true, timeoutMs: 45000 })
          : submitToRepresentative(job.form_url, {
              prefix: c.prefix, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone,
              street: c.street, city: c.city, state: c.state, zip: c.zip,
              topic: job.message.topic, subject: job.message.subject, message: job.message.body,
            }, {
              browser: { headless: true, timeout: 45000 },
              analyzer: { apiKey: process.env.ANTHROPIC_API_KEY || '', model: 'claude-sonnet-4-6' },
              submit: true,
            }),
        JOB_DEADLINE_MS,
      );
      const result = { status: r.status, message: r.message, confirmationNumber: r.confirmationNumber ?? null, validationErrors: r.validationErrors ?? null, pagesFilled: r.pagesFilled, timeTakenMs: r.timeTakenMs, submitSelector: ('submitSelector' in r ? r.submitSelector : null) ?? null };
      if (r.success) {
        console.log(`#${job.id} ${job.official_name}: SENT ${r.confirmationNumber ?? ''}`);
        await finish({ status: 'sent', result, last_error: null });
        await setMessageDeliveryStatus(sb, job.message.messageId, WEBFORM_MESSAGE_STATUS.delivered);
        await notifyConstituent(ref, 'delivered');
      } else {
        const exhausted = job.attempts >= job.max_attempts;
        console.log(`#${job.id} ${job.official_name}: ${r.status} (${exhausted ? 'failed' : 'retry'}) ${r.message.slice(0, 120)}`);
        const lastError = `${r.status}: ${r.message.slice(0, 500)}`;
        await finish({ status: exhausted ? 'failed' : 'queued', result, last_error: lastError, run_after: new Date(Date.now() + 30 * 60_000).toISOString() });
        if (exhausted) await settleFailed(lastError);
      }
    } catch (e) {
      const msg = (e as Error).message;
      const exhausted = job.attempts >= job.max_attempts;
      console.error(`#${job.id} ${job.official_name}: exception ${msg.slice(0, 200)}`);
      await finish({ status: exhausted ? 'failed' : 'queued', last_error: msg.slice(0, 500), run_after: new Date(Date.now() + 30 * 60_000).toISOString() });
      if (exhausted) await settleFailed(msg.slice(0, 500));
    }
  }
  await shutdown();
})().catch((e) => { console.error(e); process.exit(1); });
