/**
 * Term end dates that upstream has not caught up with yet.
 *
 * The roster comes from unitedstates/congress-legislators, which records an
 * appointed senator's term as ending on the date of the special election that
 * fills the seat. It then waits for the successor to be sworn in before
 * publishing anything further. In the gap between those two dates the seat
 * reads as vacant to us, although somebody is sitting in it: an appointed
 * senator serves until their successor is qualified.
 *
 * On 2026-11-12 that gap had been open for nine days and Florida and Ohio
 * each showed one senator instead of two, so nobody in either state could
 * write to the other one at all.
 *
 * Every entry here is a date that is true, not a guess. An override whose end
 * date has passed does nothing, so these expire on their own rather than
 * outliving the problem.
 */
export interface TermEndOverride {
  /** Bioguide id of the senator whose term is mis-stated upstream. */
  end: string;
  /** Why this date, so the next person does not have to re-derive it. */
  reason: string;
}

export const FEDERAL_TERM_END_OVERRIDES: Record<string, TermEndOverride> = {
  // Moody won the 2026-11-03 special election for Rubio's seat and serves the
  // remainder of that term. Upstream still carries the appointment's end date.
  M001244: {
    end: '2029-01-03',
    reason: 'Won the 2026-11-03 Florida special election; serves the remainder of the term',
  },
  // Husted lost to Sherrod Brown on 2026-11-03 and keeps the seat until Brown
  // is sworn in on 2026-12-15. After that this override lapses and Ohio needs
  // a roster refresh to pick Brown up.
  H001104: {
    end: '2026-12-15',
    reason: 'Lost the 2026-11-03 Ohio special election; serves until Brown is sworn in on 2026-12-15',
  },
};

/** Apply the corrections above to a freshly parsed roster, in place. */
export function applyTermEndOverrides(
  legislators: Array<{ id?: { bioguide?: string }; terms?: Array<{ end: string }> }>,
): void {
  for (const legislator of legislators) {
    const override = FEDERAL_TERM_END_OVERRIDES[legislator.id?.bioguide ?? ''];
    if (!override) continue;
    const term = legislator.terms?.[legislator.terms.length - 1];
    // Only ever extends. If upstream has published something later, upstream
    // has caught up and knows better than this file does.
    if (term && override.end > term.end) term.end = override.end;
  }
}

/**
 * A member who has won a seat and takes it before upstream publishes them.
 *
 * Upstream adds a new senator only after the swearing-in, and the weekly
 * roster refresh picks that up some days later. Without this, the state shows
 * one senator from the day the outgoing member's term ends until then.
 *
 * Each entry starts the day after the member it replaces leaves, so the state
 * never shows three. It is added only while upstream lacks the member: once
 * upstream has them, upstream's record is used and this entry does nothing.
 *
 * Contact fields hold only what is true on day one. A new office has no
 * website, form or staff email yet, so the phone is the Capitol switchboard,
 * which connects to every Senate office.
 */
export interface IncomingMember {
  id: { bioguide: string };
  name: { first: string; last: string; official_full: string };
  terms: Array<{
    type: 'sen';
    start: string;
    end: string;
    state: string;
    class: number;
    party: string;
    state_rank?: 'junior' | 'senior';
    phone?: string;
  }>;
  /** Why, and the member this one replaces, so the next person does not have to re-derive it. */
  reason: string;
}

export const INCOMING_MEMBERS: IncomingMember[] = [
  {
    // Brown won the 2026-11-03 Ohio special election for the seat Husted held
    // by appointment. Ohio law has Husted leave by 2026-12-15, and Brown's own
    // notice gives that day for the swearing-in. Husted's upstream term ends
    // 2026-12-15, so Brown is seated from 2026-12-16: a letter written on the
    // 15th still goes to Husted.
    id: { bioguide: 'B000944' },
    name: { first: 'Sherrod', last: 'Brown', official_full: 'Sherrod Brown' },
    terms: [{
      type: 'sen',
      start: '2026-12-16',
      end: '2029-01-03',
      state: 'OH',
      class: 3,
      party: 'Democrat',
      state_rank: 'junior',
      phone: '202-224-3121',
    }],
    reason: 'Won the 2026-11-03 Ohio special election; replaces Jon Husted (H001104), whose term ends 2026-12-15',
  },
];

/** Add each incoming member upstream does not have yet, in place. */
export function addIncomingMembers(legislators: Array<{ id?: { bioguide?: string } }>): void {
  const present = new Set(legislators.map((l) => l.id?.bioguide).filter(Boolean));
  for (const member of INCOMING_MEMBERS) {
    if (present.has(member.id.bioguide)) continue;
    legislators.push(structuredClone({ id: member.id, name: member.name, terms: member.terms }));
  }
}
