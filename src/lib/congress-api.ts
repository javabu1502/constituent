import { cacheGet, cacheSet, TTL } from '@/lib/cache';
import { cleanCrsSummary } from '@/lib/crs-summary';

let lastFetch = 0;
const MIN_GAP = 1100; // ms — Congress.gov rate limit is 1 req/sec

export async function congressFetch(url: string): Promise<Response> {
  const now = Date.now();
  const wait = Math.max(0, MIN_GAP - (now - lastFetch));
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastFetch = Date.now();
  return fetch(url, { signal: AbortSignal.timeout(10000) });
}

// --- Rich bill detail for bill-specific campaigns ---

const BILL_TYPE_LABELS: Record<string, string> = {
  hr: 'H.R.',
  s: 'S.',
  hres: 'H.Res.',
  sres: 'S.Res.',
  hjres: 'H.J.Res.',
  sjres: 'S.J.Res.',
  hconres: 'H.Con.Res.',
  sconres: 'S.Con.Res.',
};

const CONGRESS_URL_SEGMENTS: Record<string, string> = {
  hr: 'house-bill',
  s: 'senate-bill',
  hres: 'house-resolution',
  sres: 'senate-resolution',
  hjres: 'house-joint-resolution',
  sjres: 'senate-joint-resolution',
  hconres: 'house-concurrent-resolution',
  sconres: 'senate-concurrent-resolution',
};

export function formatBillRef(billType: string, billNumber: string): string {
  return `${BILL_TYPE_LABELS[billType.toLowerCase()] ?? billType.toUpperCase()} ${billNumber}`;
}

export function congressGovBillUrl(congress: number, billType: string, billNumber: string): string {
  const seg = CONGRESS_URL_SEGMENTS[billType.toLowerCase()] ?? 'house-bill';
  const suffix = congress % 10 === 1 && congress % 100 !== 11 ? 'st' : congress % 10 === 2 && congress % 100 !== 12 ? 'nd' : congress % 10 === 3 && congress % 100 !== 13 ? 'rd' : 'th';
  return `https://www.congress.gov/bill/${congress}${suffix}-congress/${seg}/${billNumber}`;
}

export interface BillCard {
  ref: string; // e.g. "H.R. 4890"
  title: string;
  url: string;
  /** The CRS summary, cleaned. Null when CRS has not written one. */
  summary: string | null;
  /**
   * Where `summary` came from. Only 'crs' is ever shown. A card without this
   * field predates 2026-12-02, when a missing CRS summary was filled in by a
   * model reading the bill's title, and is never served.
   */
  summarySource: 'crs' | null;
  sponsor: { name: string; party: string | null; state: string | null } | null;
  cosponsorCount: number | null;
  latestAction: string | null;
  latestActionDate: string | null;
}

/**
 * Fetch rich bill detail from Congress.gov for a bill-specific campaign:
 * title, sponsor, cosponsor count, latest action, and the CRS summary when
 * one exists. Cached for a day — this data changes slowly.
 *
 * There is no fallback when CRS has not summarized the bill. There used to be
 * one: a model wrote a sentence from the official title. A title does not say
 * what a bill does, and the 2026-12-02 fact check found the sentences wrong
 * (a bill that takes a 50% equity stake described as one that "invests in AI
 * research"; a bill with no payroll tax described as "funded through payroll
 * contributions"). With no CRS summary the card shows no summary, and the
 * campaign's own description carries the explanation.
 */
export const BILL_CARD_CACHE_PREFIX = 'bill-card-v2-';

/** A cached card is served only if it records where its summary came from. */
export function isServableCard(card: Partial<BillCard> | null | undefined): card is BillCard {
  if (!card || !('summarySource' in card)) return false;
  return card.summary ? card.summarySource === 'crs' : true;
}

/** The most recent CRS summary's HTML from a /summaries response. */
export function latestCrsSummaryHtml(summaries: unknown): string | null {
  if (!Array.isArray(summaries) || summaries.length === 0) return null;
  const withText = summaries.filter(
    (x): x is { text: string; updateDate?: string; actionDate?: string } =>
      !!x && typeof x.text === 'string' && x.text.trim() !== ''
  );
  if (withText.length === 0) return null;
  // The API lists them oldest first, but that is not promised anywhere.
  const stamp = (x: { updateDate?: string; actionDate?: string }) => x.actionDate || x.updateDate || '';
  return withText.reduce((best, x) => (stamp(x) >= stamp(best) ? x : best)).text;
}

export async function fetchBillCard(congress: number, billType: string, billNumber: string): Promise<BillCard | null> {
  const type = billType.toLowerCase();
  // v2: cards cached under the old key may carry a model-written summary.
  const cacheKey = `${BILL_CARD_CACHE_PREFIX}${congress}-${type}-${billNumber}`;
  const cached = cacheGet<BillCard>(cacheKey);
  if (cached && isServableCard(cached)) return cached;

  const apiKey = process.env.CONGRESS_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await congressFetch(
      `https://api.congress.gov/v3/bill/${congress}/${type}/${billNumber}?api_key=${apiKey}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const bill = data.bill;
    if (!bill) return null;

    const sponsorRaw = Array.isArray(bill.sponsors) ? bill.sponsors[0] : null;
    const sponsor = sponsorRaw
      ? {
          name: sponsorRaw.fullName || [sponsorRaw.firstName, sponsorRaw.lastName].filter(Boolean).join(' '),
          party: sponsorRaw.party || null,
          state: sponsorRaw.state || null,
        }
      : null;

    // The CRS summary, or nothing.
    let summary: string | null = null;
    try {
      const sumRes = await congressFetch(
        `https://api.congress.gov/v3/bill/${congress}/${type}/${billNumber}/summaries?api_key=${apiKey}`
      );
      if (sumRes.ok) {
        const sumData = await sumRes.json();
        summary = cleanCrsSummary(latestCrsSummaryHtml(sumData.summaries));
      }
    } catch {
      // best-effort
    }

    const card: BillCard = {
      ref: formatBillRef(type, String(billNumber)),
      title: bill.title || 'Untitled',
      url: congressGovBillUrl(congress, type, String(billNumber)),
      summary,
      summarySource: summary ? 'crs' : null,
      sponsor,
      cosponsorCount: typeof bill.cosponsors?.count === 'number' ? bill.cosponsors.count : null,
      latestAction: bill.latestAction?.text ? String(bill.latestAction.text).slice(0, 300) : null,
      latestActionDate: bill.latestAction?.actionDate || null,
    };

    cacheSet(cacheKey, card, TTL.ONE_DAY);
    return card;
  } catch (err) {
    console.warn(`[congress-api] bill card fetch failed for ${congress}/${type}/${billNumber}:`, err);
    return null;
  }
}
