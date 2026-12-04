/**
 * The story guide as an interview (PR #59, after the side-by-side evaluation of
 * 2026-12-03): S1 always a question while answering, S2 "One more question." only
 * before a certain hand-off, S3 a stated date closes the when slot, S4 interview
 * before asking, S5 "where things stand" late, S6 a noun from any of the last
 * three answers, S7 no template wording for a moment, S8 the acknowledgement and
 * the "just write it" line.
 */
import { describe, expect, it } from 'vitest';
import { deriveState, planTurn, specificsIn, validateQuestion, type Msg, type QuestionPlan } from '@/lib/guide-engine';
import { ackAllowed, validAck } from '@/lib/guide-engine';
import { STORY_WRITE_IT_HEARD, storyAckClause, storyGuideCtx, storyGuideDef } from '@/lib/story-guide-state';
import { anchorsIn, storyAnchors } from '@/lib/story-anchors';
import { storyGuideTurn, type Complete } from '@/lib/story-guide-turn';
import { storyTurnDirective } from '@/lib/story-interview-prompt';

const A = (content: string): Msg => ({ role: 'assistant', content });
const U = (content: string): Msg => ({ role: 'user', content });
const ctx = storyGuideCtx({ lang: 'en', subject: 'child care' });
const campaign = { headline: 'Share your child care story', description: 'Stories about child care.', story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.', usage_statement: null, language: 'en' as const };
/** Transcript from alternating (teller, guide) lines: teller first. The greeting is "Hi.". */
const convo = (...lines: string[]): Msg[] => [A('Hi.'), ...lines.map((l, i) => (i % 2 === 0 ? U(l) : A(l)))];
const run = (messages: Msg[] , model: string[] = [], judge?: object) => {
  let i = 0;
  const complete: Complete = async () => model[Math.min(i++, model.length - 1)] ?? 'What else?';
  return storyGuideTurn({ campaign, topic: 'child care', messages: messages as { role: 'user' | 'assistant'; content: string }[], complete, judge: judge ? async () => JSON.stringify(judge) : undefined });
};
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const plan = (m: Msg[]) => planTurn(storyGuideDef, ctx, m);
const ENOUGH = { enough: true, missing: null, about: null, why: 'x' };

const TERSE = [
  'Our day care closed last spring.', 'How long ago was that?',
  'March of this year.', 'What is happening with your child care now?',
  "my daughter's in home care now.", 'What do you want decision-makers to understand or do about child care?',
  'fund more slots, cap costs please.', 'What have you seen or been told about capping costs?',
  'nothing yet, just what i need.',
];

describe('S1: while they are answering, the guide always has a question; need-more only at the ceiling', () => {
  it('a terse teller after four questions and 28 words is asked another, not told to write more', () => {
    const p = plan(convo(...TERSE));
    expect(p.kind).toBe('question');
  });
  it('the ceiling for short answers stays 8 whether or not the last answer added a specific', () => {
    const ceil = (...a: string[]) => storyGuideDef.ceiling(ctx, deriveState(storyGuideDef, ctx, [A('Hi.'), ...a.flatMap((x, i) => [U(x), A(`q${i}?`)])].slice(0, -1)));
    expect(ceil('Our day care closed.', 'We lost the spot at the school.', 'It was a hard time for us.')).toBe(8);
    expect(ceil('two kids', 'about 10k a year', 'since March 2024')).toBe(8);
  });
  it('3 only when answers average under 5 words and added nothing two turns running', () => {
    const ceil = (...a: string[]) => storyGuideDef.ceiling(ctx, deriveState(storyGuideDef, ctx, [A('Hi.'), ...a.flatMap((x, i) => [U(x), A(`q${i}?`)])].slice(0, -1)));
    expect(ceil('costly', 'a lot', 'too much')).toBe(3);
    expect(ceil('costly', 'a lot', 'two kids')).toBe(8);
  });
  it('the need-more line is sent at the ceiling and not before', () => {
    const qa = (n: number, askLast = false): Msg[] => {
      const things = ['the waitlist', 'my sister', 'the manager', 'the landlord', 'the pharmacy', 'the bus', 'the school', 'the clinic'];
      const lines: string[] = [];
      for (let i = 0; i < n; i++) lines.push(`I called ${things[i]}.`, askLast && i === n - 1 ? 'What do you want decision-makers to understand or do about child care?' : i === 0 ? 'What happened with your day care?' : `What did you do about ${things[i - 1]}?`);
      return convo(...lines, askLast ? 'Fund more slots.' : 'I called them too.');
    };
    expect(plan(qa(7)).kind).toBe('question');
    // Eight questions asked, the ask among them, still under the words the draft needs: only now the need-more line.
    expect(plan(qa(8, true))).toMatchObject({ kind: 'say', line: 'need_more' });
  });
  it('a follow-up is about a different thing each time: nothing already asked is a target', () => {
    const msgs = convo('The day care closed on us last spring and my sister helped for six weeks.', 'What did you do about your sister?', 'She lives far away and the manager cut my hours.');
    const a = storyAnchors(deriveState(storyGuideDef, ctx, msgs), 'child care', 'en');
    expect(a.fresh).toContain('the manager');
    expect(a.fresh.join(' ')).not.toMatch(/sister/);
  });
});

describe('S2: "One more question." only before a certain hand-off', () => {
  const body = (extra: string[] = []) => convo(`I run a child care center in Sparks and we had to close our infant room in September. ${words(14)}`, 'What did you do about your infant room?', `I posted two openings for four months and nobody applied. ${words(10)}`, 'What happened with the two openings?', `It was very hard on us. ${words(12)}`, ...extra);
  it('never on the first asking of the ask while a second asking is still possible', async () => {
    const t = await run(body(), ['What do you want decision-makers to understand or do about child care?'], ENOUGH);
    expect(t.plan).toMatchObject({ piece: 'ask', target: '' });
    expect(t.reply).not.toMatch(/^One more question/);
  });
  it('on the ask\'s second wording, when they are at the hand-off floor', async () => {
    const m = body(['What do you want decision-makers to understand or do about child care?', 'The room is just empty']);
    const t = await run(m, ['What would you tell a legislator about child care?'], ENOUGH);
    expect(t.plan).toMatchObject({ piece: 'ask', target: 'again' });
    expect(t.reply).toMatch(/^One more question\. What would you tell/);
  });
  it('never below the hand-off word floor', async () => {
    const m = convo('The day care closed.', 'What did you do about the day care?', 'I called the school.', 'What happened with the school?', 'They had no spots.', 'What do you want decision-makers to understand or do about child care?', 'The room is just empty');
    const p = plan(m);
    expect(p).toMatchObject({ kind: 'question' });
    expect((p as QuestionPlan).last).toBeFalsy();
  });
  it('once it was sent, the only next move is the hand-off, whatever the judge says', async () => {
    const m = [...body(['What do you want decision-makers to understand or do about child care?', 'The room is just empty']), A('One more question. What would you tell a legislator about child care?'), U('I do not know')];
    const t = await run(m, ['What happened with the families?'], { enough: false, missing: 'detail', about: 'the families', why: 'x' });
    expect(t.kind).toBe('handoff');
    expect(t.judgeCalls).toBe(0);
  });
  it('at the ceiling with the words there, the last question carries it', async () => {
    const things = ['the waitlist', 'the sister', 'the manager', 'the landlord', 'the pharmacy', 'the bus', 'the school'];
    const lines: string[] = [];
    for (let i = 0; i < 7; i++) lines.push(`I called ${things[i]} and ${words(6)}.`, i === 0 ? 'What happened with your day care?' : `What did you do about ${things[i - 1]}?`);
    const p = plan(convo(...lines, `I called them too and ${words(8)}.`));
    expect(p).toMatchObject({ kind: 'question' });
  });
});

describe('S3: a stated date, season, month or year closes the when slot', () => {
  it('specificsIn reads a season, a month and a year as dates', () => {
    for (const t of ['Our day care closed last spring.', 'It closed in the fall.', 'March of this year.', 'In 2024 we lost it.', 'Cerró la primavera pasada.']) expect(specificsIn(t).dates.length, t).toBeGreaterThan(0);
  });
  it('"How long ago was that?" after "Our day care closed last spring." is a stated-fact question', () => {
    const m = convo('Our day care closed last spring.');
    const s = deriveState(storyGuideDef, ctx, m);
    const f = validateQuestion('How long ago was that?', { def: storyGuideDef, ctx, plan: { kind: 'question', piece: 'detail', target: 'next', fixed: false }, state: s });
    expect(f?.code).toBe('stated_fact');
    const s2 = deriveState(storyGuideDef, ctx, convo('Our day care closed.'));
    expect(validateQuestion('How long ago was that?', { def: storyGuideDef, ctx, plan: { kind: 'question', piece: 'detail', target: 'next', fixed: false }, state: s2 })?.code).not.toBe('stated_fact');
  });
});

describe('S4: interview before asking', () => {
  const first = `I run a child care center in Sparks and we had to close our infant room in September. ${words(10)}`;
  it('the ask is not asked while two questions about what happened are unanswered', () => {
    const p = plan(convo(first));
    expect(p).toMatchObject({ kind: 'question' });
    expect((p as QuestionPlan).piece).not.toBe('ask');
    const p2 = plan(convo(first, 'What did you do about your infant room?', `We posted two openings for four months. ${words(12)}`));
    expect((p2 as QuestionPlan).piece).not.toBe('ask');
  });
  it('a judge that says enough does not skip the interview', async () => {
    const t = await run(convo(first), ['What did you do about your infant room?'], ENOUGH);
    expect(t.kind).toBe('question');
    expect(t.plan).toMatchObject({ piece: 'detail' });
  });
  it('when their last answer introduced a new thing, the next question follows it before moving on', () => {
    const p = plan(convo(first, 'What did you do about your infant room?', `Eight babies lost their spot and I called each family. ${words(20)}`));
    expect(p).toMatchObject({ kind: 'question', piece: 'detail' });
    expect((p as QuestionPlan).about).toMatch(/babies/);
  });
  it('"where things stand" is asked late, once, after the follow-ups and before the ask', () => {
    const m = convo(first, 'What did you do about your infant room?', `We posted two openings and nobody applied for four months. ${words(12)}`, 'What happened with the two openings?', `It was the pay, sixteen dollars an hour. ${words(12)}`);
    const p = plan(m);
    expect((p as QuestionPlan).piece).toBe('now');
    const m2 = [...m, A('What is happening with your infant room now?'), U(`The room is still empty. ${words(5)}`)];
    expect((plan(m2) as QuestionPlan).piece).toBe('ask');
  });
  it('a teller who declined, said to just write it, or covered everything in one message is not interviewed first', async () => {
    const t = await run(convo('I would rather not get into that.'), ['What do you want decision-makers to understand or do about child care?']);
    expect(t.state.counters.declines).toBe(1);
    const all = "In March my daughter's day care closed with one week of notice. I called about eleven places and every one had a waitlist of months, so I missed four days of work and my manager cut my hours. My sister watched her for six weeks. Now my daughter is in a home day care that costs $1,350 a month, and we cut groceries. I want legislators to fund more child care slots.";
    const h = await run(convo(all), [], ENOUGH);
    expect(h.kind).toBe('handoff');
    expect(h.modelCalls).toBe(0);
  });
  it('the definition and the rubric say what a strong story has and that stopping early is a fault', () => {
    const r = storyGuideDef.judge!.rubric;
    for (const w of ['people affected', 'what happened next', 'time or money', 'now', 'Stopping early is a fault']) expect(r, w).toContain(w);
    expect(storyGuideDef.minBeforeAsk).toBe(2);
  });
});

describe('S5: the stock "now" line', () => {
  const m = convo('The day care closed on us.', 'What did you do about the day care?', 'We lost our spot.');
  const s = deriveState(storyGuideDef, ctx, m);
  const nowPlan: QuestionPlan = { kind: 'question', piece: 'now', target: '', fixed: false };
  it('is rejected with the bare topic and accepted with a noun of theirs', () => {
    expect(validateQuestion('What is happening with child care now?', { def: storyGuideDef, ctx, plan: nowPlan, state: s })?.code).toBe('banned_shape');
    expect(validateQuestion('What is happening with the spot now?', { def: storyGuideDef, ctx, plan: nowPlan, state: s })).toBeNull();
  });
  it('the generator never emits it with a bare topic', async () => {
    const { generateQuestion } = await import('@/lib/guide-engine');
    const bare = deriveState(storyGuideDef, storyGuideCtx({ lang: 'en', subject: 'child care' }), convo('It was bad.'));
    expect(generateQuestion(storyGuideDef, storyGuideCtx({ lang: 'en', subject: 'child care' }), nowPlan, bare)).toBeNull();
  });
  it('the prompt does not carry the sentence as a shape', () => {
    const d = storyTurnDirective({ plan: nowPlan, state: s, subject: 'child care' });
    expect(d).not.toMatch(/What is happening with <their topic> now/);
    expect(d).toMatch(/Do not use the stock/);
  });
});

describe('S6: a noun from any of their last three answers builds on them', () => {
  it('"What is happening with your job right now?" after the job came up two answers ago', () => {
    const m = convo('I might quit my job.', 'What did you do about your job?', 'We pay about 10k a year.', 'What happened with the 10k?', 'It is just costing us a lot.');
    const s = deriveState(storyGuideDef, ctx, m);
    expect(validateQuestion('What is happening with your job right now?', { def: storyGuideDef, ctx, plan: { kind: 'question', piece: 'now', target: '', fixed: false }, state: s })).toBeNull();
  });
});

describe('S7: no template wording for a moment', () => {
  it('no template says "a time when"', () => {
    for (const p of storyGuideDef.pieces) for (const t of p.templates) expect(t.text.en).not.toMatch(/a time when|time when/i);
  });
  it('the wording is rejected', () => {
    const s = deriveState(storyGuideDef, ctx, convo('It was hard.'));
    expect(validateQuestion('What is a time when the cost of day care came up for you?', { def: storyGuideDef, ctx, plan: { kind: 'question', piece: 'moment', target: '', fixed: false }, state: s })?.code).toBe('banned_shape');
  });
});

describe('S8: the acknowledgement and the "just write it" line', () => {
  const AIDE = 'I have been a home health aide in Reno for nine years. Since my husband passed last spring it is just my paycheck, and I make $15.25 an hour.';
  it('after a personal disclosure the first question opens with their own fact, once', async () => {
    const t = await run(convo(AIDE), ['What is happening with your paycheck now?']);
    expect(t.reply).toBe('Nine years. What is happening with your paycheck now?');
    const t2 = await run(convo(AIDE, t.reply, 'I see four clients and I drive between them.'), ['What do you want decision-makers to understand or do about child care?']);
    expect(t2.reply).not.toMatch(/^[^?]*\. /);
  });
  it('the clause is validated: only their words, no praise or sympathy', () => {
    expect(validAck('Nine years.', AIDE)).toBe(true);
    expect(validAck('I am so sorry.', AIDE)).toBe(false);
    expect(storyAckClause(deriveState(storyGuideDef, ctx, convo('We pay about 10k a year.')))).toBeNull();
    expect(ackAllowed(storyGuideDef, deriveState(storyGuideDef, ctx, convo(AIDE)), convo(AIDE))).toBe(true);
  });
  it('"just write it" is heard before the one ask question, in a fixed validated prefix', async () => {
    const t = await run(convo("My daughter's day care closed last March with a week of notice and I had to scramble.", 'What did you do about the day care?', "Honestly can you just write it for me? I don't have time for all these questions."));
    expect(t.reply).toMatch(/^I can do that\. One thing first: What do you want decision-makers/);
    for (const l of ['en', 'es'] as const) {
      const p = STORY_WRITE_IT_HEARD[l];
      expect(p.split(/\s+/).length).toBeLessThanOrEqual(8);
      expect(p).not.toMatch(/[—–!]|sorry|great|thank|understand|lo siento|gracias|entiendo/i);
    }
  });
});

describe('anchors', () => {
  it('names things, people and counted groups in their own words', () => {
    expect(anchorsIn('We had to close our infant room. I called each of the eight families. My sister helped.', 'en')).toEqual(expect.arrayContaining(['your infant room', 'your sister']));
    expect(anchorsIn('Llamé a unos once lugares y mi hermana la cuidó.', 'es')).toEqual(expect.arrayContaining(['los once lugares', 'su hermana']));
  });
  it('never a name, a number or an income word', () => {
    const a = anchorsIn('I make $15.25 an hour in Reno and my salary is low.', 'en').join(' ');
    expect(a).not.toMatch(/reno|salary|15/i);
  });
});
