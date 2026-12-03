import { describe, it, expect } from 'vitest';
import {
  ALL_TIME,
  addDays,
  createdLine,
  filterByPeriod,
  inPeriod,
  pacificDay,
  pacificDayStartMs,
  parsePeriod,
  periodFileSuffix,
  periodLine,
  periodQuery,
  periodWindow,
  presetOf,
  presetPeriod,
} from '../report-period';

describe('parsePeriod', () => {
  it('reads two valid dates', () => {
    expect(parsePeriod('2026-09-01', '2026-11-30')).toEqual({ from: '2026-09-01', to: '2026-11-30' });
  });
  it('allows one side alone', () => {
    expect(parsePeriod('2026-09-01', undefined)).toEqual({ from: '2026-09-01', to: null });
    expect(parsePeriod(null, '2026-09-30')).toEqual({ from: null, to: '2026-09-30' });
  });
  it('allows a single day', () => {
    expect(parsePeriod('2026-09-01', '2026-09-01')).toEqual({ from: '2026-09-01', to: '2026-09-01' });
  });
  it('falls back to all time on anything invalid', () => {
    for (const [f, t] of [
      ['2026-13-01', '2026-12-01'],
      ['2026-02-30', '2026-03-01'],
      ['09/01/2026', '2026-09-30'],
      ['2026-09-01', 'tomorrow'],
      ['2026-10-01', '2026-09-01'],
      ['1999-01-01', '2026-01-01'],
      ['', ''],
    ] as const) {
      expect(parsePeriod(f, t)).toEqual(ALL_TIME);
    }
  });
  it('takes the first value when a parameter repeats', () => {
    expect(parsePeriod(['2026-09-01', '2026-01-01'], '2026-09-30')).toEqual({ from: '2026-09-01', to: '2026-09-30' });
  });
});

describe('Pacific day boundaries', () => {
  it('starts a day at midnight Pacific, in daylight and standard time', () => {
    expect(new Date(pacificDayStartMs('2026-09-01')).toISOString()).toBe('2026-09-01T07:00:00.000Z');
    expect(new Date(pacificDayStartMs('2026-12-03')).toISOString()).toBe('2026-12-03T08:00:00.000Z');
  });
  it('handles the days the clocks change', () => {
    // Clocks go back at 2am on 1 Nov 2026: midnight that day is still daylight time.
    expect(new Date(pacificDayStartMs('2026-11-01')).toISOString()).toBe('2026-11-01T07:00:00.000Z');
    expect(new Date(pacificDayStartMs('2026-11-02')).toISOString()).toBe('2026-11-02T08:00:00.000Z');
    expect(new Date(pacificDayStartMs('2026-03-08')).toISOString()).toBe('2026-03-08T08:00:00.000Z');
    expect(new Date(pacificDayStartMs('2026-03-09')).toISOString()).toBe('2026-03-09T07:00:00.000Z');
  });
  it('names the Pacific day of a moment', () => {
    expect(pacificDay(Date.parse('2026-09-30T06:59:59Z'))).toBe('2026-09-29');
    expect(pacificDay(Date.parse('2026-09-30T07:00:00Z'))).toBe('2026-09-30');
  });
  it('includes both end days and excludes the moment either side', () => {
    const p = { from: '2026-09-01', to: '2026-09-30' };
    expect(inPeriod('2026-09-01T06:59:59Z', p)).toBe(false); // 31 Aug, 11:59pm Pacific
    expect(inPeriod('2026-09-01T07:00:00Z', p)).toBe(true); // 1 Sep, midnight Pacific
    expect(inPeriod('2026-10-01T06:59:59Z', p)).toBe(true); // 30 Sep, 11:59pm Pacific
    expect(inPeriod('2026-10-01T07:00:00Z', p)).toBe(false); // 1 Oct, midnight Pacific
  });
  it('treats an evening letter as that Pacific day, not the next UTC day', () => {
    expect(inPeriod('2026-09-02T03:30:00Z', { from: '2026-09-01', to: '2026-09-01' })).toBe(true);
    expect(inPeriod('2026-09-02T03:30:00Z', { from: '2026-09-02', to: '2026-09-02' })).toBe(false);
  });
  it('has an open end when only one side is given', () => {
    expect(periodWindow({ from: null, to: '2026-09-30' }).startMs).toBeNull();
    expect(periodWindow({ from: '2026-09-01', to: null }).endMs).toBeNull();
    expect(inPeriod('2001-01-01T00:00:00Z', { from: null, to: '2026-09-30' })).toBe(true);
  });
  it('leaves everything in for all time, and drops rows with no time in a limited period', () => {
    expect(inPeriod(null, ALL_TIME)).toBe(true);
    expect(inPeriod(null, { from: '2026-09-01', to: null })).toBe(false);
    expect(inPeriod('not a date', { from: '2026-09-01', to: null })).toBe(false);
  });
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('filterByPeriod', () => {
  const rows = [
    { id: 'a', created_at: '2026-08-31T20:00:00Z' },
    { id: 'b', created_at: '2026-09-15T12:00:00Z' },
    { id: 'c', created_at: '2026-10-01T05:00:00Z' },
    { id: 'd', created_at: '2026-10-01T09:00:00Z' },
  ];
  it('keeps rows inside and returns the same list for all time', () => {
    expect(filterByPeriod(rows, { from: '2026-09-01', to: '2026-09-30' }).map((r) => r.id)).toEqual(['b', 'c']);
    expect(filterByPeriod(rows, ALL_TIME)).toBe(rows);
  });
});

describe('what a report prints', () => {
  const NOW = Date.parse('2026-12-03T20:00:00Z');
  it('words the period line', () => {
    expect(periodLine({ from: '2026-09-01', to: '2026-11-30' }, NOW)).toBe('Period: 1 September 2026 to 30 November 2026.');
    expect(periodLine(ALL_TIME, NOW)).toBe('Period: all dates to 3 December 2026.');
    expect(periodLine({ from: '2026-09-01', to: null }, NOW)).toBe('Period: 1 September 2026 to 3 December 2026.');
    expect(periodLine({ from: null, to: '2026-09-30' }, NOW)).toBe('Period: all dates to 30 September 2026.');
    expect(createdLine(NOW)).toBe('Report created 3 December 2026.');
  });
  it('puts the period in links and file names', () => {
    const p = { from: '2026-09-01', to: '2026-11-30' };
    expect(periodQuery(p)).toBe('?from=2026-09-01&to=2026-11-30');
    expect(periodQuery(p, { format: 'csv' })).toBe('?format=csv&from=2026-09-01&to=2026-11-30');
    expect(periodQuery(ALL_TIME)).toBe('');
    expect(periodFileSuffix(p)).toBe('2026-09-01_to_2026-11-30');
    expect(periodFileSuffix(ALL_TIME)).toBe('all-dates');
  });
  it('turns each preset into dates and back', () => {
    const today = '2026-12-03';
    expect(presetPeriod('last30', today)).toEqual({ from: '2026-11-04', to: today });
    expect(presetPeriod('last90', today)).toEqual({ from: '2026-09-05', to: today });
    expect(presetPeriod('year', today)).toEqual({ from: '2026-01-01', to: today });
    for (const k of ['all', 'last30', 'last90', 'year'] as const) {
      expect(presetOf(presetPeriod(k, today), today)).toBe(k);
    }
    expect(presetOf({ from: '2026-09-01', to: '2026-09-30' }, today)).toBe('custom');
  });
});
