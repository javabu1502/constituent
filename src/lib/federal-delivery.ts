import type { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import type { trackSendSchema } from '@/lib/schemas';
import { enqueueCwcDeliveries } from '@/lib/cwc';
import { campaignOrganization } from '@/lib/cwc/organization';
import type { FederalBasis } from '@/lib/cwc/federal-gate';
import { buildCwcQueueItem, shouldEnqueueCwc, type CampaignBillContext } from '@/lib/cwc/enqueue-from-send';
import { buildWebformQueueItem, enqueueWebformDelivery } from '@/lib/webform/queue';
import { CWC_MESSAGE_STATUS, WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from '@/lib/cwc/message-status';

export type TrackSendInput = z.infer<typeof trackSendSchema>;

/** What the client is told about delivery to Congress for this send. */
export type CwcSendStatus =
  | 'queued' | 'held' | 'blocked' | 'skipped' | 'error'
  // The letter was already in the queue, so nothing new was queued and the
  // writer is told which of the two is true rather than "queued".
  | 'already_delivered' | 'already_in_progress'
  // Nothing marked the letter a federal matter, so it was not queued for Congress.
  | 'not_federal'
  // Waiting for the sender to press Confirm in the email we sent.
  | 'awaiting_confirmation';

export interface FederalDeliveryInput {
  body: TrackSendInput;
  messageId: string;
  federalBasis?: FederalBasis;
  /** The campaign row the federal gate already read, if any. */
  campaign: CampaignBillContext | null;
  ipHash: string | null;
  /** The office already has this letter: a failed repeat must not mark it failed. */
  alreadyDelivered?: boolean;
}

/**
 * Hand a letter to Congress: the CWC queue, or the office's own web form for
 * a senator not on CWC. Moved out of /api/track-send so a letter waiting on
 * email confirmation goes through exactly the same path when it is released.
 *
 * The caller has already run the federal-matter gate. Returns undefined when
 * this send is not a delivery to Congress at all.
 */
export async function deliverFederalLetter(input: FederalDeliveryInput): Promise<{ status: CwcSendStatus; reason?: string } | undefined> {
  const { body, messageId, federalBasis, ipHash } = input;
  const db = createAdminClient();
  const markFailure = (id: string | undefined, status: Parameters<typeof setMessageDeliveryStatus>[2]) =>
    input.alreadyDelivered ? Promise.resolve(false) : setMessageDeliveryStatus(db, id, status);

  if (shouldEnqueueCwc(body) && body.cwc) {
    const cwcPayload = body.cwc;
    try {
      let campaign: CampaignBillContext | null = input.campaign;
      if (body.campaign_id && !campaign) {
        const { data: c } = await db
          .from('campaigns')
          .select('slug, bill_level, bill_congress, bill_type, bill_number, direction, headline')
          .eq('id', body.campaign_id)
          .single();
        campaign = (c as CampaignBillContext | null) ?? null;
      }
      const organization = await campaignOrganization(db, body.campaign_id);
      const built = buildCwcQueueItem({ body, cwc: cwcPayload, campaign, messageId, federalBasis, organization });
      if (!built.ok) {
        console.log(`[federal-delivery] cwc skip (${messageId}): ${built.skip}`);
        await markFailure(messageId, CWC_MESSAGE_STATUS.skipped);
        return { status: 'skipped', reason: built.skip };
      }
      const result = await enqueueCwcDeliveries([built.item], 'production', { ipHash });
      console.log(`[federal-delivery] cwc enqueue (${messageId}):`, JSON.stringify(result));
      const prior = result.existing.find((e) => e.outcome === 'already_delivered' || e.outcome === 'already_in_progress');
      return result.notFederalKeys.length > 0 ? { status: 'not_federal' }
        : result.blockedKeys.length > 0 ? { status: 'blocked' }
        : prior ? { status: prior.outcome as 'already_delivered' | 'already_in_progress' }
        : result.held > 0 ? { status: 'held' }
        : { status: 'queued' };
    } catch (e) {
      console.error(`[federal-delivery] cwc enqueue failed (${messageId}):`, (e as Error).message);
      await markFailure(messageId, CWC_MESSAGE_STATUS.failed);
      return { status: 'error' };
    }
  }

  // Webform delivery: a non-CWC senator whose own contact form we file
  // (flag-gated inside buildWebformQueueItem). Same outcome shape as cwc.
  if (body.delivery_status === 'webform_submitted' && body.cwc && body.legislator_level === 'federal') {
    try {
      const campaignRef = body.campaign_id ? `campaign-${body.campaign_id}` : `contact-${(body.issue_area + '-' + body.issue_subtopic).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const built = await buildWebformQueueItem(body, body.cwc, campaignRef, undefined, messageId, federalBasis);
      if (!built.ok) {
        console.log(`[federal-delivery] webform skip (${messageId}): ${built.skip}`);
        await markFailure(messageId, WEBFORM_MESSAGE_STATUS.skipped);
        return { status: 'skipped', reason: built.skip };
      }
      const r = await enqueueWebformDelivery(built.item, { ipHash });
      console.log(`[federal-delivery] webform enqueue (${messageId}): ${r.status}`);
      return { status: r.status };
    } catch (e) {
      console.error(`[federal-delivery] webform enqueue failed (${messageId}):`, (e as Error).message);
      await markFailure(messageId, WEBFORM_MESSAGE_STATUS.failed);
      return { status: 'error' };
    }
  }
  return undefined;
}
