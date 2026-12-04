/**
 * One place that decides whose position a campaign letter carries. The guide
 * and the drafter both call it.
 *
 *   fixed campaign (the organization set support or oppose)
 *     + nothing contrary said        -> the campaign's position
 *     + a clearly contrary statement -> contrary: no guide questions, no letter
 *   open campaign (an official weigh-in with no direction)
 *     + a stated view                -> the person's view
 *     + none (declined or never said) -> none: the letter states no position
 *
 * The person's view is read from their own words by markers only (detectStance),
 * latest explicit statement wins, so a person who changes their mind resumes.
 */
import { detectStance, detectViewOfCampaign } from './guide-engine';

export interface StanceCampaign {
  is_official?: boolean | null;
  direction?: string | null;
  parent_campaign_id?: string | null;
}

export type Resolved =
  | { kind: 'campaign'; stance: 'support' | 'oppose' }
  | { kind: 'contrary'; stance: 'support' | 'oppose' }
  | { kind: 'person'; stance: 'support' | 'oppose' }
  | { kind: 'none'; stance: null };

/** The organization fixed a side. An official weigh-in with no direction leaves it to the person. */
export const hasFixedPosition = (c: StanceCampaign): boolean => c.direction === 'support' || c.direction === 'oppose';

export function resolveCampaignStance(
  campaign: StanceCampaign,
  messages: ReadonlyArray<{ role: string; content: string }>,
  /** A side the stance step already recorded for an open campaign. */
  recorded?: 'support' | 'oppose' | 'undecided' | null,
): Resolved {
  if (hasFixedPosition(campaign)) {
    const dir = campaign.direction as 'support' | 'oppose';
    // Read against the campaign's own direction: on a campaign against a bill, opposing the bill agrees with it.
    return detectViewOfCampaign(messages, dir) === 'disagree' ? { kind: 'contrary', stance: dir === 'support' ? 'oppose' : 'support' } : { kind: 'campaign', stance: dir };
  }
  const said = detectStance(messages);
  // An official weigh-in, or an action that takes no position, leaves the view to the person.
  if (!campaign.is_official && !campaign.parent_campaign_id) return { kind: 'none', stance: null };
  const own = recorded === 'support' || recorded === 'oppose' ? recorded : said;
  return own ? { kind: 'person', stance: own } : { kind: 'none', stance: null };
}
