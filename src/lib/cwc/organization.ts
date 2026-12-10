import type { createAdminClient } from '@/lib/supabase';
import { FIELD_LIMITS } from './constants';
import type { OrganizationInfo } from './types';

type DbClient = ReturnType<typeof createAdminClient>;

/**
 * The sponsoring organization for a letter written in an organization's
 * campaign, for the CWC <Organization> and <OrganizationAbout> tags. Only the
 * name and the org's own description go to Congress; no contact person, email
 * or phone (Jared, 2026-12-08). My Democracy stays the delivery agent.
 *
 * Returns undefined for My Democracy's own campaigns, for an account that is
 * not an organization, and on any lookup failure: these tags are optional and
 * must never stop a letter.
 */
export async function campaignOrganization(db: DbClient, campaignId: string | null | undefined): Promise<OrganizationInfo | undefined> {
  if (!campaignId) return undefined;
  try {
    const { data: camp } = await db
      .from('campaigns')
      .select('org_user_id, is_official')
      .eq('id', campaignId)
      .maybeSingle();
    if (!camp?.org_user_id || camp.is_official) return undefined;
    const { data: profile } = await db
      .from('profiles')
      .select('org_name, org_about, account_type')
      .eq('user_id', camp.org_user_id)
      .maybeSingle();
    if (!profile || profile.account_type !== 'organization') return undefined;
    return organizationInfo(profile.org_name, profile.org_about);
  } catch {
    return undefined;
  }
}

/** Name and about, each dropped when it falls outside the schema's lengths. */
export function organizationInfo(name: string | null | undefined, about: string | null | undefined): OrganizationInfo | undefined {
  const n = (name ?? '').replace(/\s+/g, ' ').trim();
  if (n.length < FIELD_LIMITS.organizationMin) return undefined;
  const a = trimToWords((about ?? '').replace(/\s+/g, ' ').trim(), FIELD_LIMITS.organizationAboutMax);
  return a.length >= FIELD_LIMITS.organizationAboutMin ? { name: n, about: a } : { name: n };
}

/** At most `max` characters, cut at a word and never inside a character. */
function trimToWords(text: string, max: number): string {
  if (text.length <= max) return text;
  // Whole characters only, measured in UTF-16 units as the renderer slices.
  const chars = Array.from(text);
  while (chars.join('').length > max - 1) chars.pop();
  const cut = chars.join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}
