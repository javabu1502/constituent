import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { storyGuideTurn, type Complete } from '../story-guide-turn';
import { composeStory, settleTitle } from '../story-compose';
import { titleProblems } from '../story-faithful';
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
  it('a /contact post (no campaign slug) is filtered the same way', () => {
    const out = withoutWithheldWords(base({}));
    expect(out.personalWhy).not.toContain('pastillas');
  });
  it('a short ordinary turn never removes a word from a sentence', () => {
    const out = withoutWithheldWords(base({ campaignSlug: 'x', personalWhy: 'My mother lost her aide hours. She said ok when I asked. ok' }));
    expect(out.personalWhy).toContain('She said ok when I asked.');
  });
});

describe('6b. a dropped turn is matched only as a whole paragraph', () => {
  const CRISIS = CRISIS_LINES.en;
  it('the story sentence that contains the danger words is untouched, the standalone line goes', () => {
    const story = 'My son told me I want to die when the school called. He is 9.';
    const interview = [g('Hi.'), t(story), g('What else?'), t('I want to die'), g(`${CRISIS} What next?`), t('ok')];
    const out = withoutWithheldWords({ issue: 'x', campaignSlug: 'c', interview, personalWhy: `${story}\n\nI want to die\n\nok` } as unknown as CoreInput);
    expect(out.personalWhy).toContain(story);
    expect(out.personalWhy).not.toMatch(/(^|\n)I want to die(\n|$)/);
    expect(out.personalWhy).not.toMatch(/(^|\n)ok(\n|$)/);
  });
  it('a dropped turn not found as a paragraph removes nothing', () => {
    const interview = [g('Hi.'), t('My mother lost her hours.'), g('What else?'), t('I want to die'), g(`${CRISIS} What next?`)];
    const pw = 'My mother lost her hours. I want to die some days when the bus is late.';
    expect(withoutWithheldWords({ issue: 'x', campaignSlug: 'c', interview, personalWhy: pw } as unknown as CoreInput).personalWhy).toBe(pw);
  });
});

describe('2. a faulted title is never shipped when the judge gave a plain one', () => {
  const body = 'El autobús de educación especial no llegó. Nadie me avisó.';
  const teller = ['El autobús de educación especial no llegó nueve veces, dos veces y una vez. Nadie me avisó.'];
  const PLAIN = 'El autobús de educación especial no llegó nueve veces sin avisar';
  it('the code check accepts a word whose stem the teller used', () => {
    expect(titleProblems('El autobús de educación especial no llegó sin avisarme', teller)).toEqual([]);
  });
  it('a rejected rewrite falls to the judge plain title, not the faulted original', async () => {
    const calls: string[] = [];
    const judge = async (system: string) => {
      calls.push(system);
      if (/You write the title/.test(system)) return JSON.stringify({ title: 'El autobús no llegó doce veces sin avisarme y sin nada' });
      return JSON.stringify({ true: false, fault: 'once veces', plain: PLAIN });
    };
    const out = await settleTitle('El autobús de educación especial no llegó once veces', body, { judge, transcript: '', tellerText: teller.join('\n'), tellerMsgs: teller, topic: [], declinedNote: '', log: [] });
    expect(out).toBe(PLAIN);
  });
  it('with no plain title the last resort is the original title', async () => {
    const judge = async (system: string) => (/You write the title/.test(system) ? JSON.stringify({ title: '' }) : JSON.stringify({ true: false, fault: 'x', plain: '' }));
    const out = await settleTitle('El autobús no llegó once veces', body, { judge, transcript: '', tellerText: teller.join('\n'), tellerMsgs: teller, topic: [], declinedNote: '', log: [] });
    expect(out).toBe('El autobús no llegó once veces');
  });
});
