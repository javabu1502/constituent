import { describe, expect, it } from 'vitest';
import { classifyAnswer as storyClassify } from '@/lib/copy/storyteller';
import { classifyAnswer as guideClassify } from '@/lib/guide-engine/answer';

const LONG = 'I told the clerk, just write it down, and she did, and then nothing happened for three months while we waited for the letter that never came.';

describe('a quoted "write it" is part of the story', () => {
  it('story chat: a quoted instruction in a long answer is an answer', () => {
    expect(storyClassify(LONG)).not.toBe('write_it');
    expect(storyClassify('I told the clerk, just write it down.')).not.toBe('write_it');
    expect(storyClassify('She said just write it and we left for the clinic.')).not.toBe('write_it');
  });
  it('story chat: a real instruction still ends it', () => {
    for (const t of ['Just write it.', 'I oppose it, just write it', 'The bus stopped in March and we drive 40 miles now. Just write it for me.', 'escríbalo ya', 'escribelo tu']) {
      expect(storyClassify(t)).toBe('write_it');
    }
  });
  it('campaign and contact chats share the fix', () => {
    expect(guideClassify(LONG)).not.toBe('just_write');
    expect(guideClassify('Just write it.')).toBe('just_write');
    expect(guideClassify('I oppose it, just write it')).toBe('just_write');
    expect(guideClassify('The rent went up twice this year. Just write it for me.')).toBe('just_write');
    expect(guideClassify('escríbalo ya')).toBe('just_write');
    expect(guideClassify('escribelo tu')).toBe('just_write');
  });
});
