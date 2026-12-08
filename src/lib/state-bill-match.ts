/**
 * Matching a typed state bill number to a search result.
 *
 * The lookup used to take the first search result when nothing matched the
 * number, so "HB 123" in Wisconsin came back as SB 45, the budget bill, which
 * the search ranked first. A bill number now matches exactly or not at all.
 *
 * States name their chambers' bills differently: a House bill is "HB" in
 * most states, "AB" in Wisconsin, California, Nevada and New York, "HF" in
 * Minnesota and Iowa, "H" or "A" in others. Someone who types the name they
 * know gets the bill with the same number in the same chamber.
 */

export interface BillNumber {
  prefix: string;
  number: string;
}

/** "HB 123", "hb123", "A.B. 123" -> { prefix: 'HB', number: '123' }. Null for anything that is not a bill number. */
export function parseBillNumber(query: string): BillNumber | null {
  const m = /^\s*([A-Za-z][A-Za-z.]{0,5})\s*-?\s*0*(\d{1,5})\s*$/.exec(query);
  if (!m) return null;
  const prefix = m[1].replace(/\./g, '').toUpperCase();
  if (prefix.length < 1 || prefix.length > 4) return null;
  return { prefix, number: m[2] };
}

const LOWER = ['HB', 'AB', 'HF', 'H', 'A', 'LD', 'HP'];
const UPPER = ['SB', 'SF', 'S', 'SP'];

/** The other names the same chamber's bills go by, most common first. Empty for a prefix that is not a plain chamber bill. */
export function chamberAliases(prefix: string): string[] {
  const p = prefix.toUpperCase();
  const family = LOWER.includes(p) ? LOWER : UPPER.includes(p) ? UPPER : [];
  return family.filter((x) => x !== p);
}

const squash = (s: string) => s.replace(/[^a-z0-9]/gi, '').toUpperCase();

/** The result whose number is exactly this bill, ignoring spaces, dots and leading zeros. */
export function findExact<T extends { bill_number?: string }>(results: T[], bill: BillNumber): T | undefined {
  return results.find((r) => {
    const parsed = parseBillNumber(r.bill_number ?? '');
    return parsed ? parsed.prefix === bill.prefix && parsed.number === bill.number : squash(r.bill_number ?? '') === `${bill.prefix}${bill.number}`;
  });
}
