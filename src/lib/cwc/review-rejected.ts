import type { createAdminClient } from '@/lib/supabase';

type DbClient = ReturnType<typeof createAdminClient>;

/** Marks a queue row a reviewer rejected, so no later view reads it as an address refusal. */
export const REVIEW_REJECTED = 'rejected in review';

/**
 * Message keys a reviewer has rejected. A rejected letter ends as a refused
 * queue row exactly like an address refusal, so the queue row alone cannot
 * tell the two apart, and a resend must not undo a human's rejection.
 */
export async function reviewRejectedKeys(db: DbClient, keys: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (keys.length === 0) return out;
  const { data, error } = await db
    .from('message_compliance')
    .select('message_key')
    .in('message_key', keys)
    .eq('review_decision', 'rejected');
  // Fail closed: if the audit table cannot be read, treat nothing as sendable
  // that we cannot vouch for.
  if (error) throw new Error(`message_compliance lookup failed: ${error.message}`);
  for (const r of (data ?? []) as Array<{ message_key: string }>) out.add(r.message_key);
  return out;
}

