import type { createAdminClient } from '@/lib/supabase';
import { actionKind, type ActionKind } from '@/lib/campaign-actions';
import type { CampaignPageCopy } from '@/lib/copy/campaign-page';

export interface OpenAction {
  slug: string;
  headline: string;
  kind: ActionKind;
}

/** The actions of a campaign that are still open, oldest first. */
export async function fetchOpenActions(
  admin: ReturnType<typeof createAdminClient>,
  campaignId: string,
): Promise<OpenAction[]> {
  const { data } = await admin
    .from('campaigns')
    .select('slug, headline, campaign_type')
    .eq('parent_campaign_id', campaignId)
    .eq('status', 'active')
    .eq('approval_status', 'approved')
    .order('created_at', { ascending: true });
  return ((data ?? []) as Array<{ slug: string; headline: string; campaign_type: string | null }>).map((r) => ({
    slug: r.slug,
    headline: r.headline,
    kind: actionKind(r.campaign_type),
  }));
}

/** The label under an action's name, in the campaign's language. */
export function kindLabel(kind: ActionKind, copy: CampaignPageCopy): string {
  return kind === 'story' ? copy.kindStory : kind === 'signon' ? copy.kindSignon : copy.kindLetter;
}
