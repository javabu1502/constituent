import { revalidatePath, revalidateTag } from 'next/cache';

/** Tag on every cached read of a campaign's counts (see public-counts.ts). */
export const CAMPAIGN_COUNTS_TAG = 'campaign-counts';

/**
 * Drop every cached page and count that lists or shows a campaign. Call it
 * from any route that creates, closes, reopens, edits or deletes one.
 *
 * Dynamic route patterns, not slugs: one call covers the dashboard and its
 * sub-pages, the actions lists, every campaign hub (so a parent's hub updates
 * when one of its actions changes), the public page, the report and analytics
 * pages, the embed, and the public organization list.
 *
 * Revalidating must never turn a finished write into a failed response.
 */
export function revalidateCampaignViews(): void {
  try {
    revalidatePath('/dashboard', 'layout');
    revalidatePath('/campaign/[slug]', 'layout');
    revalidatePath('/embed/[slug]', 'page');
    revalidatePath('/org/[slug]/actions', 'page');
    revalidateTag(CAMPAIGN_COUNTS_TAG);
  } catch (err) {
    console.error('[campaigns] revalidate failed:', err);
  }
}
