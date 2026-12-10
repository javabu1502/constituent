/**
 * What a child of a campaign can be. A letter action writes to officials, a
 * story action collects stories, and a sign-on action collects signatures.
 * Screens that list a campaign's children ask this file what kind each one is
 * and which count belongs to it.
 */

export type ActionKind = 'letter' | 'story' | 'signon';

/** The kind of action a `campaign_type` makes. Anything not story or sign-on writes letters. */
export function actionKind(campaignType: string | null | undefined): ActionKind {
  if (campaignType === 'storytelling') return 'story';
  if (campaignType === 'signon') return 'signon';
  return 'letter';
}

/**
 * The state legislature a campaign writes to, or null when it writes to
 * Congress or to no single state. A campaign on a state bill has one, and so
 * does a campaign to a state legislature with no bill: that second case used
 * to be missed, so its committee actions offered Congress's committees.
 */
export function campaignLegislatureState(campaign: {
  bill_level?: string | null;
  bill_state?: string | null;
  target_level?: string | null;
}): string | null {
  const state = (campaign.bill_state ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state)) return null;
  return campaign.bill_level === 'state' || (!campaign.bill_level && campaign.target_level === 'state') ? state : null;
}

export function isLetterAction(campaignType: string | null | undefined): boolean {
  return actionKind(campaignType) === 'letter';
}

/** The label under an action's name. */
export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
  letter: 'Write to your officials',
  story: 'Share your story',
  signon: 'Sign-on letter',
};

/** The number an action shows, with its unit: letters sent, stories or signatures. */
export function actionCountLine(
  kind: ActionKind,
  counts: { messages: number; stories: number; signatures: number },
): { value: number; unit: string } {
  if (kind === 'story') return { value: counts.stories, unit: counts.stories === 1 ? 'story' : 'stories' };
  if (kind === 'signon') return { value: counts.signatures, unit: counts.signatures === 1 ? 'signature' : 'signatures' };
  return { value: counts.messages, unit: counts.messages === 1 ? 'letter sent' : 'letters sent' };
}

/** A campaign that only holds actions. It has no letter, story or signing flow of its own. */
export function isTopic(campaignType: string | null | undefined): boolean {
  return campaignType === 'topic';
}

/**
 * The action a top-level campaign row is itself. A topic is only a container,
 * so it has none; every other row is its own first action.
 */
export function ownAction<T extends { campaign_type: string | null | undefined }>(row: T): T | null {
  return isTopic(row.campaign_type) ? null : row;
}

/** All the actions of a campaign: its own (when it has one) followed by its children. */
export function actionsOf<T extends { campaign_type: string | null | undefined }>(campaign: T, children: T[]): T[] {
  const own = ownAction(campaign);
  return own ? [own, ...children] : [...children];
}
