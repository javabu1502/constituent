import { US_STATES } from '@/lib/constants';

/**
 * Who gets a campaign's or an action's letters, in words an organization can
 * read. One source for the create form, the campaign page and the action
 * page, so the three never describe the same rule differently.
 *
 * The rule itself lives in CampaignParticipate: a supporter writes only to
 * officials who represent their address. Narrowing to named officials, a
 * party or a committee never adds a recipient; it removes the ones who do not
 * match, and a supporter left with none cannot send a letter there.
 */

export type RecipientFilter = {
  type?: string;
  party?: string;
  chamber?: string;
  state?: string;
  officials?: { id: string; name?: string }[];
} | null;

export interface RecipientRule {
  /** Who the letters go to. */
  title: string;
  /** The rule for one supporter. */
  body: string;
  /** What a supporter with no matching official sees. Null when everyone has a recipient. */
  others: string | null;
}

/** What a supporter sees when none of their officials match. */
export function othersNote(hasParent: boolean): string {
  return hasParent
    ? 'Anyone else cannot send a letter in this action. They are sent to the campaign\'s general action, where they write to their own officials.'
    : 'Anyone else cannot send a letter here. They are asked to share the campaign.';
}

function ownOfficials(level: string | null | undefined, stateCode: string | null | undefined): string {
  const stateName = US_STATES.find((s) => s.code === (stateCode ?? '').toUpperCase())?.name;
  if (level === 'state') return stateName ? `Their own ${stateName} legislators` : 'Their own state legislators';
  if (level === 'local') return 'Their own local officials';
  if (level === 'both') return 'Their own members of Congress and state legislators';
  return 'Their own senators and representative in Congress';
}

export function recipientRule(c: {
  target_level?: string | null;
  bill_state?: string | null;
  target_filter?: RecipientFilter;
  /** The committee's name, when the caller has looked it up. */
  committeeName?: string | null;
  /** True for an action under a campaign. */
  hasParent: boolean;
  /** True when the organization gave an address that takes the letters of supporters with no match. */
  hasAddress?: boolean;
}): RecipientRule {
  const tf = c.target_filter ?? null;
  const others = c.hasAddress ? null : othersNote(c.hasParent);
  if (tf?.type === 'committee') {
    return {
      title: c.committeeName ?? 'A committee',
      body: 'A supporter can write only if one of their own officials sits on this committee.',
      others,
    };
  }
  if (tf?.type === 'officials' && tf.officials?.length) {
    const n = tf.officials.length;
    return {
      title: `${n} named official${n === 1 ? '' : 's'}`,
      body: `A supporter can write only if ${n === 1 ? 'this official represents' : 'one of these officials represents'} them.`,
      others,
    };
  }
  if (tf?.type === 'party' && tf.party) {
    const party = tf.party === 'D' ? 'Democrats' : tf.party === 'R' ? 'Republicans' : tf.party;
    return {
      title: `${party}${tf.chamber && tf.chamber !== 'both' ? ` in the ${tf.chamber}` : ''}`,
      body: 'A supporter can write only if one of their own officials is in this group.',
      others,
    };
  }
  return {
    title: ownOfficials(c.target_level, tf?.state ?? c.bill_state),
    body: 'Each supporter writes to the officials who represent their address.',
    others: null,
  };
}

/** The line under the choice in the create form, before anything is saved. */
export function targetModeNote(mode: 'all' | 'officials' | 'party', hasParent: boolean): string {
  if (mode === 'officials') {
    return `A supporter can write only if one of the officials you pick represents them. ${othersNote(hasParent)}`;
  }
  if (mode === 'party') {
    return `A supporter can write only if one of their own officials is in this party. ${othersNote(hasParent)}`;
  }
  return 'Each supporter writes to the officials who represent their address.';
}
