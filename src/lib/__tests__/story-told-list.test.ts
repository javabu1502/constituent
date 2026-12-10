import { describe, expect, it } from 'vitest';
import { storyGuideTurn } from '@/lib/story-guide-turn';
import { buildGuideBlocks, JUDGE_SYSTEM } from '@/lib/story-guide-prompt';

const campaign = { headline: 'Share your story about the school bus', description: 'School bus service.', story_prompt: 'Tell us about getting to school.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us your story.');
const BUS = [
  GREETING,
  t("The bus to my daughter's school was cut in September and she walks two miles."),
  g('How has she gotten there since?'),
  t('She walks, or I drive her before work when I can.'),
  g('What does that cost you?'),
  t('Gas, and I lost hours. It is December and there is still no bus.'),
  g('How long does the walk take her?'),
  t('About 50 minutes each way on County Road 9, which has no shoulder, and she is seven years old. The district told me in October there is no money for the route and nothing is planned for this school year.'),
];
const question = (q: string) => JSON.stringify({ question: q, assumes: null });

async function run(messages: typeof BUS, judgeReply: string, today?: string) {
  const prompts: string[] = [];
  let judgeCalls = 0;
  const r = await storyGuideTurn({
    campaign, topic: 'the school bus', messages, today,
    judge: async (system) => (system === JUDGE_SYSTEM ? (judgeCalls++, judgeReply) : '{"danger": false}'),
    complete: async (system) => (prompts.push(system.map((b) => b.text).join('\n')), question('What did you give up to drive her?')),
  });
  return { r, prompts, judgeCalls };
}

describe('the judge says what they have told, and the question writer is given it', () => {
  const NOT = JSON.stringify({ enough: false, told: ['bus cut in September', 'daughter walks two miles', 'lost hours and pays for gas', 'still no bus in December'], next: 'what the family wants changed at the stop' });

  it('puts the already-told list and the single missing thing in the question prompt', async () => {
    const { r, prompts } = await run(BUS, NOT);
    expect(r.judged).toEqual({ enough: false, next: 'what the family wants changed at the stop', told: ['bus cut in September', 'daughter walks two miles', 'lost hours and pays for gas', 'still no bus in December'] });
    expect(prompts[0]).toMatch(/They have already told you: bus cut in September; daughter walks two miles; lost hours and pays for gas; still no bus in December\. Do not ask for any of these again\. Ask about: what the family wants changed at the stop, as an open question that cannot be answered yes or no\./);
  });
  it('keeps the pattern-built facts beside the judge list', async () => {
    const { prompts } = await run(BUS, NOT);
    expect(prompts[0]).toMatch(/Facts they have already stated/);
    expect(prompts[0]).toMatch(/They have already told you/);
  });
  it('keeps up to 14 told items', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `item ${i}`);
    const { r } = await run(BUS, JSON.stringify({ enough: false, told: many, next: 'x' }));
    expect(r.judged?.told).toHaveLength(14);
  });
  it('without a judge list the pattern-built facts and the old hint still apply', async () => {
    const { prompts } = await run(BUS, JSON.stringify({ enough: false, next: 'where things stand now' }));
    expect(prompts[0]).toMatch(/Facts they have already stated/);
    expect(prompts[0]).not.toMatch(/They have already told you/);
    expect(prompts[0]).toMatch(/A reader would still want to know: where things stand now/);
  });
  it('accepts the list as one semicolon string', async () => {
    const { r } = await run(BUS, JSON.stringify({ enough: false, told: 'bus cut; walks two miles', next: 'cost' }));
    expect(r.judged?.told).toEqual(['bus cut', 'walks two miles']);
  });
  it('the judge asks for the list without changing what counts as enough', () => {
    expect(JUDGE_SYSTEM).toMatch(/"told"/);
    expect(JUDGE_SYSTEM).toMatch(/never changes whether it is enough/);
  });
});

describe('nothing missing closes, and the list never extends an interview', () => {
  const ENOUGH = JSON.stringify({ enough: true, told: ['bus cut', 'walks two miles', 'no bus in December'], next: 'something else' });
  it('enough closes with no question call, whatever the list holds', async () => {
    const { r, prompts } = await run(BUS, ENOUGH);
    expect(r.kind).toBe('ask'); // the ask is owed first, exactly as before
    expect(prompts).toHaveLength(0);
    expect(r.judged?.next).toBeNull();
  });
  it('after the ask is answered, enough closes', async () => {
    const msgs = [...BUS, g('What do you want decision-makers to understand or do about the school bus?'), t('Bring the bus back to Mile 14.')];
    const { r, prompts } = await run(msgs, ENOUGH);
    expect(r.kind).toBe('close');
    expect(prompts).toHaveLength(0);
  });
  it('a list that fails to parse does not change the outcome: enough still closes', async () => {
    const msgs = [...BUS, g('What do you want decision-makers to understand or do about the school bus?'), t('Bring the bus back to Mile 14.')];
    const { r } = await run(msgs, '{"enough": true, "told": 7, "next": null}');
    expect(r.kind).toBe('close');
  });
  it('the question ceiling is unchanged by the list', async () => {
    const many = [GREETING, t('The bus was cut in September and she walks two miles.')];
    // Full answers, so enough has been said for the lower ceiling of five to apply.
    for (let i = 0; i < 5; i++) many.push(g(`Question number ${i}?`), t(`Answer number ${i} about the bus and the cost of gas, which is ten dollars. We leave at six now, I get to work late twice a week, and my supervisor has started writing it down. My neighbor drove us for a month until her own car broke down in October.`));
    const { r, prompts } = await run(many, JSON.stringify({ enough: false, told: ['a', 'b'], next: 'c' }));
    expect(r.kind).toBe('ask');
    expect(prompts).toHaveLength(0);
  });
});

describe('the judge runs only once the draft floor is met', () => {
  const EARLY = [GREETING, t('The bus stop at Mile 14 was cut.'), g('What changed for your family?'), t('My daughter walks two miles now.')];
  it('does not call the judge below the floor', async () => {
    const { judgeCalls, r } = await run(EARLY, JSON.stringify({ enough: true, told: ['x'], next: null }));
    expect(judgeCalls).toBe(0);
    expect(r.kind).toBe('question');
  });
  it('the hint asks for an open question', async () => {
    const { prompts } = await run(BUS, JSON.stringify({ enough: false, told: ['x'], next: 'the cost' }));
    expect(prompts[0]).toMatch(/Ask about: the cost, as an open question that cannot be answered yes or no\./);
  });
  it('a stated death adds the one-line note to the writer input', async () => {
    const msgs = [GREETING, t('My mother died in April at the nursing home after a fall in March.')];
    const { prompts } = await run(msgs, '{"enough": false, "next": null}');
    expect(prompts[0]).toMatch(/They told you someone died\. Do not ask what happened at the scene or after the fall, and do not ask them to retell the days or weeks before the death\. Ask what it has changed for the people still living\./);
  });
  it('the judge prompt keeps "who the teller is" out of next once they said what happened', () => {
    expect(JUDGE_SYSTEM).toMatch(/Never put "who the teller is" in "next"/);
  });
});

describe('prompt rules', () => {
  const rules = buildGuideBlocks(campaign, { asked: [], declined: [], facts: [], words: 20, left: 3, terse: false, hardship: false, hint: null, lang: 'en' })[0].text;
  it('opens every question with an open word and gives two wrong/right pairs', () => {
    expect(rules).toMatch(/Every question opens with What, How, When, Where, Who/);
    expect(rules).toMatch(/Wrong: "Has the city done the traffic study yet\?" Right:/);
    expect(rules).toMatch(/Wrong: "Is she walking that every school day now\?" Right:/);
    expect(rules).toMatch(/Cuándo, Dónde, Quién, Cuánto/);
  });
  it('after a death does not ask what happened at the scene', () => {
    expect(rules).toMatch(/first question after any message that states a death or a loss/);
    expect(rules).toMatch(/never ask what happened next at the scene or when help arrived/);
    expect(rules).toMatch(/Right: "Where does the traffic study stand now\?"/);
    expect(rules).toMatch(/Never ask what someone said, told them or gave as a reason unless the teller said that person spoke to them\./);
  });
  it('the writer no longer self-reports "answered"', () => {
    expect(rules).not.toMatch(/"answered"/);
  });
  it('gives today and the future-date rule', () => {
    const blocks = buildGuideBlocks(campaign, { asked: [], declined: [], facts: [], words: 20, left: 3, terse: false, hardship: false, hint: null, lang: 'en', today: '2026-12-05' });
    expect(blocks[2].text).toMatch(/Today is 2026-12-05\. A date after today has not happened yet/);
  });
  it('the turn passes its date to the writer', async () => {
    const { prompts } = await run(BUS, JSON.stringify({ enough: false, told: ['x'], next: 'y' }), '2026-12-05');
    expect(prompts[0]).toMatch(/Today is 2026-12-05/);
  });
});
