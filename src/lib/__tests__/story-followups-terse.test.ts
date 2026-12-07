import { describe, expect, it } from 'vitest';
import { storyGuideTurn, askFirst, CLOSING_EN, NEED_MORE_EN } from '@/lib/story-guide-turn';
import { storyCanDraft, tellerWordCount } from '@/lib/copy/storyteller';

const campaign = { headline: 'Share your story about water shutoffs', description: 'Water shutoffs.', story_prompt: 'Tell us about a time your water was shut off.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const ASK = askFirst('water shutoffs', 'en');
const NOT = async () => '{"enough": false, "next": "where things stand now"}';
const never = async () => { throw new Error('no model call expected'); };

// 23 words after 7 guide questions and the ask, the ask last and answered.
const answers = ['shut off', 'in july', 'eleven days', 'jugs', 'bill was 386', 'back in august', 'me and kids', 'yes'];
const base: { role: string; content: string }[] = [g('Hi. To start: tell us your story.')];
answers.forEach((a, i) => { base.push(t(a)); base.push(g(i === answers.length - 1 ? ASK : `Question ${i + 1} about the shutoff?`)); });
const T23 = [...base, t('give people a payment plan first')];

describe('the tersest teller no longer dead-ends', () => {
  it('has 23 words, under the 25 floor', () => {
    expect(tellerWordCount(T23)).toBe(23);
    expect(storyCanDraft(T23)).toBe(false);
  });
  it('is sent the existing add-more line, not "not enough here yet"', async () => {
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: T23, complete: never, judge: NOT });
    expect(r.kind).toBe('say');
    expect(r.reply).not.toBe(NEED_MORE_EN);
    expect(r.reply).not.toMatch(/not enough here yet/);
    expect(r.reply).toMatch(/^Add a few more sentences in your own words whenever you are ready/);
  });
  it('their next message of any length counts, and the draft is offered once the floor is met', async () => {
    const one = [...T23, g('Add a few more sentences'), t('ok')];
    expect(storyCanDraft(one)).toBe(false);
    const r1 = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: one, complete: never, judge: NOT });
    expect(r1.kind).toBe('say');
    const two = [...T23, g('Add a few more sentences'), t('thank you')];
    expect(storyCanDraft(two)).toBe(true);
    const r2 = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: two, complete: never, judge: NOT });
    expect(r2.kind).toBe('close');
    expect(r2.reply).toBe(CLOSING_EN);
  });
});
