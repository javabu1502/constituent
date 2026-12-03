import { unstable_cache } from 'next/cache';
import { createAdminClient } from '@/lib/supabase';
import { getInitiativeCounts } from '@/lib/campaign-counts';
import { CAMPAIGN_COUNTS_TAG } from '@/lib/revalidate-campaign';

/**
 * The numbers a public campaign page shows as social proof: the same counts the
 * campaign hub reads (people, letters, stories, signatures across the campaign
 * and its actions), not the stored counters. Cached for a minute so a busy
 * page does not read every row per visitor. Null when the rows cannot be read,
 * so the page falls back to what it showed before.
 */
export interface PublicCounts {
  participants: number;
  messages: number;
  stories: number;
  signatures: number;
}

const cached = unstable_cache(
  async (campaignId: string): Promise<PublicCounts | null> => {
    try {
      const c = await getInitiativeCounts(createAdminClient(), campaignId);
      return { participants: c.participants, messages: c.messages, stories: c.stories, signatures: c.signatures };
    } catch {
      return null;
    }
  },
  ['public-campaign-counts'],
  { revalidate: 60, tags: [CAMPAIGN_COUNTS_TAG] },
);

export function publicCampaignCounts(campaignId: string): Promise<PublicCounts | null> {
  return cached(campaignId);
}

/**
 * Which figure feeds which sentence on a public campaign page. The line under
 * the bar ("N people have written so far") and the bar itself take people. The
 * letters figure feeds only "N letters to officials". A story page's "people
 * have shared" takes storytellers. With no shared counts (an official
 * weigh-in, or a failed read) the stored counters are used as before.
 */
export function proofFigures(
  isStory: boolean,
  shared: PublicCounts | null,
  stored: { actionCount: number; storyCount: number },
) {
  return {
    letters: shared ? shared.messages : stored.actionCount,
    stories: shared ? shared.stories : stored.storyCount,
    storytellers: shared ? shared.participants : stored.storyCount,
    progress: isStory ? (shared ? shared.participants : stored.storyCount) : shared ? shared.participants : stored.actionCount,
  };
}
