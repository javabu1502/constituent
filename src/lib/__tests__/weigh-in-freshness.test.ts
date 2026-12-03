import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import {
  MANUAL_CHECK_MAX_AGE_DAYS,
  actionNewerThanPage,
  ageInDays,
  congressEndDate,
  congressHasEnded,
  diedWithCongress,
  findDatedPhrasing,
  manualCheckKind,
} from '../weigh-in-freshness';

const TODAY = new Date('2026-12-02T15:00:00Z');
const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const stalePhrases = (text: string, edited: string, today: Date = TODAY) =>
  findDatedPhrasing(text, today, at(edited))
    .filter((h) => h.stale)
    .map((h) => h.phrase);

describe('wording that has gone out of date', () => {
  it('flags relative wording once the page is old enough for it to be untrue', () => {
    expect(stalePhrases('A Senate vote is expected next week.', '2026-08-09')).toEqual(['next week', 'expected']);
    expect(stalePhrases('Congress is debating this right now.', '2026-08-09')).toEqual(['right now']);
  });

  it('leaves the same wording alone on a page edited days ago', () => {
    expect(stalePhrases('A Senate vote is expected next week.', '2026-11-30')).toEqual([]);
    expect(stalePhrases('Congress is debating this right now.', '2026-11-20')).toEqual([]);
    // Still listed, so the report shows it before it expires.
    const early = findDatedPhrasing('Congress is debating this right now.', TODAY, at('2026-11-20'));
    expect(early.map((h) => [h.phrase, h.stale])).toEqual([['right now', false]]);
  });

  it('flags a season once it is over, measured from the edit', () => {
    expect(stalePhrases('The House plans a vote this summer.', '2026-06-01')).toEqual(['this summer']);
    expect(stalePhrases('Leaders want it done this fall.', '2026-09-01')).toEqual([]);
    expect(stalePhrases('Leaders want it done this fall.', '2026-09-01', new Date('2026-12-22T00:00:00Z'))).toEqual([
      'this fall',
    ]);
    // Written after summer ended, "this summer" is next year's.
    expect(stalePhrases('Hearings are planned this summer.', '2026-10-15')).toEqual([]);
  });

  it('flags a named date that was ahead at the last edit and has passed', () => {
    expect(stalePhrases('Funding runs out on December 11 unless Congress acts.', '2026-08-19', new Date('2026-12-12T12:00:00Z'))).toEqual([
      'December 11',
    ]);
    expect(stalePhrases('The committee will mark it up in September 2026.', '2026-08-09')).toEqual(['September 2026']);
    expect(stalePhrases('The deadline is Sept. 30, 2026.', '2026-08-09')).toEqual(['Sept. 30, 2026']);
    expect(stalePhrases('Voters decide on Nov. 3.', '2026-08-15')).toEqual(['Nov. 3']);
  });

  it('reports a date already past at the last edit as history, not as stale', () => {
    const hits = findDatedPhrasing('The Senate passed it on June 4, 2026.', TODAY, at('2026-08-09'));
    expect(hits).toHaveLength(1);
    expect(hits[0].stale).toBe(false);
    expect(hits[0].phrase).toBe('June 4, 2026');
  });

  it('says nothing about a date still ahead', () => {
    expect(findDatedPhrasing('The 119th Congress ends January 3, 2027.', TODAY, at('2026-08-09'))).toEqual([]);
    // A day with no year, written in December, is the January ahead.
    expect(findDatedPhrasing('A vote is set for January 15.', new Date('2026-12-20T00:00:00Z'), at('2026-12-01'))).toEqual([]);
  });

  it('does not read ordinary words as months', () => {
    expect(findDatedPhrasing('States may 12 times a year march on. It may 2026.', TODAY, at('2026-03-01'))).toEqual([]);
  });

  it('handles empty text', () => {
    expect(findDatedPhrasing(null, TODAY, at('2026-03-01'))).toEqual([]);
    expect(findDatedPhrasing('', TODAY, at('2026-03-01'))).toEqual([]);
  });
});

describe('pages nothing can check automatically', () => {
  it('names the kind of page', () => {
    expect(manualCheckKind({ bill_level: 'state', bill_state: 'NV', bill_ref: 'Question 6' })).toBe('ballot measure');
    expect(manualCheckKind({ bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 280 (2025)' })).toBe('state bill');
    expect(manualCheckKind({ target_level: 'state', bill_ref: null })).toBe('state question');
    // A policy question with a dormant Congress number and no bill.
    expect(manualCheckKind({ bill_congress: 119, bill_ref: null })).toBe('no bill attached');
    expect(manualCheckKind({ bill_level: 'federal', bill_ref: 'S. 1318 (House substitute)' })).toBe('no bill attached');
  });

  it('is not needed for a bill Congress.gov reports on', () => {
    expect(manualCheckKind({ bill_congress: 119, bill_type: 's', bill_number: '2295', bill_ref: 'S. 2295' })).toBeNull();
  });

  it('measures age from the last edit', () => {
    const row = { created_at: '2026-08-15T21:25:21Z', updated_at: '2026-11-24T19:57:34Z' };
    expect(ageInDays(row, TODAY)).toBe(7);
    expect(ageInDays({ created_at: '2026-08-15T21:25:21Z' }, TODAY)).toBe(108);
    expect(108).toBeGreaterThan(MANUAL_CHECK_MAX_AGE_DAYS);
  });
});

describe('a bill that moved after the page was last edited', () => {
  const row = { updated_at: '2026-11-24T19:57:34Z' };
  it('flags an action dated after the edit', () => {
    expect(actionNewerThanPage('2026-11-30', row)).toBe(true);
  });
  it('does not flag an action on or before the day of the edit', () => {
    expect(actionNewerThanPage('2026-11-24', row)).toBe(false);
    expect(actionNewerThanPage('2026-07-01', row)).toBe(false);
    expect(actionNewerThanPage(null, row)).toBe(false);
  });
});

describe('the end of a Congress', () => {
  const bill = { bill_congress: 119, bill_type: 'hr', bill_number: '22' };

  it('ends the 119th on 2027-01-03', () => {
    expect(congressEndDate(119).toISOString().slice(0, 10)).toBe('2027-01-03');
    expect(congressEndDate(118).toISOString().slice(0, 10)).toBe('2025-01-03');
    expect(congressHasEnded(119, new Date('2027-01-02T23:00:00Z'))).toBe(false);
    expect(congressHasEnded(119, new Date('2027-01-03T00:00:00Z'))).toBe(true);
  });

  it('calls every pegged bill of an ended Congress dead unless enacted', () => {
    const after = new Date('2027-01-04T12:00:00Z');
    expect(diedWithCongress(bill, false, after)).toBe(true);
    expect(diedWithCongress(bill, true, after)).toBe(false);
    expect(diedWithCongress(bill, false, TODAY)).toBe(false);
    // The next Congress's bills are alive, and a page with no bill is not a bill.
    expect(diedWithCongress({ ...bill, bill_congress: 120 }, false, after)).toBe(false);
    expect(diedWithCongress({ bill_congress: 119 }, false, after)).toBe(false);
  });
});

describe('the weekly workflow', () => {
  const yml = readFileSync(path.resolve(__dirname, '../../../.github/workflows/weigh-in-freshness.yml'), 'utf8');
  const commands = yml
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');

  it('never runs the audit with --apply', () => {
    expect(commands).toContain('scripts/audit-weigh-in-freshness.ts --fail-on-flagged');
    expect(commands).not.toContain('--apply');
  });

  it('runs weekly and by hand, and writes the report to the job summary', () => {
    expect(commands).toMatch(/cron: '\d+ \d+ \* \* \d'/);
    expect(commands).toContain('workflow_dispatch');
    expect(commands).toContain('GITHUB_STEP_SUMMARY');
  });

  it('refuses --apply under CI in the script itself', () => {
    const script = readFileSync(path.resolve(__dirname, '../../../scripts/audit-weigh-in-freshness.ts'), 'utf8');
    expect(script).toContain("--apply is not allowed under CI");
  });
});
