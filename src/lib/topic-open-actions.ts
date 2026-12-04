import type { createAdminClient } from '@/lib/supabase';
import { actionKind, type ActionKind } from '@/lib/campaign-actions';
import type { CampaignPageCopy } from '@/lib/copy/campaign-page';
import { clipAtSentence } from '@/lib/clip-sentence';

export interface OpenAction {
  slug: string;
  headline: string;
  /** One or two sentences on what this action is about, in the organization's words. */
  summary: string | null;
  kind: ActionKind;
}

/** The actions of a campaign that are still open, oldest first. */
export async function fetchOpenActions(
  admin: ReturnType<typeof createAdminClient>,
  campaignId: string,
  campaignDescription?: string | null,
): Promise<OpenAction[]> {
  const { data } = await admin
    .from('campaigns')
    .select('slug, headline, description, campaign_type')
    .eq('parent_campaign_id', campaignId)
    .eq('status', 'active')
    .eq('approval_status', 'approved')
    .order('created_at', { ascending: true });
  return ((data ?? []) as Array<{ slug: string; headline: string; description: string | null; campaign_type: string | null }>).map((r) => ({
    slug: r.slug,
    headline: r.headline,
    // A title like "Ask your Representative to cosponsor H.R. 2184" does not
    // say what the bill is. The organization's own description does.
    summary: actionSummary(r.headline, r.description, campaignDescription),
    kind: actionKind(r.campaign_type),
  }));
}

const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9áéíóúñü ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2);

/**
 * The line under an action's title. The action's own description when it
 * says something the title does not; otherwise nothing. What the bill is
 * comes from `listIntro`, shown once above the list.
 * An older action's description is often its title again plus "A stage of
 * the ... campaign", which tells a visitor nothing.
 */
export function actionSummary(
  headline: string,
  description: string | null | undefined,
  campaignDescription: string | null | undefined,
): string | null {
  const own = (description ?? '').trim();
  if (own) {
    const title = new Set(words(headline));
    const extra = words(own.replace(/a (stage|step) of the .* campaign\.?/i, '')).filter((w) => !title.has(w));
    if (extra.length >= 4) return clipAtSentence(own, 160);
  }
  // The actions of one campaign are about the same bill, so the campaign's
  // description is shown once above the list, not under every row.
  void campaignDescription;
  return null;
}

/** The label under an action's name, in the campaign's language. */
export function kindLabel(kind: ActionKind, copy: CampaignPageCopy): string {
  return kind === 'story' ? copy.kindStory : kind === 'signon' ? copy.kindSignon : copy.kindLetter;
}

/** One line above the list saying what these actions are about. */
export function listIntro(campaignDescription: string | null | undefined): string | null {
  return clipAtSentence((campaignDescription ?? '').trim(), 160);
}
