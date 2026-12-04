import { describe, it, expect, vi } from 'vitest';
import { chooseTopicWithModel, topicPrompt } from '../topic-ai';
import { LOC_TOPICS } from '../constants';

describe('model topic step (mocked, draft time only)', () => {
  it('lists all 32 values in the prompt and is called once', async () => {
    const complete = vi.fn(async () => 'Animals');
    expect(await chooseTopicWithModel('end puppy mills', complete)).toBe('Animals');
    expect(complete).toHaveBeenCalledTimes(1);
    for (const t of LOC_TOPICS) expect(topicPrompt('x')).toContain(t);
  });
  it('tolerates quotes and a trailing period', async () => {
    expect(await chooseTopicWithModel('x', async () => '"Energy".')).toBe('Energy');
  });
  it('discards an answer that is not one of the 32', async () => {
    expect(await chooseTopicWithModel('x', async () => 'Pets and Wildlife')).toBeNull();
  });
  it('a failing model returns null so the default applies', async () => {
    expect(await chooseTopicWithModel('x', async () => { throw new Error('down'); })).toBeNull();
  });
});
