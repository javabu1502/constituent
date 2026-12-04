import { describe, it, expect } from 'vitest';
import { parseTalkingPoints, talkingPointCoverage, pointKeyTerms } from '../talking-points';

const TEMPLATE = `- Nevada has lost 1,200 licensed child care slots since 2020.
- The subsidy cliff cuts families off after a raise of a few cents an hour.
- Providers earn less than parking attendants; turnover tops 30% a year.`;

describe('parseTalkingPoints', () => {
  it('splits bullets and numbered lines', () => {
    expect(parseTalkingPoints(TEMPLATE)).toHaveLength(3);
    expect(parseTalkingPoints('1. First point here.\n2) Second point here.')).toEqual(['First point here.', 'Second point here.']);
  });
  it('falls back to sentences for one paragraph', () => {
    const pts = parseTalkingPoints('Slots are vanishing statewide. The cliff punishes raises. Providers cannot stay open.');
    expect(pts).toHaveLength(3);
  });
  it('returns nothing for empty input', () => {
    expect(parseTalkingPoints('')).toEqual([]);
    expect(parseTalkingPoints(null)).toEqual([]);
  });
});

describe('pointKeyTerms', () => {
  it('keeps numbers and distinctive words, drops filler', () => {
    const terms = pointKeyTerms('Nevada has lost 1,200 licensed child care slots since 2020.');
    expect(terms).toContain('1200');
    expect(terms).toContain('licens');
    expect(terms).not.toContain('nevada');
  });
});

describe('talkingPointCoverage', () => {
  const points = parseTalkingPoints(TEMPLATE);
  it('credits a point made in other words when its key ideas appear', () => {
    const body = 'My daughter waited eight months for a spot. Across the state 1,200 licensed slots have disappeared since 2020, so that wait is not unusual. When my wife got a small raise we nearly lost our subsidy, which is the cliff everyone warns about.';
    const { covered, missing } = talkingPointCoverage(body, points);
    expect(covered).toHaveLength(2);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatch(/Providers earn/);
  });
  it('credits a point by its number alone', () => {
    const { covered } = talkingPointCoverage('Turnover in this field tops 30% a year.', points);
    expect(covered.some((p) => /parking attendants/.test(p))).toBe(true);
  });
  it('reports everything missing for an unrelated draft', () => {
    const { missing } = talkingPointCoverage('I love my town and I vote every year.', points);
    expect(missing).toHaveLength(3);
  });
});

describe('short points', () => {
  it('a point made of short words still has terms and is not covered by default', () => {
    expect(pointKeyTerms('Cars are good')).toEqual(expect.arrayContaining(['car', 'good']));
    const { missing } = talkingPointCoverage('I want AB1 to pass.', ['Cars are good', 'We love Cars']);
    expect(missing).toHaveLength(2);
  });
  it('covers a short point when all of its words appear, plural or not', () => {
    const { covered } = talkingPointCoverage('Every car is good to have.', ['Cars are good', 'We love Cars']);
    expect(covered).toEqual(['Cars are good']);
  });
  it('keeps very short lines as points', () => {
    expect(parseTalkingPoints('Cars rock\nVans roll')).toEqual(['Cars rock', 'Vans roll']);
  });
});

describe('parseTalkingPoints does not split on abbreviations (round 2, B4)', () => {
  const REPORT_POINT =
    'Rural hospitals are cutting services because Medicare and Medicaid payments do not cover what care costs in a small town. When a labor and delivery unit or an emergency room closes, patients drive hours for care that used to be minutes away. Nurses and doctors leave, and the hospital that remains moves closer to closing for good. H.R. 3390 gives critical access hospitals five years of operating support so they can keep those units open.';
  it('the report paragraph is four points and none reads "H.R."', () => {
    const pts = parseTalkingPoints(REPORT_POINT);
    expect(pts).toHaveLength(4);
    expect(pts[3]).toMatch(/^H\.R\. 3390 gives critical access hospitals/);
    expect(pts.some((p) => p === 'H.R.')).toBe(false);
  });
  it.each([
    ['S. 1318 funds clinics. It starts in 2027.', ['S. 1318 funds clinics.', 'It starts in 2027.']],
    ['Ask Sen. Rosen to back the bill. She sits on Finance.', ['Ask Sen. Rosen to back the bill.', 'She sits on Finance.']],
    ['Dr. Lee runs the clinic. It serves 4.5 million people.', ['Dr. Lee runs the clinic.', 'It serves 4.5 million people.']],
    ['Rep. Amodei voted in the U.S. House. The vote was close.', ['Rep. Amodei voted in the U.S. House.', 'The vote was close.']],
    ['This is bill No. 5 in the series. It is new.', ['This is bill No. 5 in the series.', 'It is new.']],
    ['H.R. 2184 caps interest at 2.5 percent. Borrowers save money.', ['H.R. 2184 caps interest at 2.5 percent.', 'Borrowers save money.']],
  ])('keeps %s together', (text, expected) => {
    expect(parseTalkingPoints(text)).toEqual(expected);
  });
  it('a point under 3 content characters is never a point, in a list or a paragraph', () => {
    expect(parseTalkingPoints('H.R.\nAB\nPay drivers fairly\nKids need a safe ride')).toEqual(['Pay drivers fairly', 'Kids need a safe ride']);
    expect(parseTalkingPoints('Fund rural hospitals now. H.R. Then keep them open.').every((p) => p.length > 4)).toBe(true);
  });
});
