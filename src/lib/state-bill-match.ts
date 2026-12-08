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

export type BillChamber = 'lower' | 'upper';

/** Which chamber a bill started in, from its number: S for the Senate, H, A or L for the other. */
export function chamberOfBill(billNumber: string): BillChamber | null {
  const first = billNumber.trim().charAt(0).toUpperCase();
  if (first === 'S') return 'upper';
  if (first === 'H' || first === 'A' || first === 'L') return 'lower';
  return null;
}

export interface SessionBill {
  bill_id: number;
  number: string;
  title: string;
}

const numberOf = (billNumber: string) => (/(\d+)\s*$/.exec(billNumber)?.[1] ?? '').replace(/^0+/, '');
const prefixOf = (billNumber: string) => billNumber.replace(/[^A-Za-z]/g, '').toUpperCase();
/** Plain bills before resolutions and the rest, then by number. */
const byKindThenNumber = (a: SessionBill, b: SessionBill) =>
  prefixOf(a.number).length - prefixOf(b.number).length || Number(numberOf(a.number)) - Number(numberOf(b.number)) || a.number.localeCompare(b.number);

/**
 * The bills to offer for what someone typed: a number ("123"), a number with
 * a prefix ("HB 123"), or a few words from the title. Nobody has to know
 * whether the state says HB or AB. Optionally one chamber only.
 */
export function searchBills(bills: SessionBill[], query: string, chamber: BillChamber | null, limit = 8): SessionBill[] {
  const q = query.trim();
  if (!q) return [];
  const pool = chamber ? bills.filter((b) => chamberOfBill(b.number) === chamber) : bills;

  const typed = parseBillNumber(q);
  const digits = /^\d{1,5}$/.test(q) ? q.replace(/^0+/, '') : typed?.number ?? null;
  if (digits !== null) {
    const same = pool.filter((b) => numberOf(b.number) === digits).sort(byKindThenNumber);
    if (!typed) return same.slice(0, limit);
    // The typed prefix first, then the same chamber under another name, then the rest with that number.
    const family = [typed.prefix, ...chamberAliases(typed.prefix)];
    const rank = (b: SessionBill) => {
      const i = family.indexOf(prefixOf(b.number));
      return i === -1 ? family.length : i;
    };
    return same.sort((a, b) => rank(a) - rank(b) || byKindThenNumber(a, b)).slice(0, limit);
  }

  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  if (words.length === 0) return [];
  return pool
    .filter((b) => words.every((w) => b.title.toLowerCase().includes(w)))
    .sort(byKindThenNumber)
    .slice(0, limit);
}
