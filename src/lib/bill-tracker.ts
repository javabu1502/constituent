/**
 * The bills an organization follows, with where each one stands.
 *
 * Version 1 follows every bill one of the organization's campaigns is about.
 * Following a bill with no campaign needs somewhere to store the list, which
 * is a database change for later.
 *
 * Status comes from fetchBillStatus (Open States for state bills,
 * Congress.gov for federal) and is kept in the shared cache for 12 hours, so
 * opening the page does not call either service each time. LegiScan is not
 * called from here at all: its monthly allowance is small.
 */
import { fetchBillStatus, suggestNextStage, type BillAction, type BillStatus } from '@/lib/bill-status';
import { readShared, writeShared } from '@/lib/shared-cache';
import { WHIP_POSITIONS, emptyWhipTally, type WhipPosition } from '@/lib/whip';

export const STATUS_TTL_MS = 12 * 60 * 60 * 1000;
/** "Changed this week" means a recorded action in the last seven days. */
export const RECENT_DAYS = 7;

export interface TrackerCampaign {
  id: string;
  slug: string;
  headline: string;
  bill_level: string | null;
  bill_state: string | null;
  bill_ref: string | null;
  bill_title?: string | null;
  bill_congress?: number | null;
  bill_type?: string | null;
  bill_number?: string | null;
  parent_campaign_id?: string | null;
}

export interface TrackedBill {
  key: string;
  level: 'state' | 'federal';
  state: string | null;
  ref: string;
  title: string | null;
  /** The campaign whose bill fields are used for the lookup. */
  lookup: TrackerCampaign;
  campaigns: Array<{ id: string; slug: string; headline: string; letters: number }>;
}

/** Normalize a bill number so "AB 1387", "A.B. 1387" and "ab1387" are one bill. */
export function normalizeRef(ref: string): string {
  return ref.toUpperCase().replace(/[.\s]/g, '');
}

/**
 * One entry per bill across the organization's campaigns. A parent campaign
 * and its actions about the same bill are one bill. Letters are counted per
 * campaign by the caller and passed in.
 */
export function collectTrackedBills(campaigns: TrackerCampaign[], lettersByCampaign: Map<string, number>): TrackedBill[] {
  const byKey = new Map<string, TrackedBill>();
  for (const c of campaigns) {
    const ref = (c.bill_ref ?? '').trim();
    if (!ref) continue;
    const level: 'state' | 'federal' = c.bill_level === 'state' ? 'state' : 'federal';
    const state = level === 'state' ? (c.bill_state ?? '').toUpperCase() || null : null;
    if (level === 'state' && !state) continue;
    const key = `${level}:${state ?? 'US'}:${normalizeRef(ref)}`;
    let bill = byKey.get(key);
    if (!bill) {
      bill = { key, level, state, ref, title: c.bill_title?.trim() || null, lookup: c, campaigns: [] };
      byKey.set(key, bill);
    }
    if (!bill.title && c.bill_title?.trim()) bill.title = c.bill_title.trim();
    bill.campaigns.push({ id: c.id, slug: c.slug, headline: c.headline, letters: lettersByCampaign.get(c.id) ?? 0 });
  }
  return [...byKey.values()];
}

export interface BillSummary {
  /** The newest recorded action, or null when the bill has no record. */
  latest: BillAction | null;
  /** A short plain phrase for where the bill is. */
  stage: string;
  /** What the record suggests comes next. */
  next: string | null;
  /** Actions in the last RECENT_DAYS days, newest first. */
  recent: BillAction[];
  found: boolean;
}

/** Action text that means the bill is finished without becoming law. */
const STOPPED = /no further action|died\b|failed (to pass|passage|in committee)|\bfailed\b.*\bdeadline|indefinitely postponed|withdrawn|tabled|laid on the table|sine die|adjourned without/i;

const STAGE_LABELS: Record<string, string> = {
  thank_you: 'Passed',
  floor_senate: 'Senate floor next',
  floor_house: 'Floor vote next',
  committee: 'In committee',
  cosponsor: 'Introduced',
};

/** Where a bill stands, from its status record. Pure. `today` is YYYY-MM-DD. */
export function summarizeStatus(status: BillStatus | null, today: string): BillSummary {
  if (!status || !status.found || status.actions.length === 0) {
    return { latest: null, stage: 'No record found', next: null, recent: [], found: false };
  }
  const latest = status.actions[0];
  const suggestion = status.suggestion ?? suggestNextStage(latest.description, latest.chamber);
  const signed = /signed by (the )?governor|governor signed|became (public )?law|enacted|chaptered/i.test(latest.description);
  const vetoed = /\bvetoed\b|veto sustained/i.test(latest.description);
  // A bill the session left behind. Reading it as "introduced" would tell the organization to recruit cosponsors for a dead bill.
  const stopped = !signed && !vetoed && STOPPED.test(latest.description);
  const stage = signed ? 'Law' : vetoed ? 'Vetoed' : stopped ? 'Stopped' : (STAGE_LABELS[suggestion.goal] ?? 'In progress');
  const done = signed || vetoed || stopped;
  const cutoff = shiftDays(today, -RECENT_DAYS);
  return {
    latest,
    stage,
    next: done ? null : suggestion.reason,
    recent: status.actions.filter((a) => a.date >= cutoff),
    found: true,
  };
}

function shiftDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whether a cached status is still fresh. Pure. */
export function isFresh(fetchedAt: string | null | undefined, now: number): boolean {
  if (!fetchedAt) return false;
  const t = new Date(fetchedAt).getTime();
  return Number.isFinite(t) && now - t < STATUS_TTL_MS;
}

/**
 * A bill's status, from the shared cache when it is fresh. A failed lookup is
 * never cached and returns the last saved status when there is one, so a
 * service hiccup does not blank the page.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function trackedBillStatus(admin: { from: (table: string) => any }, bill: TrackedBill): Promise<BillStatus | null> {
  const cacheKey = `bill-status:${bill.key}`;
  const cached = await readShared<BillStatus>(admin, cacheKey);
  if (cached && isFresh(cached.fetched_at, Date.now())) return cached.data;
  const status = await fetchBillStatus(bill.lookup);
  if (status) {
    await writeShared(admin, cacheKey, status);
    return status;
  }
  return cached?.data ?? null;
}

export interface BillPosition {
  campaign_id: string;
  legislator_id: string;
  position: string;
  updated_at?: string | null;
}

export interface BillWhip {
  tally: Record<WhipPosition, number>;
  /** Legislators with a recorded position. */
  counted: number;
  /** Yes plus leaning yes. */
  withYou: number;
}

/**
 * The vote count for each bill, across all its campaigns. A legislator
 * counted on two campaigns about the same bill is one vote, at their most
 * recently recorded position. Positions are relative to the organization's
 * ask, so "yes" always means "with you". Pure.
 */
export function tallyBillWhips(bills: TrackedBill[], positions: BillPosition[]): Map<string, BillWhip> {
  const billOf = new Map<string, string>();
  for (const b of bills) for (const c of b.campaigns) billOf.set(c.id, b.key);
  const latest = new Map<string, Map<string, BillPosition>>();
  for (const p of positions) {
    const key = billOf.get(p.campaign_id);
    if (!key || !(WHIP_POSITIONS as readonly string[]).includes(p.position)) continue;
    let byPerson = latest.get(key);
    if (!byPerson) latest.set(key, (byPerson = new Map()));
    const prev = byPerson.get(p.legislator_id);
    if (!prev || (p.updated_at ?? '') > (prev.updated_at ?? '')) byPerson.set(p.legislator_id, p);
  }
  const out = new Map<string, BillWhip>();
  for (const [key, byPerson] of latest) {
    const tally = emptyWhipTally();
    for (const p of byPerson.values()) tally[p.position as WhipPosition] += 1;
    out.set(key, { tally, counted: byPerson.size, withYou: tally.yes + tally.leaning_yes });
  }
  return out;
}
