import { campaignLegislatureState, type ActionKind } from '@/lib/campaign-actions';

/**
 * The address of the form that adds an action to a campaign. One builder for
 * the actions list and for the step right after a campaign is created, so
 * both hand the form the same facts about the campaign.
 */
export function addActionHref(
  campaign: {
    id: string;
    slug: string;
    headline: string;
    campaign_type?: string | null;
    target_level?: string | null;
    bill_level?: string | null;
    bill_state?: string | null;
    direction?: string | null;
  },
  kind: ActionKind,
  opts: {
    /** The campaign has no action every supporter can use yet. See general-action.ts. */
    needsGeneral?: boolean;
    /** Supporters with an email on file, for the "email everyone" line. */
    supporters?: number;
  } = {},
): string {
  const parent = `parent=${campaign.id}&parent_slug=${campaign.slug}&parent_name=${encodeURIComponent(campaign.headline)}`;
  if (kind === 'story') return `/campaign/create?type=storytelling&${parent}`;
  const state = campaignLegislatureState(campaign);
  const target = `&target=${campaign.target_level ?? 'federal'}${state ? `&state=${state}` : ''}`;
  // A sign-on action lists its signers by the same chambers as the campaign.
  if (kind === 'signon') return `/campaign/create?type=signon&${parent}${target}`;
  return `/campaign/create?type=advocacy&${parent}${target}${opts.needsGeneral ? '&general=0' : ''}${
    opts.supporters && opts.supporters > 0 ? `&supporters=${opts.supporters}` : ''
  }${campaign.campaign_type === 'topic' && !campaign.direction ? '&needs_direction=1' : ''}`;
}
