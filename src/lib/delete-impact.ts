/**
 * What deleting a campaign removes, in plain sentences. Pure, so the dialog's
 * wording is tested without a browser.
 *
 * Letters (`messages`) are never deleted: they stay in the organization's
 * records, detached from the campaign. Everything else that hangs off the
 * campaign and its actions goes with it.
 */
export interface DeleteImpact {
  /** Actions that sit under this campaign (0 for an action or a campaign with none). */
  actions: number;
  letters: number;
  stories: number;
  signatures: number;
  /** True when the thing being deleted is itself an action. */
  isAction: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function deleteImpactSentences(impact: DeleteImpact): { gone: string; kept: string | null; destroyed: string | null } {
  const { actions, letters, stories, signatures, isAction } = impact;

  const gone = isAction
    ? 'This deletes the action.'
    : actions > 0
      ? `This deletes the campaign and its ${plural(actions, 'action', 'actions')}.`
      : 'This deletes the campaign.';

  const kept =
    letters > 0
      ? `${plural(letters, 'letter stays', 'letters stay')} in your records but will no longer be linked to a campaign.`
      : null;

  const parts: string[] = [];
  if (stories > 0) parts.push(plural(stories, 'story', 'stories'));
  if (signatures > 0) parts.push(plural(signatures, 'signature', 'signatures'));
  const destroyed =
    parts.length === 0
      ? null
      : `${parts.join(' and ')} ${parts.length === 1 && (stories + signatures === 1) ? 'is' : 'are'} deleted and cannot be recovered.`;

  return { gone, kept, destroyed };
}

/** Shown when the numbers could not be loaded. Says the same things without them. */
export const DELETE_IMPACT_FALLBACK = {
  gone: 'This deletes the campaign and all of its actions.',
  kept: 'Letters stay in your records but will no longer be linked to a campaign.',
  destroyed: 'Stories and signatures are deleted and cannot be recovered.',
};
