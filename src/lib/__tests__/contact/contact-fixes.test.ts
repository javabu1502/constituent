/**
 * Faults found by the side-by-side evaluation of 2026-12-03 (contact, PR #56),
 * each from the quoted line: C1 a clause as a subject, C2 a statement with a
 * question mark about something already said, C3 the clumsy fixed shape, C4 the
 * hand-off payload.
 */
import { describe, expect, it } from 'vitest';
import { classifyQuestion, clauseSubject, deriveState, generateQuestion, validateQuestion, type QuestionPlan } from '@/lib/guide-engine';
import { contactCaseworkDef, contactGuideCtx, contactGuideDef, contactMode, issuePhrase } from '@/lib/contact-guide-state';
import { contactGuideTurn, type ContactComplete } from '@/lib/contact-guide-turn';
import { buildContactHandoff } from '@/lib/contact-handoff-block';
import { INTERVIEW_GREETING, buildContactPrompt } from '@/lib/interview-system-prompt';

type T = { role: 'user' | 'assistant'; content: string };
const G: T = { role: 'assistant', content: INTERVIEW_GREETING };
const convo = (...lines: string[]): T[] => [G, ...lines.map((c, i): T => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: c }))];
const turn = (messages: T[], model: string[]) => {
  let i = 0;
  const complete: ContactComplete = async () => model[Math.min(i++, model.length - 1)];
  return contactGuideTurn({ messages, complete });
};
const planOf = (piece: string, target = ''): QuestionPlan => ({ kind: 'question', piece, target, fixed: false });
const stateFor = (users: string[]) => {
  const mode = contactMode(users, () => 'x');
  const ctx = contactGuideCtx({ lang: 'en', mode });
  const messages: T[] = [G];
  users.forEach((u, i) => { if (i > 0) messages.push({ role: 'assistant', content: 'Noted.' }); messages.push({ role: 'user', content: u }); });
  return { mode, ctx, state: deriveState(mode.def, ctx, messages) };
};

describe('C1: a clause is never the subject of a question', () => {
  const BAD = 'What has everything costs more cost you each month?';
  it('is rejected, from the line the guide sent', () => {
    const { mode, ctx, state } = stateFor(['the economy is bad', 'everything costs more']);
    expect(validateQuestion(BAD, { def: mode.def, ctx, plan: planOf('personal'), state })?.code).toBe('clause_subject');
  });
  it('finds the clause: their whole message, or a run with a verb', () => {
    expect(clauseSubject(BAD, ['everything costs more'])).toBe('everything costs more');
    expect(clauseSubject('What has the price of gas cost you each month?', ['the price of gas is killing me'])).toBeNull();
    expect(clauseSubject('What has rent cost you?', ['rent'])).toBeNull();
    expect(clauseSubject('What do you want done about the rent is too high and nobody cares?', ['the rent is too high and nobody cares'])).not.toBeNull();
  });
  it('with no plain noun to anchor a personal question the model is not even asked: the piece is skipped and the ask comes', async () => {
    let calls = 0;
    const complete: ContactComplete = async () => { calls++; return BAD; };
    const t = await contactGuideTurn({ messages: convo('the economy is bad', 'What about the economy concerns you most?', 'everything costs more'), complete });
    expect(t.reply).not.toMatch(/everything costs more/i);
    expect(t.plan?.kind === 'question' && t.plan.piece).toBe('ask');
    expect(t.reply).toMatch(/^What do you want your officials to do about/);
    expect(calls).toBeLessThanOrEqual(2);
  });
  it('the ask question never names the clause either: "What do you want your officials to do about everything costs more?"', async () => {
    const { mode, ctx, state } = stateFor(['the economy is bad', 'everything costs more']);
    expect(validateQuestion('What do you want your officials to do about everything costs more?', { def: mode.def, ctx, plan: planOf('ask', 'do'), state })?.code).toBe('clause_subject');
    const t = await contactGuideTurn({ messages: convo('the economy is bad', 'What about the economy concerns you most?', 'everything costs more'), complete: async () => 'What do you want your officials to do about everything costs more?' });
    expect(t.reply).toBe('What do you want your officials to do about costs?');
  });
  it('a noun they gave anchors the personal question: the model words it, no template does', () => {
    const { mode, ctx, state } = stateFor(['rent is too high', 'cap how much it can go up each year']);
    expect(generateQuestion(mode.def, ctx, planOf('personal'), state)).toBeNull();
    expect(validateQuestion('How much do you spend on rent each month?', { def: mode.def, ctx, plan: planOf('personal'), state })).toBeNull();
  });
});

describe('C2: a question is a question, and casework already stated is closed', () => {
  const FIRST = 'I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back. This is ridiculous.';
  it('rejects a statement with a question mark', () => {
    const { mode, ctx, state } = stateFor([FIRST]);
    expect(validateQuestion('You have contacted the building department about the sign permit already?', { def: mode.def, ctx, plan: planOf('tried'), state })?.code).toBe('not_a_question');
    expect(validateQuestion('Have you contacted the building department about the sign permit?', { def: mode.def, ctx, plan: planOf('tried'), state })?.code).not.toBe('not_a_question');
  });
  it('"nobody will call me back" says she contacted them: the tried piece is closed, the ask is the first question', async () => {
    const { mode, state } = stateFor([FIRST]);
    expect(mode.casework).toBe(true);
    expect(state.pieces.tried).toBe('volunteered');
    const t = await turn(convo(FIRST), ['You have contacted the building department about the sign permit already?', 'What do you want the city of Reno to do about your sign permit?']);
    expect(t.plan?.kind === 'question' && t.plan.piece).toBe('ask');
    expect(t.reply).toMatch(/sign permit/);
  });
  it('"nobody will tell me anything" is still not what they tried', () => {
    const { state } = stateFor(['My VA disability claim has been stuck for 14 months and nobody will tell me anything.']);
    expect(state.pieces.tried).toBe('not_asked');
  });
});

describe('C3: no "How long have you been dealing with X?"', () => {
  it('is rejected as a banned shape', () => {
    const { mode, ctx, state } = stateFor(['rent is too high', 'cap how much it can go up each year']);
    expect(validateQuestion('How long have you been dealing with rent?', { def: mode.def, ctx, plan: planOf('personal'), state })?.code).toBe('banned_shape');
  });
  it('the personal question is the model\'s own wording on their noun, in a shape that needs no agreement, and it reads back as the personal piece', () => {
    const rent = stateFor(['rent is too high', 'cap how much it can go up each year']);
    for (const q of ['How much do you spend on rent each month?', 'What has changed about your rent?', 'How has your rent changed?']) {
      expect(validateQuestion(q, { def: rent.mode.def, ctx: rent.ctx, plan: planOf('personal'), state: rent.state }), q).toBeNull();
      expect(classifyQuestion(rent.mode.def, q)).toEqual({ piece: 'personal', target: '' });
    }
    const groceries = stateFor(['the economy is bad', 'everything costs more', 'groceries mostly. and gas']);
    expect(validateQuestion('How much do you spend on groceries each month?', { def: groceries.mode.def, ctx: groceries.ctx, plan: planOf('personal'), state: groceries.state })).toBeNull();
  });
  it('CB2: no template or prompt dictates a shape that needs subject-verb agreement ("What has groceries cost you each month?")', () => {
    for (const d of [contactGuideDef, contactCaseworkDef]) for (const p of d.pieces) for (const t of p.templates) expect(t.text.en, p.id).not.toMatch(/\{has\}|What (has|have) |changed for you/);
    const prompt = buildContactPrompt({ plan: planOf('personal'), state: stateFor(['rent is too high']).state, subject: 'rent' });
    expect(prompt).not.toMatch(/What has <their noun>|has <their noun> changed|cost you each month\?"/);
    expect(prompt).toMatch(/How much do you spend on groceries each month\?/);
  });
  it('the casework definition has no template of that shape either', () => {
    for (const def of [contactGuideDef, contactCaseworkDef]) for (const p of def.pieces) for (const t of p.templates) expect(t.text.en).not.toMatch(/dealing with|dealt with/);
  });
});

describe('C4: the hand-off payload', () => {
  it('joins their answers with sentence punctuation', async () => {
    const t = await turn(convo('the economy is bad', 'What about the economy concerns you most?', 'everything costs more', 'What do you want your officials to do about costs?', 'i dont know, fix it', 'One more question. What have prices cost you each month?', 'groceries mostly. and gas', 'x', "I'm on a fixed income"), ['What?']);
    expect(t.payload?.personalWhy).toBe("Groceries mostly. And gas. I'm on a fixed income.");
  });
  it('restates the issue in the language of their latest message after a switch', () => {
    const users = ['Los alquileres están muy altos y no puedo pagarlos.', 'Sorry, I can write in English too. My rent went up 400 dollars this year.', 'I want them to cap how much landlords can raise rent each year. Maybe like five or ten percent maximum.'];
    const { mode, ctx } = stateFor(users);
    const messages: T[] = [G, { role: 'user', content: users[0] }, { role: 'assistant', content: '¿Qué quiere que hagan sus funcionarios sobre los alquileres?' }, { role: 'user', content: users[1] }, { role: 'assistant', content: 'What would you want to be different about rents?' }, { role: 'user', content: users[2] }];
    const p = buildContactHandoff(deriveState(mode.def, { ...ctx, lang: 'en' }, messages), {});
    expect(p.issue).toBe('my rent');
    expect(p.issue).not.toMatch(/alquiler/i);
  });
  it('what states their request is the ask, not personalWhy', () => {
    const users = ['Los alquileres están muy altos y no puedo pagarlos.', 'Sorry, I can write in English too. My rent went up 400 dollars this year.', 'I want them to cap how much landlords can raise rent each year. Maybe like five or ten percent maximum.'];
    const { mode, ctx } = stateFor(users);
    const messages: T[] = [G, { role: 'user', content: users[0] }, { role: 'assistant', content: '¿Qué quiere que hagan sus funcionarios sobre los alquileres?' }, { role: 'user', content: users[1] }, { role: 'assistant', content: 'What would you want to be different about rents?' }, { role: 'user', content: users[2] }];
    const p = buildContactHandoff(deriveState(mode.def, { ...ctx, lang: 'en' }, messages), {});
    expect(p.ask).toBe('cap how much landlords can raise rent each year. Maybe like five or ten percent maximum');
    expect(p.personalWhy).not.toMatch(/five or ten percent/);
    expect(p.personalWhy).toMatch(/My rent went up 400 dollars this year\./);
  });
  it('a hedge with a request is the ask, never personalWhy', async () => {
    const t = await turn(convo('the economy is bad', 'What about the economy concerns you most?', 'everything costs more', 'What do you want your officials to do about costs?', 'groceries mostly. and gas', 'What has groceries cost you each month?', 'i dont know, fix it', 'x', "I'm on a fixed income"), ['x']);
    expect(t.payload?.ask).toBe('fix it');
    expect(t.payload?.personalWhy).not.toMatch(/dont know/i);
  });
  it('a casework issue has a category (a permit is local government)', async () => {
    const t = await turn(convo('I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back.', 'What do you want the city of Reno to do about your sign permit?', 'I want somebody on the city council to make the department give me an answer, yes or no.'), ['x']);
    expect(t.payload?.issueCategory).toBe('Local Government');
  });
  it('a noun phrase stops before the verb or adverb', () => {
    expect(issuePhrase('My rent went up 400 dollars this year.')).toBe('my rent');
    expect(issuePhrase('groceries mostly. and gas')).toBe('groceries');
  });
});
