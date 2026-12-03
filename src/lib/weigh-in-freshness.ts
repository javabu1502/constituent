/**
 * The checks behind scripts/audit-weigh-in-freshness.ts that need no network:
 * wording that has gone out of date, pages nothing can check automatically,
 * a bill that moved after its page was last edited, and the end of a
 * Congress.
 *
 * Relative imports only: the audit script loads this file with tsx.
 */
import { isBallotMeasure } from './ballot-measure';

const DAY = 24 * 60 * 60 * 1000;

function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / DAY);
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// (a) Dated wording
// ---------------------------------------------------------------------------

export interface DatedHit {
  /** The words as they appear on the page. */
  phrase: string;
  /** Why it is reported. */
  reason: string;
  /**
   * True when the wording was true when the page was last edited and is not
   * true now. False for a date that was already in the past at that edit (a
   * statement of history, "the Senate passed it on June 4") and for relative
   * wording on a page edited too recently for it to have expired. Those are
   * listed so a reader of the report sees them, and are not a fault.
   */
  stale: boolean;
}

/** Relative wording, and how many days after the last edit it stops being true. */
const RELATIVE: { re: RegExp; days: number }[] = [
  { re: /\b(?:later )?this week\b/gi, days: 7 },
  { re: /\bnext week\b/gi, days: 14 },
  { re: /\b(?:later )?this month\b/gi, days: 31 },
  { re: /\bnext month\b/gi, days: 62 },
  { re: /\bright now\b/gi, days: 30 },
  { re: /\bexpected\b/gi, days: 30 },
  { re: /\bscheduled\b/gi, days: 30 },
  { re: /\bupcoming\b/gi, days: 30 },
  { re: /\bin the coming (?:days|weeks|months)\b/gi, days: 30 },
];

/** [month index, day] on which each season is over. */
const SEASON_END: Record<string, [number, number]> = {
  winter: [2, 20],
  spring: [5, 21],
  summer: [8, 23],
  fall: [11, 21],
  autumn: [11, 21],
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

// Case-sensitive on purpose: "may" and "march" are also ordinary words.
const MONTH_DATE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+(?:(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?:,?\s+(\d{4})(?!\d))?|(\d{4})(?!\d))/g;

/**
 * Wording in `text` that is tied to a moment that has passed.
 *
 * `editedAt` is when the page was last edited. Relative wording ("next
 * week", "this fall", "expected") is measured from it. A named date is
 * reported whenever it is earlier than `today`, and counted as stale when it
 * was still ahead at the last edit.
 */
export function findDatedPhrasing(text: string | null | undefined, today: Date, editedAt: Date): DatedHit[] {
  const hits: DatedHit[] = [];
  if (!text) return hits;
  const age = daysBetween(editedAt, today);

  for (const { re, days } of RELATIVE) {
    for (const m of text.matchAll(re)) {
      hits.push(
        age > days
          ? { phrase: m[0], reason: `page last edited ${age} days ago`, stale: true }
          : { phrase: m[0], reason: `flagged once the page has gone ${days} days without an edit`, stale: false }
      );
    }
  }

  for (const m of text.matchAll(/\bthis (winter|spring|summer|fall|autumn)\b/gi)) {
    const [month, day] = SEASON_END[m[1].toLowerCase()];
    let end = new Date(Date.UTC(editedAt.getUTCFullYear(), month, day));
    // Written after that season ended, it meant the next one.
    if (end < editedAt) end = new Date(Date.UTC(editedAt.getUTCFullYear() + 1, month, day));
    if (today > end) hits.push({ phrase: m[0], reason: `that season ended ${iso(end)}`, stale: true });
  }

  for (const m of text.matchAll(/\b(?:later |early |by the end of )?this year\b|\bby year[- ]end\b/gi)) {
    if (today.getUTCFullYear() > editedAt.getUTCFullYear()) {
      hits.push({ phrase: m[0], reason: `written in ${editedAt.getUTCFullYear()}`, stale: true });
    }
  }
  for (const m of text.matchAll(/\bnext year\b/gi)) {
    if (today.getUTCFullYear() > editedAt.getUTCFullYear() + 1) {
      hits.push({ phrase: m[0], reason: `written in ${editedAt.getUTCFullYear()}`, stale: true });
    }
  }

  for (const m of text.matchAll(MONTH_DATE)) {
    const month = MONTHS[m[1].toLowerCase()];
    const dayText = m[2];
    const yearText = m[3] ?? m[4];
    let when: Date;
    if (dayText) {
      const day = Number(dayText);
      if (day < 1 || day > 31) continue;
      let year = yearText ? Number(yearText) : editedAt.getUTCFullYear();
      when = new Date(Date.UTC(year, month, day, 23, 59, 59));
      // "January 15" written in December means the January ahead.
      if (!yearText && daysBetween(when, editedAt) > 300) {
        year += 1;
        when = new Date(Date.UTC(year, month, day, 23, 59, 59));
      }
    } else {
      // A month and a year: over when the month is over.
      when = new Date(Date.UTC(Number(yearText), month + 1, 0, 23, 59, 59));
    }
    if (Number.isNaN(when.getTime()) || when >= today) continue;
    const wasAhead = when >= editedAt;
    hits.push({
      phrase: m[0].trim(),
      reason: wasAhead ? `${iso(when)} has passed` : `${iso(when)}, already past at the last edit`,
      stale: wasAhead,
    });
  }

  return hits;
}

// ---------------------------------------------------------------------------
// (b) Pages with no automatic check
// ---------------------------------------------------------------------------

export type ManualKind = 'ballot measure' | 'state bill' | 'state question' | 'no bill attached';

/** After this long without an edit, an uncheckable page counts as flagged. */
export const MANUAL_CHECK_MAX_AGE_DAYS = 60;

export interface FreshnessRow {
  bill_ref?: string | null;
  bill_level?: string | null;
  bill_state?: string | null;
  target_level?: string | null;
  bill_congress?: number | null;
  bill_type?: string | null;
  bill_number?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** A federal bill Congress.gov can report on. */
export function isPegged(r: FreshnessRow): boolean {
  return !!(r.bill_congress && r.bill_type && r.bill_number);
}

/** Why a page cannot be checked automatically, or null when it can. */
export function manualCheckKind(r: FreshnessRow): ManualKind | null {
  if (isPegged(r)) return null;
  if (isBallotMeasure({ bill_ref: r.bill_ref, bill_level: r.bill_level })) return 'ballot measure';
  if (r.bill_level === 'state') return 'state bill';
  if (r.target_level === 'state') return 'state question';
  return 'no bill attached';
}

/** When the page was last edited: updated_at, or created_at without one. */
export function lastEdited(r: FreshnessRow): Date {
  const d = new Date(r.updated_at ?? r.created_at ?? 0);
  return Number.isNaN(d.getTime()) ? new Date(0) : d;
}

export function ageInDays(r: FreshnessRow, today: Date): number {
  return Math.max(0, daysBetween(lastEdited(r), today));
}

// ---------------------------------------------------------------------------
// (c) The bill moved after the page was last edited
// ---------------------------------------------------------------------------

/** True when the bill's latest action is dated after the page's last edit. */
export function actionNewerThanPage(actionDate: string | null | undefined, r: FreshnessRow): boolean {
  if (!actionDate) return false;
  // An action dated the same day as the edit is taken as known to the editor.
  const action = new Date(`${actionDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(action.getTime())) return false;
  const edited = lastEdited(r);
  const editedDay = new Date(Date.UTC(edited.getUTCFullYear(), edited.getUTCMonth(), edited.getUTCDate()));
  return action > editedDay;
}

// ---------------------------------------------------------------------------
// (d) The end of a Congress
// ---------------------------------------------------------------------------

/**
 * The day a Congress ends: noon on January 3 of the odd year after it began.
 * The 119th ends 2027-01-03. Every bill it did not enact dies that day.
 */
export function congressEndDate(congress: number): Date {
  return new Date(Date.UTC(1789 + 2 * congress, 0, 3));
}

export function congressHasEnded(congress: number, today: Date): boolean {
  return today >= congressEndDate(congress);
}

/** A pegged bill of an ended Congress that did not become law is dead. */
export function diedWithCongress(r: FreshnessRow, enacted: boolean, today: Date): boolean {
  if (!isPegged(r) || enacted) return false;
  return congressHasEnded(Number(r.bill_congress), today);
}
