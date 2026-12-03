import { describe, it, expect } from 'vitest';
import { closedNoticeContent, isBallotMeasure, outcomeStatement } from '../closed-notice';

describe('telling a ballot question from a bill', () => {
  it('recognises ballot references', () => {
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: 'Question 6' })).toBe(true);
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: 'Proposition 50' })).toBe(true);
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: 'Amendment 3' })).toBe(true);
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: 'Ballot Measure 118' })).toBe(true);
  });

  it('does not call a bill a ballot question', () => {
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: 'AB 280 (2025)' })).toBe(false);
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: 'SB 120' })).toBe(false);
    expect(isBallotMeasure({ bill_level: 'state', bill_ref: '2026 special session amendment' })).toBe(false);
    expect(isBallotMeasure({ bill_level: 'federal', bill_ref: 'H.R. 22', bill_congress: 119 })).toBe(false);
    expect(isBallotMeasure({ bill_ref: null })).toBe(false);
  });
});

describe('the recorded note as a sentence', () => {
  it('ends a bare note with a period', () => {
    expect(outcomeStatement('Became Public Law No: 119-21')).toBe('Became Public Law No: 119-21.');
    expect(outcomeStatement('Nevada voters approved Question 6 on November 3, 2026.')).toBe(
      'Nevada voters approved Question 6 on November 3, 2026.'
    );
  });

  it('turns the bracketed date the audit records into words', () => {
    expect(outcomeStatement('Became Public Law No: 119-101. (2026-10-14)')).toBe(
      'Became Public Law No: 119-101 on October 14, 2026.'
    );
    expect(outcomeStatement('Vetoed by President (2026-09-02)')).toBe('Vetoed by President on September 2, 2026.');
  });

  it('is empty when there is no note', () => {
    expect(outcomeStatement(null)).toBe('');
    expect(outcomeStatement('   ')).toBe('');
  });
});

describe('what the closed notice says', () => {
  const weighIn = { language: 'en', isStory: false, isOfficial: true };

  it('states a decided weigh-in in the recorded words, under a neutral heading', () => {
    const n = closedNoticeContent({
      ...weighIn,
      outcome: 'passed',
      outcomeNote: 'Became Public Law No: 119-21',
      billRef: 'H.R. 1',
      billLevel: 'federal',
      billCongress: 119,
    });
    expect(n.decided).toBe(true);
    expect(n.heading).toBe('This question has been decided.');
    expect(n.statement).toBe('Became Public Law No: 119-21.');
    expect(n.body).toBe('It is no longer collecting messages.');
    expect(n.outcomeLine).toBe('');
  });

  it('never says legislation passed for a ballot question', () => {
    const withNote = closedNoticeContent({
      ...weighIn,
      outcome: 'passed',
      outcomeNote: 'Nevada voters approved Question 6 on November 3, 2026',
      billRef: 'Question 6',
      billLevel: 'state',
    });
    expect(withNote.statement).toBe('Nevada voters approved Question 6 on November 3, 2026.');

    for (const outcome of ['passed', 'failed']) {
      const noNote = closedNoticeContent({ ...weighIn, outcome, billRef: 'Question 7', billLevel: 'state' });
      expect(noNote.heading).toBe('This question has been decided.');
      expect(noNote.statement).not.toMatch(/legislat|congress/i);
      expect(noNote.statement).toMatch(/^Voters (approved|rejected) the measure\.$/);
    }
  });

  it('falls back to the fixed sentence for a bill with no note', () => {
    const n = closedNoticeContent({ ...weighIn, outcome: 'vetoed', billRef: 'S. 5', billLevel: 'federal', billCongress: 119 });
    expect(n.statement).toBe('The legislation was vetoed.');
  });

  it('keeps an organization campaign as it was, and does not publish its note', () => {
    const n = closedNoticeContent({
      language: 'en',
      isStory: false,
      isOfficial: false,
      outcome: 'passed',
      outcomeNote: 'Internal: thank the coalition before announcing.',
    });
    expect(n.decided).toBe(false);
    expect(n.heading).toBe('This campaign is closed');
    expect(n.statement).toBe('');
    expect(n.outcomeHeading).toBe('How it ended');
    expect(n.outcomeLine).toBe('The legislation passed.');
  });

  it('says only that it is closed when no outcome was recorded', () => {
    const n = closedNoticeContent({ ...weighIn, outcome: null });
    expect(n.decided).toBe(false);
    expect(n.heading).toBe('This campaign is closed');
    expect(n.outcomeLine).toBe('');
  });

  it('has Spanish wording for a decided question', () => {
    const n = closedNoticeContent({ ...weighIn, language: 'es', outcome: 'failed', billRef: 'Question 7', billLevel: 'state' });
    expect(n.heading).toBe('Esta pregunta ya se decidió.');
    expect(n.statement).toBe('Los votantes rechazaron la medida.');
  });
});
