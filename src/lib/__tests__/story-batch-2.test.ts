import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { storyGuideTurn, type Complete } from '../story-guide-turn';
import { composeStory } from '../story-compose';
import { assumedGender } from '../story-extras';
import { withoutWithheldWords, type CoreInput } from '../core-draft';
import { CRISIS as CRISIS_LINES } from '../campaign-guide-state';
import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const campaign = { headline: 'Share your insurance story', description: 'Stories.', story_prompt: 'Tell us about insurance.', usage_statement: null, language: 'en' as const };
const NOT = async () => '{"enough": false, "next": "where it stands"}';

describe('1. a second said/told hit is a hard fault', () => {
  it('both wordings flagged: the flagged wording is never sent', async () => {
    const BAD = 'What did the insurance company say when they denied it?';
    const seen: string[] = [];
    const complete: Complete = async (blocks) => {
      seen.push(blocks.map((b) => b.text).join('\n'));
      return BAD;
    };
    const r = await storyGuideTurn({ campaign, topic: 'insurance', messages: [g('Hi.'), t('The insurance denied my claim in March.')], complete, judge: NOT });
    expect(r.reply).not.toBe(BAD);
    expect(r.source).toBe('fixed');
    expect(seen.length).toBeLessThanOrEqual(3);
  });
  it('a clean retry after one flagged wording is still sent', async () => {
    let n = 0;
    const complete: Complete = async () => (n++ === 0 ? 'What did the insurance company say when they denied it?' : 'What happened after the denial?');
    const r = await storyGuideTurn({ campaign, topic: 'insurance', messages: [g('Hi.'), t('The insurance denied my claim in March.')], complete, judge: NOT });
    expect(r.reply).toBe('What happened after the denial?');
  });
});

describe('2 and 3. question prompt text', () => {
  const p = src('story-guide-prompt.ts');
  it('where something stands, and no presupposition', () => {
    expect(p).toContain('Ask where something stands only when they have not just told you.');
    expect(p).toContain('A question never takes for granted something their last message ruled out');
  });
  it('after a death, no retelling of the days before', () => {
    expect(p).toContain('do not ask them to retell the days or weeks before the death');
  });
});

describe('4. answers reach the drafter with their question', () => {
  it('the transcript pairs each answer with the question before it', async () => {
    let user = '';
    await composeStory({
      messages: [g('Hi.'), t('We lost our income in March.'), g('How much income did your household lose over those 16 days?'), t('About $2,800 a month')],
      language: 'en',
      complete: async (_b, u: string) => ((user = u), JSON.stringify({ title: 'x', body: 'We lost about $2,800 a month in income.', notes: [] })),
    });
    expect(user).toMatch(/Guide: How much income did your household lose over those 16 days\?\n\nStoryteller: About \$2,800 a month/);
  });
  it('the compose prompt says a short answer means what the question asked', () => {
    expect(STORY_COMPOSE_PROMPT).toContain('never restate it as a different fact');
  });
});

describe('5. titles and summaries', () => {
  it('title judge prompt', () => {
    const s = src('story-compose.ts');
    expect(s).toContain('A number in the title must be a number the teller wrote, never a sum or count worked out from theirs');
    expect(s).toContain('A cause in the title must be the cause they gave.');
  });
  it('summary prompt', () => {
    const s = src('story-extras.ts');
    expect(s).toContain('no worked-out totals or sums');
    expect(s).toMatch(/Never write mother, father, woman, man, wife, husband, widow, widower/);
  });
  it('widow and widower are flagged unless the story uses the word', () => {
    const body = 'My husband died in June and I am still paying his hospital bills.';
    expect(assumedGender('A person whose husband died, and his widow is still paying $2,100.', body)).toContain('widow');
    expect(assumedGender('Una viuda sigue pagando.', 'Mi esposo murió.')).toContain('viuda');
    expect(assumedGender('A widower pays the bills.', 'I am a widower and I pay the bills.')).toEqual([]);
    // ordinary sentences are untouched
    expect(assumedGender('A parent pays $2,100 for care after the clinic closed.', 'I pay $2,100 for care.')).toEqual([]);
    expect(assumedGender('A person describes a window that was never repaired.', 'A tree fell.')).toEqual([]);
  });
});

describe('6. a raw campaign post drops the crisis turn from personalWhy too', () => {
  const CRISIS = CRISIS_LINES.en;
  const danger = 'Ya tengo las pastillas contadas y no quiero seguir.';
  const interview = [g('Hi. What happened?'), t('My mother lost her aide hours in March.'), g('What else?'), t(danger), g(`${CRISIS} What is the next thing?`), t('ok'), g('What changed at home?'), t('She is alone all day now.')];
  const base = (extra: Partial<CoreInput>) => ({ issue: 'Aide hours', personalWhy: `My mother lost her aide hours in March.\n${danger}\nok\nShe is alone all day now.`, interview, ...extra }) as unknown as CoreInput;
  it('raw campaign post: the dropped turn leaves personalWhy', () => {
    const out = withoutWithheldWords(base({ campaignSlug: 'aide-hours' }));
    expect(out.personalWhy).not.toContain('pastillas');
    expect(out.personalWhy).toContain('My mother lost her aide hours in March.');
    expect(out.personalWhy).toContain('She is alone all day now.');
    expect(out.personalWhy).not.toMatch(/(^|\n)ok(\n|$)/);
  });
  it('without a campaign slug nothing changes', () => {
    const out = withoutWithheldWords(base({}));
    expect(out.personalWhy).toContain('pastillas');
  });
  it('a short ordinary turn never removes a word from a sentence', () => {
    const out = withoutWithheldWords(base({ campaignSlug: 'x', personalWhy: 'My mother lost her aide hours. She said ok when I asked. ok' }));
    expect(out.personalWhy).toContain('She said ok when I asked.');
  });
});
