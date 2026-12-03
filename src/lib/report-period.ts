/**
 * The period a report or an export covers.
 *
 * One rule decides which day a moment belongs to, for every report and every
 * file: a calendar day runs from midnight to midnight in US Pacific time
 * (America/Los_Angeles, daylight saving included). The period is inclusive of
 * both days, so "from 2026-09-01 to 2026-09-30" starts at 00:00 Pacific on 1
 * September and ends just before 00:00 Pacific on 1 October. Organizations do
 * not store a time zone, and every one of them so far works in Pacific or
 * close to it, so one fixed zone keeps a report and its CSV from disagreeing
 * about an evening letter.
 *
 * Both parameters are optional. With neither, the period is all time. A bad
 * value (not a real date, wrong format, or "from" after "to") makes the whole
 * period all time rather than guessing which half was meant.
 *
 * Rows are limited by the time each was created, before they reach
 * `summarizeRows`, so every figure is computed from the same rows as always.
 */

export const REPORT_TIME_ZONE = 'America/Los_Angeles';

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface ReportPeriod {
  /** First day, YYYY-MM-DD, or null for "from the beginning". */
  from: string | null;
  /** Last day (inclusive), YYYY-MM-DD, or null for "up to now". */
  to: string | null;
}

export const ALL_TIME: ReportPeriod = { from: null, to: null };

export function isAllTime(p: ReportPeriod): boolean {
  return p.from === null && p.to === null;
}

/** A real calendar date in YYYY-MM-DD form, between 2000 and 2100. */
export function isValidYmd(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = YMD.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100) return false;
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function firstValue(v: string | string[] | null | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' && s.trim() !== '' ? s.trim() : null;
}

/** Read `from` and `to` from a page's search params or a URL's. Anything invalid is all time. */
export function parsePeriod(
  from: string | string[] | null | undefined,
  to: string | string[] | null | undefined,
): ReportPeriod {
  const f = firstValue(from);
  const t = firstValue(to);
  if (f === null && t === null) return ALL_TIME;
  if (f !== null && !isValidYmd(f)) return ALL_TIME;
  if (t !== null && !isValidYmd(t)) return ALL_TIME;
  if (f !== null && t !== null && f > t) return ALL_TIME;
  return { from: f, to: t };
}

export function periodFromSearchParams(sp: URLSearchParams): ReportPeriod {
  return parsePeriod(sp.get('from'), sp.get('to'));
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function offsetMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: REPORT_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return (asUtc - Math.floor(ms / 1000) * 1000) / 60000;
}

/** The instant a Pacific calendar day begins (00:00 Pacific), in milliseconds. */
export function pacificDayStartMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Two passes settle the offset on a day when the clocks change.
  const first = guess - offsetMinutes(guess) * 60000;
  return guess - offsetMinutes(first) * 60000;
}

/** The Pacific calendar day (YYYY-MM-DD) a moment falls on. */
export function pacificDay(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface PeriodWindow {
  /** Inclusive start, or null for no lower bound. */
  startMs: number | null;
  /** Exclusive end (the start of the day after `to`), or null for no upper bound. */
  endMs: number | null;
}

export function periodWindow(p: ReportPeriod): PeriodWindow {
  return {
    startMs: p.from ? pacificDayStartMs(p.from) : null,
    endMs: p.to ? pacificDayStartMs(addDays(p.to, 1)) : null,
  };
}

/** Is this moment inside the period? A row with no usable time is outside any limited period. */
export function inPeriod(iso: string | null | undefined, p: ReportPeriod): boolean {
  if (isAllTime(p)) return true;
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return false;
  const w = periodWindow(p);
  if (w.startMs !== null && t < w.startMs) return false;
  if (w.endMs !== null && t >= w.endMs) return false;
  return true;
}

/** Keep the rows created inside the period. The same call limits letters, participations, stories and exports. */
export function filterByPeriod<T extends { created_at?: string | null }>(rows: T[], p: ReportPeriod): T[] {
  if (isAllTime(p)) return rows;
  return rows.filter((r) => inPeriod(r.created_at, p));
}

/** "1 September 2026" from YYYY-MM-DD. */
export function formatReportDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "3 December 2026", the Pacific day of a moment. */
export function formatReportDay(ms: number): string {
  return formatReportDate(pacificDay(ms));
}

/** The one plain line under a report's title. */
export function periodLine(p: ReportPeriod, nowMs: number): string {
  const today = formatReportDay(nowMs);
  if (isAllTime(p)) return `Period: all dates to ${today}.`;
  const from = p.from ? formatReportDate(p.from) : 'all dates';
  const to = p.to ? formatReportDate(p.to) : today;
  return `Period: ${from} to ${to}.`;
}

export function createdLine(nowMs: number): string {
  return `Report created ${formatReportDay(nowMs)}.`;
}

/** The part of a file name that says which period a CSV covers. */
export function periodFileSuffix(p: ReportPeriod): string {
  if (isAllTime(p)) return 'all-dates';
  if (p.from && p.to) return `${p.from}_to_${p.to}`;
  if (p.from) return `from-${p.from}`;
  return `to-${p.to}`;
}

/** `?from=..&to=..` for a link, or an empty string for all time. Extra pairs are added after. */
export function periodQuery(p: ReportPeriod, extra: Record<string, string> = {}): string {
  const sp = new URLSearchParams(extra);
  if (p.from) sp.set('from', p.from);
  if (p.to) sp.set('to', p.to);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export type PeriodPreset = 'all' | 'last30' | 'last90' | 'year' | 'custom';

/** The dates a preset means on a given Pacific day. */
export function presetPeriod(preset: Exclude<PeriodPreset, 'custom'>, today: string): ReportPeriod {
  switch (preset) {
    case 'all': return ALL_TIME;
    case 'last30': return { from: addDays(today, -29), to: today };
    case 'last90': return { from: addDays(today, -89), to: today };
    case 'year': return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** Which preset a period is, so the control can show it. Anything else is custom. */
export function presetOf(p: ReportPeriod, today: string): PeriodPreset {
  if (isAllTime(p)) return 'all';
  for (const k of ['last30', 'last90', 'year'] as const) {
    const r = presetPeriod(k, today);
    if (r.from === p.from && r.to === p.to) return k;
  }
  return 'custom';
}
