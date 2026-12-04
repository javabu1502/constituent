/**
 * Final fixes to the /contact guide (PR #56), each written as a general rule and tested on varied inputs, not on the people they were found with:
 * CB1 talk about the letter is never the issue or a request; CB2 no dictated shape that needs agreement; the issue label is the thing, not the body;
 * the detail follow-up is asked only when it adds something an office could repeat; hard and soft validation; payload polish.
 */
import { describe, expect, it } from 'vitest';
import { classifyQuestion, deriveState, generateQuestion, validateQuestion, type QuestionPlan } from '@/lib/guide-engine';
import {
  CONTACT_HARD_CODES,
  askFrom,
  contactCaseworkDef,
  contactGuideCtx,
  contactGuideDef,
  contactMode,
  detailWorthAsking,
  givesAsk,
  issueLabel,
  issueNamed,
  issuePhrase,
  personalIn,
  requestSentences,
  stripLetterTalk,
} from '@/lib/contact-guide-state';
import { contactGuideTurn, type ContactComplete } from '@/lib/contact-guide-turn';
import { contactSubject } from '@/lib/contact-handoff-block';
import { SAY_LINES } from '@/lib/contact-guide-state';
import { INTERVIEW_GREETING, buildContactPrompt } from '@/lib/interview-system-prompt';
import { detectIssueCategory } from '@/lib/interview-detect';

type T = { role: 'user' | 'assistant'; content: string };
const G: T = { role: 'assistant', content: INTERVIEW_GREETING };
const convo = (...lines: string[]): T[] => [G, ...lines.map((c, i): T => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: c }))];
const run = (messages: T[], model: string[] = []) => {
  let i = 0;
  let calls = 0;
  const complete: ContactComplete = async () => { calls++; return model[Math.min(i++, model.length - 1)] ?? 'What would you like to say?'; };
  return contactGuideTurn({ messages, complete }).then((t) => ({ ...t, calls }));
};
const planOf = (piece: string, target = ''): QuestionPlan => ({ kind: 'question', piece, target, fixed: false });
const stateFor = (users: string[]) => {
  const mode = contactMode(users, () => 'x');
  const ctx = contactGuideCtx({ lang: 'en', mode });
  const messages: T[] = [G];
  users.forEach((u, i) => { if (i > 0) messages.push({ role: 'assistant', content: 'Noted.' }); messages.push({ role: 'user', content: u }); });
  return { mode, ctx, state: deriveState(mode.def, ctx, messages) };
};
const payloadOf = async (...lines: string[]) => {
  const t = await run(convo(...lines));
  expect(t.kind).toBe('handoff');
  return t.payload!;
};

describe('CB1: writing to someone is talk about the letter', () => {
  const OPENINGS = [
    'I want to write to my senator.',
    "I'd like to email my representative",
    'Can you help me contact my congressman?',
    'I need to call my councilman.',
    'write to my state legislators',
    'I want to message the mayor',
    'I want to reach out to my assemblywoman',
    'Help me write to my governor',
    'I would like to write a letter to my city council member',
    'Please help me email my reps',
    "I'm trying to reach my local officials",
    'Quiero escribirle a mi senador',
  ];
  it('names no issue, makes no request, says nothing about their life', () => {
    expect(OPENINGS.length).toBeGreaterThanOrEqual(12);
    for (const o of OPENINGS) {
      expect(issueNamed(o), o).toBe(false);
      expect(issuePhrase(o), o).toBeNull();
      expect(requestSentences(o), o).toEqual([]);
      expect(givesAsk(o), o).toBe(false);
      expect(personalIn(o), o).toBe(false);
      expect(contactMode([o], () => 'x').subject, o).toBeNull();
    }
  });
  it('is answered with the fixed topic question and no model call, whoever it is to', async () => {
    for (const o of OPENINGS) {
      const t = await run(convo(o));
      expect(t.calls, o).toBe(0);
      expect(t.kind, o).toBe('say');
      expect(t.reply, o).toBe(SAY_LINES[/^Quiero/.test(o) ? 'es' : 'en'].topic_question);
    }
  });
  it('keeps what is left once the talk is taken out', () => {
    expect(stripLetterTalk('can you help me email my congressman about the border')).toBe('about the border');
    expect(issuePhrase('can you help me email my congressman about the border')).toBe('the border');
    expect(issuePhrase('I want to contact the county commissioners about the road')).toBe('the road');
    expect(issueLabel('I want to write my senator about the Insulin Affordability Act')).toBe('the Insulin Affordability Act');
    expect(requestSentences('I want to email my rep to ban the bill')).toHaveLength(1);
    expect(askFrom('I want to email my rep to ban the bill')).toBe('ban the bill');
  });
  it('asks a model-worded question, not the fixed one, when something is left to name', async () => {
    const t = await run(convo('can you help me email my congressman about the border'), ['What about the border concerns you most?']);
    expect(t.calls).toBe(1);
    expect(t.plan).toMatchObject({ kind: 'question', piece: 'issue' });
    expect(t.reply).toBe('What about the border concerns you most?');
  });
  it('never reads "write to my senator" as the issue or the request in the payload', async () => {
    const p = await payloadOf('I want to write to my senator.', 'What do you want to write to your officials about?', 'I want my councilman to fix the potholes on Wells Avenue. I drive it every day and it cost me a tire last month.');
    expect(p.issue).toBe('the potholes');
    expect(p.ask).toBe('fix the potholes on Wells Avenue');
    expect(p.personalWhy).not.toMatch(/write to my senator/i);
  });
  const REQUESTS: [string, RegExp, string][] = [
    ['I want Senator Rosen to support the Child Care for Working Families Act.', /^the Child Care for Working Families Act$/, 'support the Child Care for Working Families Act'],
    ['I want the school board to restore the bus route.', /^the bus route$/, 'restore the bus route'],
    ['I want the state legislature to pass a nurse staffing ratio bill, AB 345.', /nurse staffing ratio bill.*AB 345/, 'pass a nurse staffing ratio bill, AB 345'],
    ['I want the EPA to clean up the river.', /^the river$/, 'clean up the river'],
    ['I want my representative to lower prescription drug prices.', /^prescription drug prices$/, 'lower prescription drug prices'],
    ['I want the VA to give me a decision.', /decision/, 'give me a decision'],
  ];
  it('a reply to the topic question that is a request: the issue is its object, the ask is the request, the category is derived from the issue', async () => {
    for (const [reply, issue, ask] of REQUESTS) {
      const p = await payloadOf('I want to write to my senator.', 'What do you want to write to your officials about?', `${reply} I pay 400 dollars a month.`);
      expect(p.issue, reply).toMatch(issue);
      expect(p.ask, reply).toBe(ask);
      expect(p.ask, reply).not.toMatch(/write to my senator/i);
    }
    const bill = await payloadOf('I want to write to my senator.', 'What do you want to write to your officials about?', 'I want Senator Rosen to support the Child Care for Working Families Act. I pay $1,400 a month for day care.');
    expect(bill.issueCategory).toBe('Children & Families');
    expect(detectIssueCategory([{ role: 'user', content: bill.issue }])).toBe('Children & Families');
  });
  it('askFrom drops a named person, a body or "somebody on ..." that is asked to act, and nothing else', () => {
    expect(askFrom('I want Senator Rosen to support the X Act')).toBe('support the X Act');
    expect(askFrom('I want somebody on the city council to make the department give me an answer, yes or no')).toBe('make the department give me an answer, yes or no');
    expect(askFrom('I want the VA to give me a decision')).toBe('give me a decision');
    expect(askFrom('I want my officials to cap rent increases')).toBe('cap rent increases');
    expect(askFrom('I want the rent to go down')).toBe('I want the rent to go down');
  });
});

describe('the issue is what the letter is about, not who decides', () => {
  const LABELS: [string, RegExp, RegExp?][] = [
    ['The school board just voted to cut the bus route in our neighborhood and now my kids have to walk two miles to school. I am furious.', /^the bus route$/, /board/],
    ['The city council raised the parking fees downtown again.', /^the parking fees$/, /council/],
    ['My landlord raised my rent by $300 and the city does nothing.', /^my rent$/, /landlord/],
    ['I own a few rental houses in Reno and the city just started charging a $250 inspection fee for every unit.', /inspection fee/, /few rental|city/],
    ['The DMV lost my renewal paperwork twice.', /^my renewal paperwork$/, /DMV/],
    ['Congress should pass the Kids Online Safety Act.', /^the Kids Online Safety Act$/, /Congress/],
    ['SB 123 would hurt small farms in my county.', /^SB 123$/],
    ['I am upset that the county closed the library branch near me.', /^the library branch$/, /county/],
    ['The mayor refuses to fix the potholes on Wells Avenue.', /^the potholes$/, /mayor/],
    ['My senator voted against the infrastructure bill.', /^the infrastructure bill$/, /senator/],
    ['Reno water department shut off our water for a week.', /^our water$/, /department/],
    ['The state legislature needs to pass a nurse staffing ratio bill, AB 345.', /^the nurse staffing ratio bill \(AB 345\)$/, /legislature/],
    ['Washoe County cut funding for the mental health crisis team.', /^funding for the mental health crisis team$/, /^Washoe/],
    ['I want the school board to bring back the crossing guard at Pyramid Highway.', /^the crossing guard$/, /board/],
    ['Our neighborhood has no sidewalks and the city will not build any.', /^sidewalks$/, /city/],
    ['The planning commission denied our permit to build a fence.', /^our permit$/, /commission/],
    ['Rent is too high.', /^rent$/],
    ['Mi reembolso de impuestos lleva tres meses de retraso.', /^mi reembolso de impuestos$/],
  ];
  it('picks the thing, over the actor, for eighteen different openings', () => {
    expect(LABELS.length).toBeGreaterThanOrEqual(12);
    for (const [text, want, not] of LABELS) {
      const label = issueLabel(text);
      expect(label, text).toMatch(want);
      if (not) expect(label, text).not.toMatch(not);
    }
  });
  it('is a noun phrase a letter can use, in the payload and in the subject line', async () => {
    const bus = await payloadOf('The school board just voted to cut the bus route in our neighborhood and now my kids have to walk two miles to school. I am furious.', 'What do you want your officials to do about the bus route?', "I want them to restore the bus route, or if they won't, put a crossing guard at Pyramid Highway.");
    expect(bus.issue).toBe('the bus route');
    expect(contactSubject(bus.issue)).toBe('From your constituent: the bus route');
    const rent = await payloadOf('rent is too high', 'What do you want your officials to do about rent?', 'cap how much it can go up each year. My rent went up 400 dollars this year.');
    expect(rent.issue).toBe('rent');
    const econ = await payloadOf('the economy is bad', 'What about the economy concerns you most?', 'everything costs more', 'What do you want your officials to do about costs?', 'i dont know, fix it', 'What would you want to be different about costs?', 'not sure', 'How much do you spend on groceries each month?', 'groceries mostly. and gas');
    expect(econ.issue).toBe('the economy');
  });
  it('a casework issue is a short phrase, not their whole first sentence', async () => {
    const permit = await payloadOf('I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back.', 'What do you want the city of Reno to do about your sign permit?', 'I want somebody on the city council to make the department give me an answer, yes or no.');
    expect(permit.issue).toBe('my sign permit');
    expect(permit.ask).toBe('make the department give me an answer, yes or no');
    const va = await payloadOf('My VA disability claim has been stuck for 14 months and nobody will tell me anything.', 'What have you already tried or been told about your claim?', 'I called three times. I want the VA to give me a decision.');
    expect(va.issue).toBe('my VA disability claim');
    const passport = await payloadOf('My passport application has been pending for ten weeks and the State Department will not answer my emails.', 'What do you want to happen with your application?', 'I want them to process it before my trip in March.');
    expect(passport.issue).toBe('my passport application');
  });
});

describe('written after the fixes, for people they were not designed around', () => {
  it('one sentence with "and" in it is one story, not two issues for two sets of officials', () => {
    for (const first of [
      'I own six rental houses in Reno and the city just started charging a $250 inspection fee for every unit every year.',
      'My landlord raised my rent and the city does nothing about it.',
      'The clinic closed and now my mother has to drive two hours for dialysis.',
    ]) expect(contactMode([first], () => 'x').other, first).toBeNull();
    // two noun phrases still split when they go to different officials
    const m = contactMode(['I am worried about school funding and also the price of gas.'], (i) => (/gas/.test(i) ? 'federal' : 'state'));
    expect(m.other).toBe('the price of gas');
  });
  it('a landlord\'s payload keeps the request and the story, with the fee as the issue', async () => {
    const p = await payloadOf('I own six rental houses in Reno and the city just started charging a $250 inspection fee for every unit every year.', 'What do you want your officials to do about the inspection fee?', 'I need them to either cut the fee or inspect only every third year instead of annually. My tenants are on fixed incomes and I have not raised rents in four years.');
    expect(p.issue).toMatch(/inspection fee/);
    expect(p.ask).toBe('either cut the fee or inspect only every third year instead of annually');
    expect(p.personalWhy).toMatch(/six rental houses/);
    expect(contactSubject(p.issue)).toMatch(/^From your constituent: the inspection fee/);
  });
  it('a topic word of theirs that the probe list shares ("court") is not a sensitive probe, a real probe still is', () => {
    const { mode, ctx, state } = stateFor(['The immigration courts are backed up. Cases take years to get heard.']);
    const code = (q: string) => validateQuestion(q, { def: mode.def, ctx, plan: planOf('personal'), state })?.code ?? null;
    expect(code('How many years does a case take in immigration court?')).not.toBe('sensitive');
    expect(code('What is your income?')).toBe('sensitive');
    const other = stateFor(['rent is too high']);
    expect(validateQuestion('Have you ever been to court over the rent?', { def: other.mode.def, ctx: other.ctx, plan: planOf('personal'), state: other.state })?.code).toBe('sensitive');
  });
  it('a plain statement of the issue beside the request is what the letter is about', async () => {
    const p = await payloadOf('can you help me email my congressman about the border', 'What about the border concerns you most?', 'The immigration courts are backed up. Cases take years to get heard. We need more judges so cases move faster instead of piling up.', 'How many years does a case take in immigration court?', 'Some of the cases I saw took five years or more.');
    expect(p.issue).toBe('the immigration courts');
    expect(p.ask).toBe('We need more judges so cases move faster instead of piling up');
  });
  it('a Spanish complaint is labelled by its noun, never its verb', async () => {
    expect(issueLabel('Hice mi declaración de impuestos en febrero y todavía no he recibido mi reembolso. Ya han pasado cuatro meses.')).toBe('mi reembolso');
    expect(issuePhrase('Hice mi declaración de impuestos en febrero.')).toBe('mi declaración de impuestos');
    const p = await payloadOf('Hice mi declaración de impuestos en febrero y todavía no he recibido mi reembolso. Ya han pasado cuatro meses y nadie me da una respuesta.', '¿Qué quiere que hagan sus funcionarios sobre su reembolso de impuestos?', 'Quiero que presionen al IRS para que me den una respuesta clara sobre mi reembolso.');
    expect(p.issue).toBe('mi reembolso');
    expect(p.personalWhy).toMatch(/^Hice mi declaración/);
  });
  it('an adverb that opens a request is not part of it', () => {
    expect(askFrom('I need them to actually do something about it.')).toBe('do something about it');
  });
});

describe('CB2: no dictated shape that needs agreement', () => {
  it('the prompt and the templates carry no "What has <noun> cost you" and no "changed for you" shape', () => {
    for (const d of [contactGuideDef, contactCaseworkDef]) for (const p of d.pieces) for (const t of p.templates) expect(`${t.text.en} ${t.text.es}`, p.id).not.toMatch(/\{has\}|changed for you|cost you each month/);
    const prompt = buildContactPrompt({ plan: planOf('personal'), state: stateFor(['groceries are too expensive']).state, subject: 'groceries' });
    expect(prompt).not.toMatch(/What has <their noun>|has <their noun>|changed for you|cost you each month/);
    expect(prompt).toMatch(/How much do you spend on groceries each month\?/);
  });
  it('a wording that does not agree is a hard failure, one that does is not', () => {
    const { mode, ctx, state } = stateFor(['groceries are too expensive', 'lower the prices']);
    const code = (q: string) => validateQuestion(q, { def: mode.def, ctx, plan: planOf('personal'), state })?.code ?? null;
    expect(code('What has groceries cost you each month?')).toBe('agreement');
    expect(code('What have rent cost you each month?')).toBe('agreement');
    expect(code('What has rent cost you each month?')).toBeNull();
    expect(code('What have groceries cost you each month?')).toBeNull();
    expect(code('How much do you spend on groceries each month?')).toBeNull();
    expect(code('What has changed about your groceries?')).toBeNull();
  });
  it('the personal piece has no template in either language: the model words it or the guide moves on', () => {
    expect(contactGuideDef.pieces.find((p) => p.id === 'personal')?.noGenerator).toBe(true);
    expect(contactGuideDef.pieces.find((p) => p.id === 'detail')?.noGenerator).toBe(true);
    for (const piece of ['agency', 'when', 'tried']) expect(contactCaseworkDef.pieces.find((p) => p.id === piece)?.noGenerator).toBe(true);
    const { mode, ctx, state } = stateFor(['groceries are too expensive', 'lower the prices']);
    expect(generateQuestion(mode.def, ctx, planOf('personal'), state)).toBeNull();
  });
});

describe('the detail follow-up adds something an office could repeat, or it is not asked', () => {
  it('is worth asking only with a cost or a loss, no amount yet and no amount asked for', () => {
    expect(detailWorthAsking(['the economy is bad', 'everything costs more', 'groceries mostly. and gas'], [])).toBe(true);
    expect(detailWorthAsking(['my rent went up and I cannot afford it'], [])).toBe(true);
    expect(detailWorthAsking(['I lost my job at the mill'], [])).toBe(true);
    // an amount, a duration or a count is already there
    expect(detailWorthAsking(['my rent went up 300 dollars'], [])).toBe(false);
    expect(detailWorthAsking(['I lost my job two years ago'], [])).toBe(false);
    // an amount was already asked for
    expect(detailWorthAsking(['groceries mostly. and gas'], ['How much do you spend on groceries each month?'])).toBe(false);
    // nothing about a cost or a loss: a frequency would add nothing
    expect(detailWorthAsking(['school funding', 'fund the library'], [])).toBe(false);
    expect(detailWorthAsking(['I buy groceries on Fridays'], [])).toBe(false);
  });
  it('hands off instead of spending the last question on "How often do you buy groceries?"', async () => {
    const t = await run(convo('the economy is bad', 'What about the economy concerns you most?', 'everything costs more', 'What do you want your officials to do about costs?', 'i dont know, fix it', 'How much do you spend on groceries each month?', 'groceries mostly. and gas'), ['How often do you buy groceries?']);
    expect(t.kind).toBe('handoff');
    expect(t.calls).toBe(0);
  });
  it('still asks for the one missing amount when it was never asked', async () => {
    const t = await run(convo('my rent went up and I cannot afford it', 'What do you want your officials to do about the rent?', 'cap it'), ['How much did your rent go up?']);
    expect(t.plan).toMatchObject({ kind: 'question' });
  });
});

describe('hard and soft rules', () => {
  const ASK_Q = 'What do you want your officials to do about the rent in Reno?';
  it('lists exactly the hard codes (the seven rules, plus safety and format that are never taste)', () => {
    for (const c of ['question_marks', 'joined', 'repeat', 'declined', 'stated_fact', 'clause_subject', 'echoed', 'wrong_language']) expect(CONTACT_HARD_CODES).toContain(c);
    for (const c of ['presupposes', 'builds_on', 'few_words', 'neutral']) expect(CONTACT_HARD_CODES).not.toContain(c);
  });
  it('a soft failure is logged and the model wording is sent, not a template', async () => {
    const t = await run(convo('rent is too high in Reno'), ['What do you want your officials to do about the rent for families in Reno?']);
    expect(t.source).toBe('model');
    expect(t.calls).toBe(1);
    expect(t.reply).toBe('What do you want your officials to do about the rent for families in Reno?');
    expect(t.failures.map((f) => [f.code, f.soft])).toEqual([['presupposes', true]]);
  });
  it('a loaded word or a short answer opener is soft too', async () => {
    const turn = await run(convo('rent is too high in Reno', ASK_Q, 'cap it'), ['How has your rent helped or hurt you?']);
    expect(turn.source).toBe('model');
    expect(turn.failures.every((f) => f.soft)).toBe(true);
  });
  it('a hard failure on both wordings sends no template: the guide hands off', async () => {
    const t = await run(convo('rent is too high', 'What do you want your officials to do about rent?', 'cap it'), ['How much do you spend on rent, and how long have you paid it?', 'How much do you spend on rent and how long have you paid it?']);
    expect(t.kind).toBe('handoff');
    expect(t.calls).toBe(2);
    expect(t.failures.map((f) => f.code)).toEqual(['joined', 'joined']);
  });
  it('the only template questions left are the topic question and the ask question', () => {
    for (const def of [contactGuideDef, contactCaseworkDef]) {
      for (const p of def.pieces) {
        const texts = p.templates.map((t) => t.text.en);
        if (p.id === 'issue') expect(texts).toEqual([SAY_LINES.en.topic_question]);
        else if (p.id === 'ask') expect(texts).toHaveLength(1);
        else expect(texts, `${def.id} ${p.id}`).toEqual([]);
      }
    }
  });
  it('a stated fact needs the subject AND the slot: a different subject is a new question', () => {
    const { mode, ctx, state } = stateFor(['I pay $1,400 a month for day care for my son and I want officials to help']);
    const code = (q: string) => validateQuestion(q, { def: mode.def, ctx, plan: planOf('personal'), state })?.code ?? null;
    expect(code('How much do you pay for day care each month?')).toBe('stated_fact');
    expect(code('How much do you spend on groceries each month?')).toBeNull();
    // no subject of its own: unsure, allowed
    expect(code('How much do you spend each month?')).toBeNull();
    const waiting = stateFor(['My VA disability claim has been stuck for 14 months']);
    expect(validateQuestion('How long have you been waiting?', { def: waiting.mode.def, ctx: waiting.ctx, plan: planOf('tried'), state: waiting.state })?.code).toBe('stated_fact');
  });
  it('re-asking a declined piece, echoing an accusation and a wrong language are hard', () => {
    const declined = stateFor(['rent is too high', 'cap it']);
    const msgs: T[] = [G, { role: 'user', content: 'rent is too high' }, { role: 'assistant', content: ASK_Q }, { role: 'user', content: 'cap it' }, { role: 'assistant', content: 'How much do you spend on rent each month?' }, { role: 'user', content: 'skip' }];
    const st = deriveState(declined.mode.def, declined.ctx, msgs);
    expect(validateQuestion('What is your rent now each month?', { def: declined.mode.def, ctx: declined.ctx, plan: planOf('ask', 'do'), state: st })?.code).toBe('wrong_piece');
    expect(validateQuestion('Do you spend much on rent each month?', { def: declined.mode.def, ctx: declined.ctx, plan: planOf('personal'), state: st })?.code).toBe('declined');
    const accuse = stateFor(['rent is too high', 'cap it']);
    expect(validateQuestion('Should I write that the mayor takes bribes about the rent?', { def: accuse.mode.def, ctx: accuse.ctx, plan: planOf('ask', 'do'), state: accuse.state })?.code).toBe('echoed');
    const es = contactGuideCtx({ lang: 'es', mode: contactMode(['La renta está muy alta'], () => 'x') });
    const esState = deriveState(contactGuideDef, es, [G, { role: 'user', content: 'La renta está muy alta' }]);
    expect(validateQuestion('What do you want your officials to do about the rent?', { def: contactGuideDef, ctx: es, plan: planOf('ask', 'do'), state: esState })?.code).toBe('wrong_language');
  });
  it('classifies the model\'s own wordings of the personal piece, so none is refused for lack of a pattern', () => {
    for (const q of ['How much do you spend on rent each month?', 'What has changed about your rent?', 'How has your rent changed?', 'What have groceries cost you each month?', '¿Cuánto gasta en renta cada mes?', 'What has your family seen with the rent?']) {
      expect(classifyQuestion(contactGuideDef, q)?.piece, q).toBe('personal');
    }
    for (const q of ['What would you like the city to do about the permit?', 'What should the council do about it?']) expect(classifyQuestion(contactGuideDef, q)?.piece, q).toBe('ask');
  });
});

describe('payload polish', () => {
  it('personalWhy is in one language, their latest', async () => {
    const p = await payloadOf('Los alquileres están muy altos y no puedo pagarlos.', '¿Qué quiere que hagan sus funcionarios sobre los alquileres?', 'Sorry, I can write in English too. My rent went up 400 dollars this year. I want them to limit how much rent can go up.');
    expect(p.personalWhy).toBe('My rent went up 400 dollars this year.');
    expect(p.issue).not.toMatch(/alquiler/i);
    const es = await payloadOf('My rent went up 400 dollars this year.', 'What do you want your officials to do about the rent?', 'Quiero que limiten los aumentos de la renta. Pago 1400 dólares al mes y no me alcanza.');
    expect(es.personalWhy).not.toMatch(/dollars this year/);
  });
  it('ask holds only requests', async () => {
    const p = await payloadOf('My VA disability claim has been stuck for 14 months and nobody will tell me anything.', 'What have you already tried or been told about your claim?', 'I called three times. I want the VA to give me a decision. Fourteen months is too long to wait with no answers.');
    expect(p.ask).toBe('give me a decision');
    expect(p.ask).not.toMatch(/too long/i);
    const again = await payloadOf('My VA disability claim has been stuck for 14 months and nobody will tell me anything.', 'What have you already tried or been told about your claim?', "I need someone to push the VA to give me a real answer. It's been over a year with zero updates.");
    expect(again.ask).toBe('push the VA to give me a real answer');
    // a refinement of the request is still the ask
    const r = await payloadOf('rent is too high', 'What do you want your officials to do about rent?', 'I want them to cap how much landlords can raise rent each year. Maybe like five or ten percent maximum. My rent went up 400 dollars this year.');
    expect(r.ask).toBe('cap how much landlords can raise rent each year. Maybe like five or ten percent maximum');
  });
  it('a relative clause that says what they need is not a request: "the safe standard we need as law here"', async () => {
    expect(requestSentences("That's the safe standard we need as law here.")).toEqual([]);
    expect(requestSentences('One nurse to two patients is what we need.')).toEqual([]);
    expect(requestSentences('We need more immigration judges so decisions happen faster.')).toHaveLength(1);
    expect(requestSentences('I think we need to cap rent.')).toHaveLength(1);
    const p = await payloadOf('I am an ICU nurse in Las Vegas and I want the state legislature to pass the Safe Staffing for Nevada Patients Act, the nurse staffing ratio bill.', 'What staffing ratio would you want to see required in the ICU?', "One nurse to two patients maximum. That's the safe standard we need as law here.");
    expect(p.ask).toBe('pass the Safe Staffing for Nevada Patients Act, the nurse staffing ratio bill');
  });
  it('personalWhy keeps only sentences about themselves', async () => {
    const p = await payloadOf('I want to write to my senator.', 'What do you want to write to your officials about?', 'I want Senator Rosen to support the Child Care for Working Families Act. I pay $1,400 a month for day care for my son. The bill would help working parents.');
    expect(p.personalWhy).toBe('I pay $1,400 a month for day care for my son.');
  });
});
