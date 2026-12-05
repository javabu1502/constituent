import { describe, expect, it } from 'vitest';
import { storyGuideTurn } from '@/lib/story-guide-turn';
import { correctionFor, type Violation } from '@/lib/story-guide-guards';

const campaign = { headline: 'Share your story about the county road', description: 'County roads.', story_prompt: 'Tell us about the road.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const NOT = async () => '{"enough": false, "next": "where things stand now"}';
const M = [g('Hi. To start: tell us your story.'), t('The county road to our farm washes out every spring and the school bus will not come down it.'), g('What happened after the last washout?'), t('We were cut off for nine days in February.')];
const json = (question: string, assumes: string | null = null) => JSON.stringify({ question, assumes, answered: null });

describe('the retry after a hard fault says one open question, no "or"', () => {
  it('correctionFor on a hard fault', () => {
    const hard: Violation = { guard: 'f', tier: 'safety', quote: 'Did you pay the county?', why: 'it adds a number they did not give (60)' };
    expect(correctionFor([hard], 'Did you pay the county $60?', false)).toMatch(/one open question[^.]*no "or" anywhere/);
  });
  it('the turn: hard fault first, then the retry is told, and an either-or retry is still sent as today', async () => {
    const prompts: string[] = [];
    const replies = [json('What did the county charge you $75 to fix?'), json('After February, did the road get graded or has it stayed the same?')];
    let i = 0;
    const r = await storyGuideTurn({ campaign, topic: 'the county road', messages: M, judge: NOT, complete: async (system) => { prompts.push(system.map((b) => b.text).join('\n')); return replies[Math.min(i++, 1)]; } });
    expect(prompts[1]).toMatch(/no "or" anywhere/);
    expect(r.reply).toMatch(/graded or has it stayed/);
    expect(r.kind).toBe('question');
  });
});
