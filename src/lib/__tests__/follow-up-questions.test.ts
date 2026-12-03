import { describe, it, expect } from 'vitest';
import { capFollowUpQuestions, MAX_FOLLOW_UP_QUESTIONS } from '../follow-up-questions';

describe('capFollowUpQuestions', () => {
  it('keeps the first two questions in order', () => {
    expect(capFollowUpQuestions(['a?', 'b?', 'c?', 'd?'])).toEqual(['a?', 'b?']);
    expect(MAX_FOLLOW_UP_QUESTIONS).toBe(2);
  });
  it('drops blanks and non-strings before capping', () => {
    expect(capFollowUpQuestions([' ', 3, ' a? ', 'b?', 'c?'])).toEqual(['a?', 'b?']);
  });
  it('handles a non-array', () => {
    expect(capFollowUpQuestions(null)).toEqual([]);
  });
});
