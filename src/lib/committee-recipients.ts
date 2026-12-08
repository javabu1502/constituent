/**
 * Who a letter on a committee action goes to.
 *
 * 'always' is how every campaign has worked: the supporter's officials who sit
 * on the committee, plus every address the organization added.
 *
 * 'when_no_member' follows one rule: when any of the supporter's own officials
 * sit on the committee the letters go to them and not to the added address.
 * When none does, the letter goes to the added address only.
 *
 * The function is pure so the participate flow and its tests make the same
 * decision. It never returns an empty result when an address exists.
 */
export type RecipientsMode = 'always' | 'when_no_member';

export type RoutingReason = 'always' | 'members' | 'none_on_committee' | 'unplaced' | 'roster_unavailable';

export function recipientsMode(filter: { recipients_mode?: string | null } | null | undefined): RecipientsMode {
  return filter?.recipients_mode === 'when_no_member' ? 'when_no_member' : 'always';
}

export interface CommitteeDecision<T> {
  /** The supporter's own officials that get a letter. */
  officials: T[];
  /** Whether the organization's added addresses get the letter too. */
  includeAddresses: boolean;
  reason: RoutingReason;
}

export function decideCommitteeRecipients<T extends { id: string }>(input: {
  mode: RecipientsMode;
  /** The supporter's officials, already narrowed to the committee's level. */
  candidates: T[];
  /** Ids on the committee. Null when the membership data could not be read. */
  roster: Iterable<string> | null;
  hasAddresses: boolean;
  /** False when the street could not be placed, so the officials are incomplete. */
  placed: boolean;
}): CommitteeDecision<T> {
  const roster = input.roster ? new Set(input.roster) : null;
  const members = roster ? input.candidates.filter((o) => roster.has(o.id)) : [];

  if (input.mode !== 'when_no_member' || !input.hasAddresses) {
    return { officials: members, includeAddresses: true, reason: 'always' };
  }
  if (!roster) {
    console.warn('[committee-recipients] membership unavailable; sending to the committee address');
    return { officials: [], includeAddresses: true, reason: 'roster_unavailable' };
  }
  if (members.length > 0) return { officials: members, includeAddresses: false, reason: 'members' };
  return { officials: [], includeAddresses: true, reason: input.placed ? 'none_on_committee' : 'unplaced' };
}

/**
 * What the action form sends for the address rule. Only a committee action
 * with an address has a rule; everywhere else every letter goes to every
 * address, which is what the form says there.
 */
export function recipientsModePayload(input: {
  committeeAction: boolean;
  addressCount: number;
  mode: RecipientsMode;
}): { recipients_mode?: RecipientsMode } {
  return input.committeeAction && input.addressCount > 0 ? { recipients_mode: input.mode } : {};
}

/** The two rules, as the action form and the action page word them. The first is the default. */
export const COMMITTEE_ADDRESS_RULES: ReadonlyArray<readonly [RecipientsMode, string]> = [
  ['when_no_member', 'Send to the committee address only when none of the supporter’s legislators sit on the committee'],
  ['always', 'Send every letter to the committee address as well'],
];
