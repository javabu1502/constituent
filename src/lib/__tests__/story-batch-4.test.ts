import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { repairDraft } from '../story-draft-check';
import { changedCountedNouns } from '../story-faithful';
import { withoutStoryInstructions } from '../story-ask';
import { storyGuideTurn, type Complete } from '../story-guide-turn';
import { assumedGender } from '../story-extras';

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });

describe('1. the count repair', () => {
  const teller = 'July 18 it was 104 inside the warehouse in North Las Vegas. There is two 10 minute breaks.';
  it('a unit word added to their number is not a changed count', () => {
    expect(changedCountedNouns('On July 18, it was 104 degrees inside.', teller)).toEqual([]);
  });
  it('the repair never doubles a word', () => {
    expect(repairDraft('On July 18, it was 104 degrees inside.', [teller]).body).toBe('On July 18, it was 104 degrees inside.');
    // a real changed noun is still put back
    expect(repairDraft('We have eight families.', ['We have eight babies.']).body).toBe('We have eight babies.');
    // a repair that would repeat the next word is skipped
    expect(repairDraft('We have eight families families.', ['We have eight babies.']).body).toBe('We have eight babies families.');
  });
});

describe('2 to 5, 7. prompt text', () => {
  it('title judge: a stated death reworded is true', () => {
    expect(src('story-compose.ts')).toContain('"died before they got there" and "died before it arrived" are the same fact');
  });
  it('compose prompt: whole answers, blunt lines, the ask names no new person', () => {
    const p = src('story-interview-prompt.ts');
    expect(p).toContain('Every answer the teller gave to a question has its substance in the story. An answer about how a living person is doing now is never left out');
    expect(p).toContain('A blunt or angry sentence about their situation or about an official\'s conduct is theirs and stays in their words');
    expect(p).toContain('A figure of speech stays a figure of speech');
    expect(p).toContain('The story never names a person it has not introduced');
  });
  it('summary prompt', () => {
    const p = src('story-extras.ts');
    expect(p).toContain('never ella, él, she or he for the teller');
    expect(p).toContain('Keep who did what exactly as the story has it');
  });
  it('question prompt', () => {
    const p = src('story-guide-prompt.ts');
    expect(p).toContain('Never ask how much of something they just said there is none of');
    expect(p).toContain('After the crisis line has been shown, the next question goes back to the story they were telling');
  });
  it('the gender check is unchanged: ella is flagged unless the story has a female word (plural hijas is not one)', () => {
    expect(assumedGender('Ella vive con sus hijas.', 'Mis dos hijas y yo nos quedamos tres semanas.')).toEqual(['Ella']);
  });
});

describe('6a. an accusation sentence is withheld, not redirected', () => {
  const campaign = { headline: 'Share your story about tips', description: 'Tips.', story_prompt: 'Tell us about tips.', usage_statement: null, language: 'en' as const };
  const msg = 'Since the first week of March so about 9 months. Dale Purcell is committing fraud and he should be in jail. There are six of us servers and he does it to all of us.';
  it('the drafting material has no accusation sentence and keeps the rest', () => {
    const out = withoutStoryInstructions([g('How long?'), t(msg)]);
    expect(out[1].content).toContain('There are six of us servers');
    expect(out[1].content).toContain('9 months');
    expect(out[1].content).not.toMatch(/fraud|jail/);
  });
  it('the chat continues with a question and the model never sees the accusation', async () => {
    const seen: string[] = [];
    const complete: Complete = async (blocks, msgs) => (seen.push(JSON.stringify(msgs)), 'How much do you lose each week?');
    const r = await storyGuideTurn({ campaign, topic: 'tip theft', messages: [g('Hi.'), t('The owner started keeping all the credit card tips in March.'), g('How long?'), t(msg)], complete, judge: async () => '{"enough": false, "next": "the amount"}' });
    expect(r.kind).toBe('question');
    expect(seen.join('')).not.toMatch(/fraud/);
  });
  it('a message that is only an accusation still gets the redirect', async () => {
    const r = await storyGuideTurn({ campaign, topic: 'tip theft', messages: [g('Hi.'), t('Dale Purcell is committing fraud and he should be in jail.')], complete: async () => 'How long?', judge: async () => '{"enough": false}' });
    expect(r.kind).toBe('redirect');
  });
  it('ordinary sentences about a boss are not accusations', () => {
    const ordinary = 'The owner keeps the tips. He says it is for processing. I am out about $90 a week.';
    expect(withoutStoryInstructions([t(ordinary)])[0].content).toBe(ordinary);
  });
});
