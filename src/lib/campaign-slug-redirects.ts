/**
 * Campaign slugs that were renamed, old to new.
 *
 * A weigh-in's URL is part of how the question is framed. Several were
 * written as a position ("demand-a-vote-on-...", "no-data-centers-...") on
 * pages that otherwise present both sides. When a slug is renamed in the
 * database, the old address has already been shared, so it goes here and
 * keeps working.
 *
 * A redirect is conditional on the database, not on the deploy. The code
 * ships before the rename, so for a while only the OLD slug exists. Sending
 * that to the new slug would 404 every shared link. So:
 *   - src/middleware.ts redirects /campaign/<old>, /embed/<old> and
 *     /api/campaigns/<old> (and everything beneath them) with a 308, but only
 *     when a campaign with the NEW slug exists. Until then the old slug is
 *     served as it always was.
 *   - routes that read a slug from the request body look up both slugs with
 *     campaignSlugCandidates(), so they work in either state.
 *
 * Rules for an entry: the key is the retired slug and the value is the slug
 * the campaign row will have. Never reuse a retired slug for a different
 * campaign.
 *
 * This file has no imports on purpose: the middleware loads it.
 */
export const CAMPAIGN_SLUG_REDIRECTS: Record<string, string> = {
  'ban-congressional-stock-trading-8h4n6c': 'congressional-stock-trading-ban',
  'demand-a-vote-on-tariffs-7p3q8w': 'congress-approve-new-tariffs',
  'end-the-shutdown-cycle-pass-a-real-budget': 'automatic-funding-to-prevent-shutdowns',
  'humane-immigration-reform': 'dignity-act-immigration-reform',
  'no-data-centers-w7bwco': 'data-center-grid-costs',
  'pass-the-child-care-for-working-families-act-oz6pan': 'child-care-for-working-families-act',
  'protect-fed-independence': 'federal-reserve-gao-audit',
  'protect-healthcare-restore-aca-subsidies': 'enhanced-aca-subsidies-extension',
  'real-guardrails-for-ai-9k2m4x': 'federal-preemption-of-state-ai-laws',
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

/**
 * Both slugs a request might mean: the one asked for, and its renamed
 * successor if it has one. For `.in('slug', ...)` lookups, which then work
 * before and after the database rename.
 */
export function campaignSlugCandidates(slug: string, map: Record<string, string> = CAMPAIGN_SLUG_REDIRECTS): string[] {
  const target = resolveCampaignSlug(slug, map);
  return target === slug ? [slug] : [slug, target];
}

/** The public path prefixes that are keyed by a campaign slug. */
export const SLUG_KEYED_PREFIXES = ['/campaign', '/embed', '/api/campaigns'] as const;

export interface RetiredSlugHit {
  oldSlug: string;
  newSlug: string;
  /** The same path with the new slug in place of the old one. */
  destinationPath: string;
}

/**
 * Whether a request path is under a slug-keyed prefix with a retired slug.
 * Pure: it does not know whether the new slug exists yet. The caller must
 * check that before redirecting.
 */
export function retiredSlugHit(
  pathname: string,
  map: Record<string, string> = CAMPAIGN_SLUG_REDIRECTS
): RetiredSlugHit | null {
  for (const prefix of SLUG_KEYED_PREFIXES) {
    if (!pathname.startsWith(prefix + '/')) continue;
    const after = pathname.slice(prefix.length + 1);
    const slashAt = after.indexOf('/');
    const oldSlug = slashAt === -1 ? after : after.slice(0, slashAt);
    const tail = slashAt === -1 ? '' : after.slice(slashAt);
    const newSlug = resolveCampaignSlug(oldSlug, map);
    if (newSlug === oldSlug) return null;
    return { oldSlug, newSlug, destinationPath: `${prefix}/${newSlug}${tail}` };
  }
  return null;
}

/** Throws on a malformed map, so a bad entry fails a test instead of shipping a loop. */
export function assertValidSlugMap(map: Record<string, string> = CAMPAIGN_SLUG_REDIRECTS): void {
  for (const [from, to] of Object.entries(map)) {
    if (!SLUG_SHAPE.test(from) || !SLUG_SHAPE.test(to)) {
      throw new Error(`campaign-slug-redirects: "${from}" -> "${to}" is not a pair of slugs.`);
    }
    const target = resolveCampaignSlug(from, map);
    if (target === from || Object.prototype.hasOwnProperty.call(map, target)) {
      throw new Error(`campaign-slug-redirects: "${from}" redirects in a loop.`);
    }
  }
}
