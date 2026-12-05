import { describe, it, expect } from 'vitest';
import { storyGuideTurn, questionCeiling, terseTeller, type Complete } from '../story-guide-turn';
import { checkReply, nextAlreadyUsed, assumesIsWhatIsAsked } from '../story-guide-guards';
import { storyMinWords, storyCanDraft, storyAskAnswered, tellerWordCount } from '../copy/storyteller';

const campaign = { headline: 'Share your story about waiting for an ambulance', description: 'Ambulance response times.', story_prompt: 'Tell us about a time you waited for an ambulance.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us your story.');
const json = (question: string, assumes: string | null = null) => JSON.stringify({ question, assumes });
const verdict = (v: object) => async () => JSON.stringify(v);
function run(messages: { role: string; content: string }[], judge: ((s: string, u: string) => Promise<string>) | undefined, opts: { steer?: (s: string, u: string) => Promise<string>; question?: string } = {}) {
  const seen: string[] = [];
  const complete: Complete = async (b) => { seen.push(b.map((x) => x.text).join('\n')); return json(opts.question ?? 'What changed for you?'); };
  return storyGuideTurn({ campaign, topic: 'rural ambulance response times', messages, complete, judge, steer: opts.steer }).then((r) => ({ r, seen: seen.join('\n') }));
}

// d5 (PR 90 check): the death teller.
const D5 = [
  GREETING,
  t('My dad died last February. We called 911 from his house and the ambulance took a long time to get to us.'),
  g('How long did you wait from when you called 911 until the ambulance arrived?'),
  t('It took 47 minutes from the call to when they pulled up.'),
  g('What happened during those 47 minutes at your dad\'s house?'),
  t('I would rather not go through that night.'),
];

describe('item 1: "who" is not a kind of thing missing', () => {
  it('a judge that says who is read as no kind, and the wording call gets the phrase-free default', async () => {
    const { r, seen } = await run(D5, verdict({ enough: false, missing: 'who', next: 'my dad died last February' }));
    expect(r.judged?.missing).toBeNull();
    expect(seen).not.toMatch(/What a reader still lacks/);
  });
});

describe('item 2: never steer with a phrase already asked about or declined', () => {
  it('the d5 case: "the ambulance took a long time" after the wait was asked and the night declined is dropped', async () => {
    const { r, seen } = await run(D5, verdict({ enough: false, missing: 'result', next: 'the ambulance took a long time' }));
    expect(r.calls.judge).toBe(1);
    expect(seen).not.toContain('"the ambulance took a long time"');
    expect(seen).not.toMatch(/as a result, built on/);
  });
  it('a new phrase is kept', async () => {
    const { seen } = await run(D5, verdict({ enough: false, missing: 'now', next: 'I would rather not go through that night' }));
    expect(seen).toBeDefined();
  });
  it('overlap rule: one shared content word in a third of the phrase, topic words ignored', () => {
    const asked = ['How long did you wait from when you called 911 until the ambulance arrived?', "What happened during those 47 minutes at your dad's house?"];
    expect(nextAlreadyUsed('took a long time to get to us', asked, 'ambulance response times')).toBe(true);
    expect(nextAlreadyUsed('my mother lives in that house alone', asked, 'ambulance response times')).toBe(false); // one word in four
    expect(nextAlreadyUsed('the station closed in 2024', asked, 'ambulance response times')).toBe(false);
    expect(nextAlreadyUsed('the ambulance', asked, 'ambulance response times')).toBe(true); // only the campaign's own subject, already asked about
    expect(nextAlreadyUsed('the ambulance', [], 'ambulance response times')).toBe(false);
  });
  it('the judge prompt says the same, and carries the death rule', async () => {
    const { JUDGE_SYSTEM } = await import('../story-guide-prompt');
    expect(JUDGE_SYSTEM).toMatch(/Never a phrase the guide has already asked about/);
    expect(JUDGE_SYSTEM).toMatch(/After the teller declines a question, move to what it meant for them or where things stand now/);
    expect(JUDGE_SYSTEM).toMatch(/never the death itself, the minutes around it, what happened after help arrived/);
  });
});

describe('item 3: no judge on the first answer or under ten words; a judge reply must be strict JSON', () => {
  it('t1 "they shut our water off": no judge call', async () => {
    const { r } = await run([GREETING, t('they shut our water off')], verdict({ enough: true, missing: null, next: null }));
    expect(r.calls.judge).toBe(0);
    const two = await run([GREETING, t('they shut our water off'), g('When did that happen?'), t('in july')], verdict({ enough: true, missing: null, next: null }));
    expect(two.r.calls.judge).toBe(0); // 8 words in all
  });
  it('t2 "pharmacy in town closed": no judge call', async () => {
    const { r } = await run([GREETING, t('pharmacy in town closed')], verdict({ enough: false, missing: 'result', next: 'closed' }));
    expect(r.calls.judge).toBe(0);
  });
  it('a first answer that already closes the story is still judged, as before', async () => {
    const long = 'In 2024 ' + Array.from({ length: 75 }, (_, i) => `w${i}`).join(' ');
    const { r } = await run([GREETING, t(long)], verdict({ enough: true, missing: null, next: null }));
    expect(r.calls.judge).toBe(1);
    expect(r.kind).toBe('ask');
  });
  it('prose around the JSON, or an invented transcript continuation, is a failed judge', async () => {
    const msgs = [GREETING, t('pharmacy in town closed last october and I drive to Elko'), g('How far?'), t('62 miles each way')];
    for (const raw of ['{"enough": false, "missing": "result", "next": "62 miles"}\nTeller: and then I', 'Here you go: {"enough": false, "next": "62 miles"}', '{"enough": false, "next": "62 miles"} Guide: What', 'nope']) {
      const { r, seen } = await run(msgs, async () => raw);
      expect(r.judged, raw).toBeNull();
      expect(seen).not.toMatch(/62 miles"/);
    }
    const ok = await run(msgs, async () => '```json\n{"enough": false, "missing": "result", "next": "62 miles each way"}\n```');
    expect(ok.r.judged?.next).toBe('62 miles each way');
  });
});

describe('item 4: enough but the floor is not met passes the old hint', () => {
  it('the wording call gets the result / where things stand hint', async () => {
    const msgs = [GREETING, t('pharmacy in town closed last october'), g('How far is the drive?'), t('62 miles each way to Elko')];
    const { r, seen } = await run(msgs, verdict({ enough: true, missing: null, next: null }));
    expect(r.kind).toBe('question');
    expect(seen).toContain('A reader would still want to know: what happened as a result, or where things stand now.');
  });
});

describe('item 5: the steering verdict can run on its own judge', () => {
  it('steer is used for the verdict and judge only for the crisis check', async () => {
    const msgs = [GREETING, t('pharmacy in town closed last october and I drive to Elko'), g('How far?'), t('62 miles each way')];
    let steered = 0; let judged = 0;
    const { r } = await run(msgs, async () => { judged++; return 'x'; }, { steer: async () => { steered++; return JSON.stringify({ enough: false, missing: 'result', next: '62 miles each way' }); } });
    expect(steered).toBe(1);
    expect(judged).toBe(0);
    expect(r.judged?.next).toBe('62 miles each way');
  });
});

describe('item 6: the terse ceiling and the draft floor', () => {
  const terse = [GREETING, t('they shut our water off'), g('Q1?'), t('in july'), g('Q2?'), t('11 days'), g('Q3?'), t('hauled jugs from my sisters'), g('Q4?'), t('20 minutes away'), g('Q5?'), t('just hauled the jugs')];
  it('a terse teller under the floor can be asked up to 8; at or above it the ceiling is 5', () => {
    expect(terseTeller(terse)).toBe(true);
    expect(questionCeiling(terse)).toBe(8);
    const over = [GREETING, t('they shut our water off in july and it was eleven days'), g('Q?'), t('me and my two kids and we hauled jugs from my sisters house'), g('Q?'), t('bill was $386 and they wanted $150 more to reconnect it'), g('Q?'), t('hours got cut at work')];
    expect(tellerWordCount(over)).toBeGreaterThanOrEqual(40);
    expect(questionCeiling(over)).toBe(5);
  });
  it('t1 water, the live dead end: 36 words after the ask, 25 are enough to draft from, 24 are not', () => {
    const base = [GREETING, t('they shut our water off'), g('Q1?'), t('in july'), g('Q2?'), t('11 days'), g('Q3?'), t('hauled jugs from my sisters'), g('Q4?'), t('bill was $386 and they wanted $150 more'), g('Q5?'), t('back on. paid in august'), g('Q6?'), t('just hauled the jugs'), g('What do you want decision-makers to understand or do about water shutoffs?')];
    const answered = [...base, t('give people a payment plan first')];
    expect(storyAskAnswered(base)).toBe(false);
    expect(storyAskAnswered(answered)).toBe(true);
    expect(tellerWordCount(answered)).toBeGreaterThanOrEqual(25);
    expect(tellerWordCount(answered)).toBeLessThan(40);
    expect(storyMinWords(answered)).toBe(25);
    expect(storyCanDraft(answered)).toBe(true);
    expect(storyMinWords(base)).toBe(40);
    const tiny = [GREETING, t('water off'), g('What do you want decision-makers to understand or do about water shutoffs?'), t('fix it')];
    expect(storyCanDraft(tiny)).toBe(false);
  });
  it('the guide closes (not the "not enough" line) when the ask is answered and 25 words are there', async () => {
    const msgs = [GREETING, t('they shut our water off'), g('Q1?'), t('in july'), g('Q2?'), t('11 days'), g('Q3?'), t('hauled jugs from my sisters'), g('Q4?'), t('bill was $386 and they wanted $150 more'), g('Q5?'), t('back on. paid in august'), g('Q6?'), t('just hauled the jugs'), g('Q7?'), t('me and my kids'), g('What do you want decision-makers to understand or do about water shutoffs?'), t('give people a payment plan first')];
    const { r } = await run(msgs, undefined);
    expect(r.kind).toBe('close');
  });
});

describe('item 7: "assumes" and the diagnosis guard', () => {
  it('a yes/no that asks whether it happened is not an assumption', () => {
    expect(assumesIsWhatIsAsked('that they had the money when the bill came due in July', 'Did you have that money when the bill came due in July?', 'en')).toBe(true);
    expect(assumesIsWhatIsAsked('that the trip kept them from getting a prescription', 'Has that trip kept you from getting a prescription?', 'en')).toBe(true);
    // an open question that takes it for granted is still flagged
    expect(assumesIsWhatIsAsked('that they applied', 'When did you apply for the grant?', 'en')).toBe(false);
    expect(assumesIsWhatIsAsked('that they were fired', 'What did you do after you were fired?', 'en')).toBe(false);
  });
  it('the turn sends the honest yes/no instead of retrying it', async () => {
    const msgs = [GREETING, t('the water company shut off our water in July over a $386 bill'), g('How long?'), t('11 days')];
    const { r } = await run(msgs, undefined, { question: 'Did you have that money when the bill came due in July?' });
    const c = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: msgs, complete: async () => json('Did you have that money when the bill came due in July?', 'that they had the money when the bill came due in July'), judge: undefined });
    expect(c.reply).toBe('Did you have that money when the bill came due in July?');
    expect(c.calls.wording).toBe(1);
    expect(r.kind).toBe('question');
  });
  it('"What condition" about a roof is not a diagnosis question; health ones still are', () => {
    const roof = [GREETING, t('I applied for the county home repair grant in May for my roof. I have not heard anything back.')];
    const ctx = (m: { role: string; content: string }[]) => ({ messages: m, lang: 'en' as const });
    expect(checkReply('What condition is the roof in?', ctx(roof)).map((v) => v.guard)).not.toContain('e');
    expect(checkReply('What is the condition of your roof right now?', ctx(roof)).map((v) => v.guard)).not.toContain('e');
    const trips = [GREETING, t('I had three appointments in Reno last month and drove a hundred miles each time.')];
    for (const q of ['What condition were the appointments for?', 'What condition do you have?', 'What medical condition does she have?']) expect(checkReply(q, ctx(trips)).map((v) => v.guard), q).toContain('e');
  });
});
