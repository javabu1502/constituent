import type { createAdminClient } from '@/lib/supabase';

/**
 * An organisation's name, logo, colour and website, as they are NOW.
 *
 * Campaigns copy these from the profile once, when they are created, so an
 * organisation that added its logo after launching had unbranded campaigns
 * for good. Reads resolve the profile's current values instead and fall back
 * to what the campaign stored. Nothing is written back: the stored copy
 * stays as the fallback and for campaigns whose owner has no profile values.
 */
type Db = ReturnType<typeof createAdminClient>;

export interface Branding {
  org_name: string | null;
  org_url: string | null;
  org_logo_url: string | null;
  brand_color: string | null;
}

/**
 * RFC 2606 reserves these for documentation, so no organisation owns them. A
 * seeded profile carried https://example.org and Settings showed it as the
 * organisation's real website.
 */
const RESERVED_HOST = /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/i;

export function isPlaceholderUrl(value: string | null | undefined): boolean {
  const v = (value ?? '').trim();
  if (!v) return false;
  try {
    return RESERVED_HOST.test(new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`).hostname);
  } catch {
    return false;
  }
}

/** The URL to show or save, or null when it is empty or a placeholder. */
export function realOrgUrl(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  return v && !isPlaceholderUrl(v) ? v : null;
}

function pick(current: string | null | undefined, stored: string | null | undefined): string | null {
  const c = (current ?? '').trim();
  if (c) return c;
  const s = (stored ?? '').trim();
  return s || null;
}

/** Pure: the profile's current values win, the campaign's stored ones back them up. */
export function mergeBranding(
  stored: Partial<Branding>,
  profile: Partial<Branding> | null | undefined,
): Branding {
  return {
    org_name: pick(profile?.org_name, stored.org_name),
    org_url: realOrgUrl(pick(profile?.org_url, stored.org_url)),
    org_logo_url: pick(profile?.org_logo_url, stored.org_logo_url),
    brand_color: pick(profile?.brand_color, stored.brand_color),
  };
}

/**
 * The campaign with the organisation's current branding applied. Official
 * My Democracy campaigns keep their own, and a failed lookup returns the
 * campaign untouched: branding must never take a page down.
 */
export async function withCurrentBranding<T extends Partial<Branding> & { org_user_id?: string | null; is_official?: boolean | null }>(
  db: Db,
  campaign: T,
): Promise<T> {
  if (!campaign.org_user_id || campaign.is_official) return campaign;
  try {
    const { data } = await db
      .from('profiles')
      .select('org_name, org_url, org_logo_url, brand_color, account_type')
      .eq('user_id', campaign.org_user_id)
      .maybeSingle();
    if (!data || data.account_type !== 'organization') return campaign;
    return { ...campaign, ...mergeBranding(campaign, data as Partial<Branding>) };
  } catch {
    return campaign;
  }
}
