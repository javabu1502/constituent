/**
 * Telling a ballot question from a bill.
 *
 * `bill_level` only knows 'federal' and 'state', so a ballot question is a
 * state row whose reference reads "Question 6" or "Proposition 50". Voters
 * decide those. No legislature passes them, and no bill-status feed reports
 * on them.
 *
 * No imports: the freshness audit in scripts/ loads this file directly.
 */
const BALLOT_REF =
  /\b(?:question|proposition|prop\.?|measure|initiative|referendum|ballot|constitutional amendment|amendment\s+\d+|issue\s+\d+)\b/i;

export function isBallotMeasure(c: {
  bill_ref?: string | null;
  bill_level?: string | null;
  /** Set only when the campaign is pegged to a bill in Congress. */
  bill_congress?: number | null;
}): boolean {
  if (c.bill_congress) return false;
  if ((c.bill_level ?? '').toLowerCase() === 'federal') return false;
  return BALLOT_REF.test(c.bill_ref ?? '');
}
