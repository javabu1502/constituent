import { describe, it, expect } from 'vitest';
import { clipAtSentence } from '../clip-sentence';

describe('clipAtSentence', () => {
  it('returns short text whole', () => {
    expect(clipAtSentence('Senators decide this.', 240)).toBe('Senators decide this.');
  });
  it('cuts long text at the last sentence end', () => {
    const t = 'First sentence here. Second sentence here. Third sentence runs on and on and on.';
    expect(clipAtSentence(t, 50)).toBe('First sentence here. Second sentence here.');
  });
  it('never cuts mid-word', () => {
    const t = 'This is one long sentence with no end inside the limit so the audience is cut';
    expect(clipAtSentence(t, 60)).toBeNull();
  });
  it('handles empty input', () => {
    expect(clipAtSentence('', 240)).toBeNull();
    expect(clipAtSentence(null)).toBeNull();
  });
});
