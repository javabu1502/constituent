import { fetchAllRowsIn } from '@/lib/paged';

/**
 * Which letters an organization may read.
 *
 * A letter is readable by the organization running the campaign only when its
 * row has share_with_org = true. Every other row, including every row sent
 * before the column existed, is not shared.
 *
 * Each read here treats an error as "nothing is shared". The column may not
 * exist yet on a database that has not had its migration, and an organization
 * page must never fail or widen what it shows because of that.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

/** Message ids (with the letter text, when asked) that are shared with the organization. */
export async function fetchSharedLetters(
  db: Db,
  campaignIds: string[],
  withText: boolean,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (campaignIds.length === 0) return out;
  try {
    const rows = await fetchAllRowsIn<{ id: string; message_body?: string | null }>(campaignIds, (slice, from, to) =>
      db
        .from('messages')
        .select(withText ? 'id, message_body' : 'id')
        .in('campaign_id', slice)
        .eq('share_with_org', true)
        .order('id')
        .range(from, to),
    );
    if (!rows) return out;
    for (const r of rows) out.set(String(r.id), withText ? String(r.message_body ?? '') : '');
  } catch {
    return new Map();
  }
  return out;
}

/** One letter, only if it belongs to these campaigns and is shared. Otherwise null. */
export async function fetchSharedLetter(db: Db, campaignIds: string[], messageId: string): Promise<string | null> {
  try {
    const { data, error } = await db
      .from('messages')
      .select('message_body')
      .eq('id', messageId)
      .in('campaign_id', campaignIds)
      .eq('share_with_org', true)
      .maybeSingle();
    if (error || !data) return null;
    const text = String((data as { message_body?: string | null }).message_body ?? '').trim();
    return text || null;
  } catch {
    return null;
  }
}
