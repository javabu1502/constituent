import { describe, it, expect } from 'vitest';
import { judgeInput, thinNote } from '../story-guide-prompt';
import { THIN_STORY_WORDS } from '../story-guide-turn';

/**
 * A teller who has said very little can still cover the five things the
 * sufficiency judge looks for, so the guide closed on ninety words. The judge
 * is told what a short total means; it still decides.
 */
describe('the note the judge gets for a teller who has said little', () => {
  const campaign = { headline: 'Child care stories' } as never;
  const messages = [{ role: 'assistant', content: 'Tell us what happened.' }, { role: 'user', content: 'My day care closed.' }];

  it('says how many words, that it is not enough, and what to ask for next', () => {
    const note = thinNote(92);
    expect(note).toContain('92 words');
    expect(note).toContain('"enough" is false');
    expect(note).toMatch(/declined or said they have nothing to add/);
  });

  it('is part of what the judge reads only when it is passed', () => {
    expect(judgeInput(campaign, messages, [], [], thinNote(92))).toContain('92 words in all');
    expect(judgeInput(campaign, messages, [])).not.toContain('words in all');
  });

  it('the line between thin and not is 200 words', () => {
    expect(THIN_STORY_WORDS).toBe(200);
  });
});
