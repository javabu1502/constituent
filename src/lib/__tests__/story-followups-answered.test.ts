import { describe, expect, it } from 'vitest';
import { storyGuideTurn } from '@/lib/story-guide-turn';
import { alreadyAnswered, correctionFor } from '@/lib/story-guide-guards';

const campaign = { headline: 'Share your story about the school bus', description: 'School bus service.', story_prompt: 'Tell us about getting to school.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us your story.');
const json = (question: string, answered: string | null, assumes: string | null = null) => JSON.stringify({ question, assumes, answered });
const NOT = async () => '{"enough": false, "next": "where things stand now"}';

const BUS = [GREETING, t('The bus to my daughter\'s school was cut in September and she walks two miles.'), g('How has she gotten there since?'), t('She walks, or I drive her before work when I can.'), g('What does that cost you?'), t('Gas, and I lost hours. It is December and there is still no bus.')];
const MOTEL = [GREETING, t('We were evicted in June and moved into a motel on Fremont.'), g('How did you manage in the motel?'), t('We ate out of a microwave and my son did homework on the bed.'), g('Are you still at the motel?'), t('no. fixed in august')];

async function run(messages: ReturnType<typeof t>[], replies: string[]) {
  let i = 0;
  const prompts: string[] = [];
  const r = await storyGuideTurn({ campaign, topic: 'the school bus', messages, judge: NOT, complete: async (system) => { prompts.push(system.map((b) => b.text).join('\n')); return replies[Math.min(i++, replies.length - 1)]; } });
  return { r, prompts };
}

describe('a yes/no question they already answered gets the one style retry', () => {
  it('flags "Is the bus running for her now?" after "there is still no bus"', () => {
    const v = alreadyAnswered('there is still no bus', 'Is the bus running for her now?', BUS, 'en');
    expect(v).toMatchObject({ guard: 'd', tier: 'style' });
    expect(v?.why).toMatch(/still no bus/);
  });
  it('flags "Are you back in your apartment now?" after "no. fixed in august"', () => {
    expect(alreadyAnswered('no. fixed in august', 'Are you back in your apartment now?', MOTEL, 'en')?.tier).toBe('style');
  });
  it('ignores an open question, a note with nothing they said, and nothing', () => {
    // An open question is flagged only when the model says it was answered AND those words are in what they said.
    expect(alreadyAnswered('there is a free shuttle', 'How has she gotten to school?', BUS, 'en')).toBeNull();
    expect(alreadyAnswered('the bus is running again', 'Is the bus running for her now?', BUS, 'en')).toBeNull();
    expect(alreadyAnswered(null, 'Is the bus running for her now?', BUS, 'en')).toBeNull();
  });
  it('the retry names what they already said and moves to something else', async () => {
    const { r, prompts } = await run(BUS, [json('Is the bus running for her now?', 'there is still no bus'), json('What did you give up to drive her?', null)]);
    expect(r.reply).toBe('What did you give up to drive her?');
    expect(r.calls.wording).toBe(2);
    expect(prompts[1]).toMatch(/already answered this/);
    expect(prompts[1]).toMatch(/still no bus/);
    expect(prompts[1]).not.toMatch(/Ask it again as one open question/);
    expect(r.hits.find((h) => h.guard === 'd')?.tier).toBe('style');
  });
  it('is not a hard block: if the retry repeats it, the line is still sent', async () => {
    const same = json('Is the bus running for her now?', 'there is still no bus');
    const { r } = await run(BUS, [same, same]);
    expect(r.kind).toBe('question');
    expect(r.reply).toMatch(/bus running/);
  });
  it('the motel case is retried too', async () => {
    const { r } = await run(MOTEL, [json('Are you back in your apartment now?', 'fixed in august'), json('What was the hardest part of the months at the motel?', null)]);
    expect(r.reply).toMatch(/hardest part/);
  });
  it('correctionFor names what they said even when the first wording was otherwise clean', () => {
    const v = alreadyAnswered('there is still no bus', 'Is the bus running for her now?', BUS, 'en')!;
    expect(correctionFor([v], 'Is the bus running for her now?', true)).toMatch(/still no bus/);
  });
});
