import type { SupabaseClient } from '@supabase/supabase-js';
import { ilikeExact, normalizeEmail } from '@/lib/return-link';

/**
 * Letters sent without an account carry only the email the writer typed.
 * That address was stored as typed (any case), while sign-in stores it in
 * lower case, so an exact match missed letters sent as "Jane@Example.com".
 * Match without regard to case; new rows are stored normalised.
 */
export async function claimLettersForEmail(
  admin: SupabaseClient,
  userId: string,
  email: string | null | undefined,
): Promise<void> {
  const clean = normalizeEmail(email);
  if (!clean) return;
  await admin
    .from('messages')
    .update({ user_id: userId })
    .is('user_id', null)
    .ilike('advocate_email', ilikeExact(clean));
}

export interface LetterDetails {
  name: string | null;
  email: string;
  city: string | null;
  state: string | null;
}

/** Details from the newest letter sent with this (already verified) email. */
export async function latestLetterDetails(
  admin: SupabaseClient,
  email: string | null | undefined,
): Promise<LetterDetails | null> {
  const clean = normalizeEmail(email);
  if (!clean) return null;
  const { data } = await admin
    .from('messages')
    .select('advocate_name, advocate_city, advocate_state')
    .ilike('advocate_email', ilikeExact(clean))
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return {
    name: (data.advocate_name as string | null) ?? null,
    email: clean,
    city: (data.advocate_city as string | null) ?? null,
    state: (data.advocate_state as string | null) ?? null,
  };
}
