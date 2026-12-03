/**
 * What a roster refresh is allowed to throw away.
 *
 * The state snapshots in src/data/states are rebuilt from the OpenStates
 * people repository. Rebuilding from scratch means the snapshot is only ever
 * as good as upstream was on the day of the run, and upstream regresses: on
 * 2026-12-02 it had dropped the capitol office and phone of 65 sitting
 * Wisconsin legislators who had both a month earlier. It also lags. Nevada
 * seats its legislators the day after the election, and four weeks later
 * upstream carried no email for any of the thirteen new members, although the
 * Legislature's own site published all of them.
 *
 * So a refresh merges instead of replacing:
 *
 *   1. A member in the same seat as last time keeps any contact field that
 *      upstream has gone blank on. Same person id, same chamber, same
 *      district. A member who changed seats keeps nothing, because the email,
 *      phone and office belong to the seat they left.
 *   2. Hand-verified corrections in src/data/state-legislator-overrides.json
 *      are applied on top, each with the official page it was read from.
 *      They are tied to a person in a seat, so they stop applying on their
 *      own when that person leaves it. They are applied before rule 1.
 *
 * One consequence of rule 1: deleting a correction does not remove its value
 * from a snapshot that already has it. To take back a wrong value, delete the
 * correction and clear the field in the state file as well.
 *
 * Pure functions, no file access, so the rules can be tested.
 */

export interface RosterMember {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  chamber: string;
  district: string;
  party: string;
  email?: string;
  phone?: string;
  photoUrl?: string;
  website?: string;
  office?: string;
  districtOffice?: string;
  districtPhone?: string;
  wikipediaUrl?: string;
  ballotpediaUrl?: string;
  twitter?: string;
  facebook?: string;
}

/** Fields a member keeps when upstream stops publishing them. Identity fields
 *  (name, party, chamber, district) always come from upstream. */
export const CARRIED_FIELDS = [
  'email', 'phone', 'photoUrl', 'website', 'office', 'districtOffice',
  'districtPhone', 'wikipediaUrl', 'ballotpediaUrl', 'twitter', 'facebook',
] as const;
export type CarriedField = (typeof CARRIED_FIELDS)[number];

export interface RosterOverride {
  /** Two-letter state code. */
  state: string;
  /** OpenStates person id. */
  id: string;
  /** The seat the correction was verified for. */
  chamber: string;
  district: string;
  /** For the reader. Matching is on id and seat, never on a name. */
  name: string;
  /** Fields to set. Wins over upstream while the person holds this seat. */
  set?: Partial<Record<CarriedField, string>>;
  /** The official body lists this seat as vacant: drop the member. */
  vacant?: boolean;
  /** The official page the correction was read from. */
  source: string;
  /** YYYY-MM-DD the page was read. */
  verifiedAt: string;
  reason?: string;
}

const sameSeat = (a: { chamber: string; district: string }, b: { chamber: string; district: string }) =>
  a.chamber === b.chamber && a.district === b.district;

/**
 * Keep what upstream dropped, for members who have not moved.
 * Returns the merged roster and how many fields were kept, by field.
 */
export function carryForward<T extends RosterMember>(
  fresh: T[],
  previous: RosterMember[],
): { members: T[]; kept: Partial<Record<CarriedField, number>> } {
  const before = new Map(previous.map((m) => [m.id, m]));
  const kept: Partial<Record<CarriedField, number>> = {};
  const members = fresh.map((member) => {
    const prior = before.get(member.id);
    if (!prior || !sameSeat(prior, member)) return member;
    const merged = { ...member };
    for (const field of CARRIED_FIELDS) {
      if (!merged[field] && prior[field]) {
        merged[field] = prior[field];
        kept[field] = (kept[field] ?? 0) + 1;
      }
    }
    return merged;
  });
  return { members, kept };
}

/**
 * Apply the hand-verified corrections for one state.
 *
 * `notes` says what a person should look at: a correction upstream now agrees
 * with (delete it), one upstream now contradicts (re-verify it), or one whose
 * person has left the seat (delete it).
 */
export function applyOverrides<T extends RosterMember>(
  members: T[],
  overrides: RosterOverride[],
  state: string,
): { members: T[]; notes: string[] } {
  const notes: string[] = [];
  const mine = overrides.filter((o) => o.state.toUpperCase() === state.toUpperCase());
  const byId = new Map(mine.map((o) => [o.id, o]));
  const seen = new Set<string>();
  const out: T[] = [];

  for (const member of members) {
    const override = byId.get(member.id);
    if (!override || !sameSeat(override, member)) {
      out.push(member);
      continue;
    }
    seen.add(override.id);
    if (override.vacant) {
      notes.push(`${state} ${member.chamber} ${member.district}: dropped ${member.name}, listed as vacant at ${override.source} (${override.verifiedAt})`);
      continue;
    }
    const merged = { ...member };
    for (const [field, value] of Object.entries(override.set ?? {}) as Array<[CarriedField, string]>) {
      const upstream = member[field];
      if (upstream && upstream.toLowerCase() === value.toLowerCase()) {
        notes.push(`${state} ${member.name}: upstream now has the same ${field}; the override can be deleted`);
      } else if (upstream && field === 'email') {
        notes.push(`${state} ${member.name}: upstream email ${upstream} differs from the verified ${value}; re-check ${override.source}`);
      }
      merged[field] = value;
    }
    out.push(merged);
  }

  for (const override of mine) {
    if (!seen.has(override.id)) {
      notes.push(`${state} ${override.name}: no longer in ${override.chamber} ${override.district}; the override no longer applies and can be deleted`);
    }
  }
  return { members: out, notes };
}

/**
 * A refresh that loses a fifth of a chamber is far more likely to be a broken
 * download than an election. Nobody is watching a scheduled run, so it keeps
 * the snapshot it had and fails instead.
 */
export function looksTruncated(previousCount: number, freshCount: number): boolean {
  if (previousCount === 0) return false;
  return freshCount < previousCount * 0.8;
}
