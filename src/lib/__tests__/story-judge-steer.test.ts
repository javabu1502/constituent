import { describe, it, expect } from 'vitest';
import { storyGuideTurn, type Complete } from '../story-guide-turn';
import { JUDGE_SYSTEM, buildGuideBlocks } from '../story-guide-prompt';
import { samePendingItem } from '../story-guide-guards';

const campaign = { headline: 'Share your story about school buses', description: 'Stories about school bus routes.', story_prompt: 'Tell us about school bus routes.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us your story.');
const json = (question: string) => JSON.stringify({ question, assumes: null });
const verdict = (v: object) => async () => JSON.stringify(v);

function run(messages: { role: string; content: string }[], judge: (s: string, u: string) => Promise<string>, question = 'What happened next?') {
  const seen: string[] = [];
  const complete: Complete = async (b) => { seen.push(b.map((x) => x.text).join('\n')); return json(question); };
  return storyGuideTurn({ campaign, topic: 'school bus routes', messages, complete, judge }).then((r) => ({ r, seen: seen.join('\n') }));
}

// s07 (round 9): a terse teller, 43 words in all.
const S07 = [GREETING, t('library closed saturdays'), g('What did you use the library for?'), t('job applications. no internet at home. saturday is my only day off')];
// p03: a terse bus-stop teller.
const P03 = [GREETING, t('they cut our bus stop'), g('When did that happen?'), t('in august when school started')];

describe('the judge steers every turn', () => {
  it('is consulted below the draft floor once there are two answers and ten words, and its kind and phrase reach the wording call', async () => {
    const { r, seen } = await run(P03, verdict({ enough: false, missing: 'result', next: 'they cut our bus stop' }));
    expect(r.calls.judge).toBe(1);
    expect(r.judged).toEqual({ enough: false, missing: 'result', next: 'they cut our bus stop' });
    expect(seen).toMatch(/what happened to them or to others as a result, built on their own words "they cut our bus stop"/);
  });

  it('a terse s07 teller: the phrase is theirs and the kind is passed', async () => {
    const { seen } = await run(S07, verdict({ enough: false, missing: 'specific', next: 'no internet at home' }));
    expect(seen).toContain('"no internet at home"');
    expect(seen).toMatch(/one concrete thing they could repeat/);
  });

  it('each kind has its own instruction', async () => {
    const want: Record<string, RegExp> = { specific: /concrete thing/, result: /as a result/, now: /where things stand now/, outcome: /how the case, claim, filing or application ended/ };
    for (const k of Object.keys(want)) {
      const { seen } = await run(P03, verdict({ enough: false, missing: k, next: 'our bus stop' }));
      expect(seen, k).toMatch(want[k]);
    }
  });

  it('a death: the judge input names who died, and the wording call is still told never to ask how they are now', async () => {
    const msgs = [GREETING, t('Our clinic in Gerlach closed in April. My husband had chest pain in October. My husband died before we reached Reno.'), g('How far is the nearest clinic now?'), t('It is 90 miles to the next one.')];
    let judgeInput = '';
    const { seen } = await run(msgs, async (_s, u) => { judgeInput = u; return JSON.stringify({ enough: false, missing: 'specific', next: 'closed in April' }); });
    expect(judgeInput).toMatch(/said this person died/);
    expect(seen).toContain('"closed in April"');
    expect(seen).toMatch(/They said someone died: your husband.*never about that person/);
  });

  it('"enough" closes only when the content is sufficient: below the floor it is a steered question', async () => {
    const { r } = await run(P03, verdict({ enough: true, missing: null, next: null }));
    expect(r.kind).toBe('question');
    expect(r.calls.wording).toBe(1);
  });

  it('a failed or malformed judge falls back to the default hint, no kind', async () => {
    for (const judge of [async () => { throw new Error('timeout'); }, async () => 'not json', async () => '{"enough":false,"missing":"bogus","next":"x"}']) {
      const { r, seen } = await run(S07, judge as never);
      expect(r.kind).toBe('question');
      expect(seen).not.toMatch(/What a reader still lacks/);
    }
  });

  it('a "next" is capped and a missing kind outside the five is dropped', async () => {
    const { r } = await run(P03, verdict({ enough: false, missing: 'who', next: 'x'.repeat(300) }));
    expect(r.judged?.missing).toBeNull(); // "who" is not a kind any more
    expect(r.judged?.next?.length).toBe(100);
  });
});

describe('the pending override is narrowed to the same item', () => {
  const msgs = [
    GREETING,
    t('His coverage stopped on October 1 and I still have not heard back about the renewal. My son is 7 and has asthma, and in November we paid $212 for his inhalers because the plan would not.'),
    g('How has the family managed since then?'),
    t('I took a second job at a warehouse, 20 hours a week, and we also had a denied appeal for his speech therapy last spring.'),
    g('What has that done to your time at home?'),
    t('I am home two evenings a week now. My mother watches him the rest of the time.'),
  ];
  it('shares a content word', () => {
    expect(samePendingItem('I still have not heard back about the renewal.', 'what became of the renewal')).toBe(true);
    expect(samePendingItem('I still have not heard back about the renewal.', 'what became of the speech therapy appeal')).toBe(false);
  });
  it('an outcome "next" about the pending item is not missing, so the questions end', async () => {
    const { r } = await run(msgs, verdict({ enough: false, missing: 'outcome', next: 'what became of the renewal' }));
    expect(r.judged?.enough).toBe(true);
    expect(r.kind).toBe('ask');
  });
  it('an outcome "next" about another item still steers the next question', async () => {
    const { r, seen } = await run(msgs, verdict({ enough: false, missing: 'outcome', next: 'a denied appeal for his speech therapy' }));
    expect(r.judged?.enough).toBe(false);
    expect(r.kind).toBe('question');
    expect(seen).toContain('"a denied appeal for his speech therapy"');
  });
});

describe('the judge prompt', () => {
  it('asks for missing and next and carries the worked verdicts', () => {
    expect(JUDGE_SYSTEM).toMatch(/"missing": "specific" or "result" or "now" or "outcome" or null/);
    expect(JUDGE_SYSTEM).not.toMatch(/"who"/);
    expect(JUDGE_SYSTEM).toMatch(/copied word for word from the teller's messages/);
    expect(JUDGE_SYSTEM).toMatch(/Never something they have finished telling/);
    const worked = JUDGE_SYSTEM.split('Worked verdicts')[1].split('Reply with only')[0];
    expect((worked.match(/^- "/gm) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(worked).toMatch(/terse teller/);
    expect(worked).toMatch(/never the death, the ride or his last days/);
    expect(worked).toMatch(/outcome is stated/);
    expect(worked).toMatch(/pending item is known/);
    expect(worked).toMatch(/result is already given/);
  });
  it('a block with no kind keeps the old hint wording', () => {
    const b = buildGuideBlocks({ ...campaign }, { asked: [], declined: [], facts: [], words: 20, left: 2, terse: false, hardship: false, hint: 'where the room stands now', lang: 'en' });
    expect(b[2].text).toMatch(/A reader would still want to know: where the room stands now/);
  });
});
