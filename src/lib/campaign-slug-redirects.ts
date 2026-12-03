/**
 * Campaign slugs that were renamed, old to new.
 *
 * A weigh-in's URL is part of how the question is framed. Several were
 * written as a position ("demand-a-vote-on-...", "no-data-centers-...") on
 * pages that otherwise present both sides. When a slug is renamed in the
 * database, the old address has already been shared, so it goes here in the
 * same deploy and keeps working.
 *
 * Everything that takes a campaign slug from the public honors this map:
 *   - next.config.ts turns each entry into permanent (308) redirects for
 *     /campaign/<old>, /embed/<old> and /api/campaigns/<old>, including
 *     everything beneath them (the share image, the stance card, participate,
 *     sign, signatures).
 *   - routes that read a slug from the request body resolve it with
 *     resolveCampaignSlug() before the lookup.
 *
 * Rules for an entry: the key is the retired slug and the value is the slug
 * the campaign row has now. Add the entry when the row is renamed, not
 * before, or the old link redirects to a page that does not exist yet. Never
 * reuse a retired slug for a different campaign.
 *
 * This file has no imports on purpose: next.config.ts loads it.
 */
export const CAMPAIGN_SLUG_REDIRECTS: Record<string, string> = {
  // 'demand-a-vote-on-tariffs-7p3q8w': 'congressional-vote-on-tariffs-7p3q8w',
};

const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]*$/;
const MAX_HOPS = 5;

/**
 * The current slug for a requested one. A slug that was never renamed comes
 * back unchanged. A rename of a rename is followed to the end.
 */
export function resolveCampaignSlug(
  slug: string,
  map: Record<string, string> = CAMPAIGN_SLUG_REDIRECTS
): string {
  let current = slug;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const key = current.toLowerCase();
    const next = Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
    if (!next || next === current) return current;
    current = next;
  }
  // A loop in the map. Serve the slug that was asked for.
  return slug;
}

/** True when the slug has been renamed and a request for it should move. */
export function isRetiredCampaignSlug(slug: string, map: Record<string, string> = CAMPAIGN_SLUG_REDIRECTS): boolean {
  return resolveCampaignSlug(slug, map) !== slug;
}

export interface SlugRedirectRule {
  source: string;
  destination: string;
  permanent: true;
}

/** The public path prefixes that are keyed by a campaign slug. */
export const SLUG_KEYED_PREFIXES = ['/campaign', '/embed', '/api/campaigns'] as const;

/**
 * The map as Next.js redirect rules. `permanent: true` answers 308, which
 * keeps the method and body, so a POST from a page that was open during a
 * rename still lands. The query string is carried over by Next.
 *
 * Throws on a malformed map so a bad entry fails the build instead of
 * shipping a redirect loop.
 */
export function campaignSlugRedirectRules(
  map: Record<string, string> = CAMPAIGN_SLUG_REDIRECTS
): SlugRedirectRule[] {
  const rules: SlugRedirectRule[] = [];
  for (const [from, to] of Object.entries(map)) {
    if (!SLUG_SHAPE.test(from) || !SLUG_SHAPE.test(to)) {
      throw new Error(`campaign-slug-redirects: "${from}" -> "${to}" is not a pair of slugs.`);
    }
    const target = resolveCampaignSlug(from, map);
    if (target === from || Object.prototype.hasOwnProperty.call(map, target)) {
      throw new Error(`campaign-slug-redirects: "${from}" redirects in a loop.`);
    }
    for (const prefix of SLUG_KEYED_PREFIXES) {
      rules.push({
        source: `${prefix}/${from}/:rest*`,
        destination: `${prefix}/${target}/:rest*`,
        permanent: true,
      });
    }
  }
  return rules;
}
