import { describe, it, expect } from 'vitest';
import { pointsNotVerbatim, putPointsVerbatim } from '@/lib/letter-fidelity';

// Jared 2026-12-07: "We need the talking points included in all letters and verbatim."
describe('pointsNotVerbatim', () => {
  it('ignores case, punctuation and the closing period', () => {
    expect(pointsNotVerbatim('Child care, costs many families more than their HOUSING!', ['Child care costs many families more than their housing.'])).toEqual([]);
  });
  it('names a reworded point', () => {
    expect(pointsNotVerbatim('Care costs more than housing for many families.', ['Child care costs many families more than their housing.'])).toHaveLength(1);
  });
});

describe('putPointsVerbatim', () => {
  const pt = 'Programs are turning families away because they cannot staff classrooms at the pay they can offer today.';
  const person = 'I direct a center in Eau Claire. We have a waitlist of 40 families because I cannot hire assistant teachers at fourteen dollars an hour.';
  it('swaps the sentence that rewords the point for the point as written', () => {
    const body = 'We have a waitlist of 40 families because I cannot hire assistant teachers at fourteen dollars an hour. Centers like mine turn families away when we cannot fill a classroom at the wages we can pay. Please fund the budget.';
    const r = putPointsVerbatim(body, [pt], person);
    expect(r.swapped).toBe(1);
    expect(r.body).toContain(pt);
    expect(r.body).not.toContain('wages we can pay');
    expect(r.body).toContain('waitlist of 40 families');
  });
  it('never replaces a sentence of the person\'s; the point is added instead', () => {
    const body = 'We have a waitlist of 40 families because I cannot hire assistant teachers at fourteen dollars an hour.';
    const r = putPointsVerbatim(body, [pt], person);
    expect(r.swapped).toBe(0);
    expect(r.added).toBe(1);
    expect(r.body.startsWith(body)).toBe(true);
    expect(r.body).toContain(pt);
  });
  it('never replaces a sentence that holds another point word for word', () => {
    const other = 'Child care costs many families more than their housing.';
    const body = `I run a center. ${other}`;
    const r = putPointsVerbatim(body, ['Child care costs families a lot more than housing in many places.'], '', ['Child care costs families a lot more than housing in many places.', other]);
    expect(r.body).toContain(other);
  });
});
