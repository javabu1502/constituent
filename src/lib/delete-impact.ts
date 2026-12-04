/**
 * What deleting a campaign removes and keeps, in plain sentences. Pure, so the
 * dialog's wording is tested without a browser.
 *
 * Letters (`messages`) are never deleted: they stay in the organization's
 * records, detached. Stories and their permission and use records are never
 * deleted either: a story collection that holds stories is detached and closed
 * instead, and one that holds stories cannot itself be deleted.
 */
export interface DeleteImpact {
  /** Actions that will be deleted (those with no stories). */
  actions: number;
  letters: number;
  /** Signatures that go with the deleted actions. */
  signatures: number;
  /** Story collections under this campaign that are kept, detached and closed. */
  keptCollections: number;
  /** Every story row in those collections, whatever its status. */
  keptStories: number;
  /** Every story row on the thing being deleted itself. Above zero, it cannot be deleted. */
  ownStories: number;
  /** True when the thing being deleted is itself an action. */
  isAction: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function deleteImpactSentences(impact: DeleteImpact): {
  blocked: string | null;
  gone: string;
  kept: string | null;
  destroyed: string | null;
  storiesKept: string | null;
} {
  const { actions, letters, signatures, keptCollections, keptStories, ownStories, isAction } = impact;

  const blocked =
    ownStories > 0
      ? `This story collection has ${plural(ownStories, 'story', 'stories')}, so it cannot be deleted. Close it to stop collecting new ones. The ${ownStories === 1 ? 'story and its permissions are' : 'stories and their permissions are'} kept.`
      : null;

  const gone = isAction
    ? 'This deletes the action.'
    : actions > 0
      ? `This deletes the campaign and its ${plural(actions, 'action', 'actions')}.`
      : 'This deletes the campaign.';

  const kept =
    letters > 0
      ? `${plural(letters, 'letter stays', 'letters stay')} in your records but will no longer be linked to a campaign.`
      : null;

  const destroyed =
    signatures > 0
      ? `${plural(signatures, 'signature is', 'signatures are')} deleted and cannot be recovered.`
      : null;

  const storiesKept =
    keptCollections > 0
      ? `Its ${keptCollections === 1 ? 'story collection' : `${keptCollections} story collections`} and ${plural(keptStories, 'story', 'stories')} are kept as ${keptCollections === 1 ? 'a closed story collection' : 'closed story collections'} on your dashboard.`
      : null;

  return { blocked, gone, kept, destroyed, storiesKept };
}

/** Shown when the numbers could not be loaded. Says the same things without them. */
export const DELETE_IMPACT_FALLBACK = {
  blocked: null,
  gone: 'This deletes the campaign and its actions.',
  kept: 'Letters stay in your records but will no longer be linked to a campaign.',
  destroyed: 'Signatures are deleted and cannot be recovered.',
  storiesKept: 'Any story collection that holds stories is kept as a closed story collection on your dashboard.',
};
