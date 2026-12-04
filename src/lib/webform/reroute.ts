import type { createAdminClient } from '@/lib/supabase';
import { findSenators } from '@/lib/legislators';
import { resolveOfficeCode } from '@/lib/cwc/offices';
import { WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from '@/lib/cwc/message-status';
import { isValidFederalBasis } from '@/lib/cwc/federal-gate';
import type { CwcDelivery } from '@/lib/cwc/types';
import { filableFormFor, webformDeliveryEnabled } from '@/lib/webform/queue';

type DbClient = ReturnType<typeof createAdminClient>;

export type RerouteResult = { ok: true; formUrl: string } | { ok: false; reason: string };

/**
 * A CWC queue row whose office left the active list between enqueue and send
 * used to be parked as `routed` and forgotten: nothing delivered it, nothing
 * told the writer, and the message sat at "Sending to Congress" until the
 * reconciler eventually called it failed.
 *
 * Where it can progress, it progresses here: a senator who is off CWC but
 * whose own contact form we can file goes into the web-form queue, already
 * content-screened (the CWC row was claimable only after the gate passed or a
 * reviewer approved it). Anything else returns a reason, and the caller marks
 * the delivery failed so the writer and the platform both see it.
 */
export async function rerouteToWebform(
  db: DbClient,
  job: { message_key: string; delivery: CwcDelivery },
): Promise<RerouteResult> {
  const d = job.delivery;
  // A letter with no federal basis was never allowed to reach Congress, and
  // moving it to another channel does not change that.
  if (!isValidFederalBasis(d.federalBasis)) return { ok: false, reason: 'no federal basis on this letter' };
  if (!webformDeliveryEnabled()) return { ok: false, reason: 'web-form delivery is switched off' };
  if (d.chamber !== 'senate') return { ok: false, reason: 'House offices have no web-form route' };
  const senator = findSenators(d.constituent.state).find((s) => {
    const c = resolveOfficeCode(s);
    return c.ok && c.code === d.officeCode;
  });
  if (!senator) return { ok: false, reason: `no senator on file for ${d.officeCode}` };
  const filable = filableFormFor(senator);
  if (!filable) return { ok: false, reason: 'no contact form we can file for this office' };
  const formUrl = filable === 'recipe' ? `recipe:${senator.id}` : filable;
  const c = d.constituent;
  const { error } = await db.from('webform_send_queue').upsert(
    {
      message_key: job.message_key,
      official_id: senator.id,
      official_name: senator.name,
      form_url: formUrl,
      constituent: {
        prefix: c.prefix, firstName: c.firstName, lastName: c.lastName, email: c.email,
        street: c.address1, city: c.city, state: c.state, zip: c.zip,
      },
      message: {
        subject: d.message.subject,
        body: d.message.constituentMessage,
        topic: d.message.topics?.[0] ?? 'Government Operations and Politics',
        ...(d.messageId ? { messageId: d.messageId } : {}),
        federalBasis: d.federalBasis,
      },
      status: 'queued',
    },
    { onConflict: 'message_key,official_id', ignoreDuplicates: true },
  );
  if (error) return { ok: false, reason: `web-form enqueue failed: ${error.message}` };
  await setMessageDeliveryStatus(db, d.messageId, WEBFORM_MESSAGE_STATUS.submitted);
  return { ok: true, formUrl };
}
