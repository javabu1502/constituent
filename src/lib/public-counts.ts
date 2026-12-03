import { unstable_cache } from 'next/cache';
import { createAdminClient } from '@/lib/supabase';
import { getInitiativeCounts } from '@/lib/campaign-counts';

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
  { revalidate: 60 },
);

export function publicCampaignCounts(campaignId: string): Promise<PublicCounts | null> {
  return cached(campaignId);
}
