import { describe, it, expect } from 'vitest';
import { classifyAnswer, wordCount } from '../answer-kind';

describe('classifyAnswer', () => {
  it('treats declines as declines in English', () => {
    for (const t of ['I’d rather not say.', "I'd rather not say.", 'skip', 'Skip this', 'That\'s private', 'no thanks', 'prefer not to say', '', 'nope']) {
      expect(classifyAnswer(t)).toBe('decline');
    }
  });
  it('treats declines as declines in Spanish', () => {
    for (const t of ['Prefiero no decirlo.', 'Es privado', 'no quiero compartirlo', 'saltar', 'no gracias']) {
      expect(classifyAnswer(t)).toBe('decline');
    }
  });
  it('recognises a request to just write it', () => {
    for (const t of ['just write it', 'Please just write the letter', 'you write it', 'Skip the questions', 'Solo escríbala', 'escríbala usted', 'sin preguntas']) {
      expect(classifyAnswer(t)).toBe('just_write');
    }
  });
  it('counts a real answer as an answer, however short', () => {
    expect(classifyAnswer('I was a child that was hungry')).toBe('answer');
    expect(classifyAnswer('Yo pasé hambre de niña')).toBe('answer');
    expect(classifyAnswer('We skipped meals most weeks that winter and my mother worked nights to cover it, and I would rather not say more about the details but it mattered a lot to our whole family')).toBe('answer');
  });
  it('counts words', () => {
    expect(wordCount('  one two  three ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });
});
