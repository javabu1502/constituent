import { describe, it, expect } from 'vitest';
import { personalSubject, subjectProblems } from '@/lib/subject-line';

const lovelock = { supporter: 'The drugstore here in Lovelock closed in March. It is 58 miles to a pharmacy now. A town this size needs a drugstore.', billRef: 'AB 266', topic: 'Keep a drugstore in every town', city: 'Lovelock' };

describe('the fair subject test (state and local)', () => {
  const s = "Lovelock's drugstore closed, 58 miles to the nearest pharmacy";
  it('rejects "nearest" under the strict test, as it always did', () => {
    expect(personalSubject(s, lovelock).subject).toBeNull();
  });
  it('does not reject for "nearest"', () => {
    expect(personalSubject(s, { ...lovelock, fair: true }).subject).toBe(s);
  });
  it('other ordinary words do not reject: "still", "again", "hit"', () => {
    const heater = { supporter: 'My heater was out 7 weeks and my power bill was $310.', topic: 'utility shutoffs' };
    expect(personalSubject('My heater was out 7 weeks and my power bill hit $310', { ...heater, fair: true }).subject).not.toBeNull();
    expect(personalSubject('Still waiting on my heater after 7 weeks, bill $310 again', { ...heater, fair: true }).subject).not.toBeNull();
  });
  it('an invented number still rejects', () => {
    const r = personalSubject("Lovelock's drugstore closed, 85 miles to the nearest pharmacy", { ...lovelock, fair: true });
    expect(r.subject).toBeNull();
    expect(r.reason).toMatch(/85/);
  });
  it('an invented name or place still rejects', () => {
    expect(personalSubject("Lovelock's drugstore closed and Walmart in Winnemucca is the nearest", { ...lovelock, fair: true }).subject).toBeNull();
  });
  it('two invented plain claims still reject, and so does one inside a family claim', () => {
    expect(personalSubject('The drugstore closed because the owner retired and sold the building', { ...lovelock, fair: true }).subject).toBeNull();
    expect(personalSubject('My mother skipped her pills after the drugstore closed', { ...lovelock, fair: true }).subject).toBeNull();
  });
  it('the other checks are unchanged: dash, question, accusation, hardship', () => {
    expect(subjectProblems('The drugstore closed. Why?', { ...lovelock, fair: true })).toContain('a question');
    expect(subjectProblems('The drugstore closed and my mother died', { ...lovelock, fair: true })).toContain('hardship word');
  });
});
