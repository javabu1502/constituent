import { createHash } from 'node:crypto';
import type { createAdminClient } from '@/lib/supabase';

/**
 * Repeat letters to one office (House CWC standards § A.12(a)(i): "not
 * transmitting duplicate messages").
 *
 * The queue's own key is built from the exact text, so it only catches the
 * same letter sent twice word for word. The rule here, set by Jared
 * 2026-12-08:
 *  - In a campaign, a person reaches each office once. A second letter for
 *    the same campaign to the same office is a duplicate, however different.
 *  - Outside a campaign, a letter that is 90% or more the same words as one
 *    the same person sent the same office in the last 7 days is a duplicate.
 *    A different letter is never blocked.
 * A refused or failed earlier attempt does not count: the office never got it.
 */

type DbClient = ReturnType<typeof createAdminClient>;

export const NEAR_DUPLICATE_SIMILARITY = 0.9;
export const NEAR_DUPLICATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** States in which the office has the letter or will get it. */
const LIVE_STATES = ['queued', 'leased', 'held', 'sent', 'routed'];

export function senderHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

/**
 * Share of words the two letters have in common, counting repeats, over the
 * longer letter. 1 = the same words; an added paragraph lowers it.
 */
export function wordOverlap(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  const longer = Math.max(wa.length, wb.length);
  if (longer === 0) return 0;
  const counts = new Map<string, number>();
  for (const w of wa) counts.set(w, (counts.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wb) {
    const n = counts.get(w) ?? 0;
    if (n > 0) {
      shared++;
      counts.set(w, n - 1);
    }
  }
  return shared / longer;
}

export interface DuplicateCheck {
  messageKey: string;
  officeCode: string;
  environment: string;
  senderHash: string;
  campaignRef: string | null;
  body: string;
}

export interface DuplicateFound {
  /** The earlier queue row's status, so the caller can say delivered or on its way. */
  status: string;
  reason: 'same_campaign' | 'near_identical';
}

export async function findDuplicate(
  db: DbClient,
  c: DuplicateCheck,
  now: number = Date.now(),
): Promise<DuplicateFound | null> {
  let q = db
    .from('cwc_send_queue')
    .select('message_key, status, created_at, delivery')
    .eq('sender_hash', c.senderHash)
    .eq('office_code', c.officeCode)
    .eq('environment', c.environment)
    .neq('message_key', c.messageKey)
    .in('status', LIVE_STATES);
  q = c.campaignRef
    ? q.eq('campaign_ref', c.campaignRef)
    : q.is('campaign_ref', null).gte('created_at', new Date(now - NEAR_DUPLICATE_WINDOW_MS).toISOString());
  const { data, error } = await q.limit(50);
  if (error) throw new Error(`cwc_send_queue duplicate lookup failed: ${error.message}`);
  const rows = (data ?? []) as Array<{ status: string; delivery: { message?: { constituentMessage?: string; organizationStatement?: string } } | null }>;
  if (rows.length === 0) return null;
  // Prefer reporting a delivered row: "the office already has it" is the truest answer.
  const pick = (list: typeof rows) => list.find((r) => r.status === 'sent') ?? list[0];
  if (c.campaignRef) return { status: pick(rows).status, reason: 'same_campaign' };
  const near = rows.filter(
    (r) => wordOverlap(c.body, r.delivery?.message?.constituentMessage ?? r.delivery?.message?.organizationStatement ?? '') >= NEAR_DUPLICATE_SIMILARITY,
  );
  return near.length > 0 ? { status: pick(near).status, reason: 'near_identical' } : null;
}
