import type { createAdminClient } from '@/lib/supabase';

/**
 * What the public trends counts may include. Shared by /api/trends and
 * /api/trends/top-reps so the two can never disagree again: until
 * 2026-12-02 top-reps had none of these filters, and seeded demo letters
 * addressed to real House members showed on the homepage as real ones.
 */

type Db = ReturnType<typeof createAdminClient>;

/** Us testing the form, and the canary that runs against production. */
export const OPERATOR_EMAILS = ['jvbusker@gmail.com', 'jared@mydemocracy.app', 'advocacy@mydemocracy.app'];
export const TEST_NAMES = ['Test Verification', 'Jane doe', 'Canary', 'Canary Check', 'Jane Canary'];

/**
 * Rows that never reached anyone: a draft, a click that started a send, and
 * deliveries that failed, were refused, blocked or skipped. "Messages sent"
 * counted all of these.
 */
export const NOT_SENT_STATUSES = [
  'drafted', 'initiated',
  'cwc_failed', 'cwc_refused', 'cwc_blocked',
  'webform_failed', 'webform_blocked', 'webform_skipped',
  // The payload could not be built. Its twin, webform_skipped, was always
  // here; delivery-status.ts files both as not delivered.
  'cwc_skipped',
];

/** PostgREST `.or()` that drops demo- campaigns, or null when there are none. */
export async function demoCampaignFilter(db: Db): Promise<string | null> {
  const { data } = await db.from('campaigns').select('id').like('slug', 'demo-%');
  const ids = (data ?? []).map((c) => c.id as string);
  return ids.length ? `campaign_id.is.null,campaign_id.not.in.(${ids.join(',')})` : null;
}

/**
 * Real people, really sent. Applies every filter the public counts need.
 * Typed loosely because the Supabase builder generics do not survive a
 * helper; the callers only chain filters on the result.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function realSends<T>(q: T, demoFilter: string | null): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let b = q as any;
  if (demoFilter) b = b.or(demoFilter);
  return b
    // An anonymous send has no address, and that is a real send.
    .or(`advocate_email.is.null,advocate_email.not.in.(${OPERATOR_EMAILS.join(',')})`)
    .or('advocate_email.is.null,advocate_email.like.*@*')
    .or(`advocate_name.is.null,advocate_name.not.in.(${TEST_NAMES.map((n) => `"${n}"`).join(',')})`)
    // Reconstructed backfill rows (2026-07-17) carry a blank name and folded
    // into one "person" per issue.
    .or('advocate_name.is.null,advocate_name.neq.""')
    .or(`delivery_status.is.null,delivery_status.not.in.(${NOT_SENT_STATUSES.join(',')})`);
}

/**
 * The same exclusions as realSends, applied to a row already in memory. The
 * organization screens read rows and count them in code, so they cannot chain
 * the PostgREST filters above. They call this instead, and it reads the same
 * OPERATOR_EMAILS and TEST_NAMES, so the public count and an organization's
 * count cannot disagree about who is a test.
 *
 * True means leave the row out: one of our own addresses, a test name, an
 * address with no "@", or a reconstructed backfill row with a blank name. An
 * anonymous send (no address, or no name recorded at all) is a real send.
 */
export function isOperatorOrTestSender(row: {
  advocate_email?: string | null;
  advocate_name?: string | null;
}): boolean {
  const email = (row.advocate_email ?? '').trim().toLowerCase();
  if (email) {
    if (OPERATOR_EMAILS.includes(email)) return true;
    if (!email.includes('@')) return true;
  }
  if (row.advocate_name !== null && row.advocate_name !== undefined) {
    const name = row.advocate_name.trim();
    if (name === '') return true;
    if (TEST_NAMES.includes(name)) return true;
  }
  return false;
}

/** Who sent it, as well as we can tell without storing anything new. */
export function senderKey(row: {
  advocate_email?: string | null;
  advocate_name?: string | null;
  advocate_city?: string | null;
  advocate_state?: string | null;
}): string {
  const email = (row.advocate_email ?? '').trim().toLowerCase();
  if (email) return `e:${email}`;
  return [row.advocate_name, row.advocate_city, row.advocate_state]
    .map((p) => (p ?? '').trim().toLowerCase())
    .join('|');
}
