import { describe, it, expect } from 'vitest';
import {
  askFromTheirWords,
  cleanQuestionText,
  isAccusation,
  isQuestionToGuide,
  issueFault,
  latestLanguage,
  turnLanguage,
  namedPeople,
  hasAgreementFault,
  questionFault,
  rewordWorse,
  repairAsk,
  repairQuestion,
  repairHandoff,
  repairPersonalWhy,
  type QuestionCtx,
} from '../contact-guide-guards';
import type { InterviewResult } from '../interview-handoff';
import { hasConcreteRequest, isConcreteRequest } from '../guide-questions';
import { splitSentences } from '../contact-sentences';
import { asksHowItWorks, howItWorksLine, fixedOpenStakeQuestion } from '../contact-guide-guards';
import { affectsFrom, assessContactNeeds, CONTACT_SYSTEM } from '../contact-guide-needs';
import { guardedContactQuestion } from '../contact-guide-reply';

const ctx = (o: Partial<QuestionCtx> = {}): QuestionCtx => ({ earlier: [], expect: null, ownTurns: [], lang: 'en', ...o });
const G = { role: 'assistant', content: 'greeting' };
const U = (c: string) => ({ role: 'user', content: c });
const A = (c: string) => ({ role: 'assistant', content: c });
const code = (text: string, o: Partial<QuestionCtx> = {}) => questionFault(cleanQuestionText(text).text, ctx(o))?.code ?? null;

describe('questionFault: banned shapes (quoted from the live transcripts)', () => {
  const banned: Array<[string, string]> = [
    ['What has high rent meant for you?', 'meant_for'],
    ['What has insulin costing so much meant for you?', 'meant_for'],
    ['What has this meant for you?', 'meant_for'],
    ['What does the closure mean to you?', 'mean_to_you'],
    ['What was that like for your family?', 'what_was_that_like'],
    ['How did that feel when the notice came?', 'how_do_you_feel'],
    ['Can you give one specific about that, such as how much or how long?', 'generic'],
    ['How much did your rent go up, for example?', 'generic'],
    ['Tell me more about the road?', 'tell_me_more'],
  ];
  for (const [q, c] of banned) it(`${c}: ${q}`, () => expect(code(q)).toBe(c));
  it('bans the Spanish meant-for shape', () => {
    expect(questionFault('¿Qué ha significado para usted el aumento?', ctx({ lang: 'es' }))?.code).toBe('meant_for');
  });
  it('lets the replacement shapes through', () => {
    for (const q of ['What has the late passport cost you so far?', 'What has the gravel road changed for your household?', 'How many months has the road been gravel?', 'What do you want your officials to do about the road?'])
      expect(code(q), q).toBeNull();
  });
});

describe('questionFault: shape', () => {
  it('needs exactly one question', () => {
    expect(code('What do you want done? And how long has it been?')).toBe('one_question_many');
    expect(code('Tell me about the road.')).toBe('one_question');
  });
  it('allows one or two sentences, never a paragraph break or a third sentence', () => {
    expect(code('The hunting tag price can be its own letter afterwards. What do you want your officials to do about the post office window?', { ackSentence: true })).toBeNull();
    expect(code('The hunting tag price can be its own letter afterwards. What do you want your officials to do about the post office window?')).toBe('sentences');
    expect(code('This is the first thing.\n\nWhat do you want your officials to do about it?')).toBe('paragraphs');
    expect(code('One thing. Another thing. What do you want officials to do about the road?', { questionBack: true })).toBe('sentences');
  });
  it('lets one answer sentence come before the question when they asked the guide something', () => {
    expect(code('The website picks your officials from where you live. What do you want them to do about the library hours?', { questionBack: true })).toBeNull();
  });
  it('refuses a question that is not last', () => {
    expect(code('What do you want done? I need to know.', { questionBack: true })).toBe('last_sentence');
  });
  it('refuses an either-or but allows a noun pair in a what question', () => {
    expect(code('Is the wait the problem, or is it the cost?')).toBe('either_or');
    expect(code('Would you like them to repeal it or amend it?')).toBe('either_or');
    expect(code('Do you want them to act either now or later?')).toBe('either_or');
    expect(code('What do you want your officials to do about rent or evictions?')).toBeNull();
  });
  it('turns dashes into commas and strips a skip suffix before checking', () => {
    expect(cleanQuestionText('What has the wait cost you - so far? You can skip this.').text).toBe('What has the wait cost you, so far?');
  });
  it('refuses a sympathy or praise opener that cannot be stripped', () => {
    expect(cleanQuestionText('I understand. What has the wait cost you?').text).toBe('What has the wait cost you?');
    for (const t of ['That sounds really hard. What has the wait cost you?', 'Wow. What has the wait cost you?', "I'm so sorry. What has the wait cost you?", 'Good question. What do you want done?']) {
      const f = questionFault(t, ctx({ ackSentence: true }));
      expect(f?.code, t).toBe('sympathy');
    }
  });
  it('refuses the hand-off block where a question is due', () => {
    expect(code('```json\n{"ready": true}\n```')).toBe('json');
  });
});

describe('questionFault: language', () => {
  it('follows their latest message', () => {
    expect(latestLanguage(['Buenas tardes, trabajo en un hotel', 'I clean 19 rooms a shift'])).toBe('en');
    expect(latestLanguage(['I clean rooms at a hotel', 'Quiero que pongan un límite de cuartos'])).toBe('es');
    expect(latestLanguage(['Quiero un límite de cuartos', 'ok'])).toBe('es');
    expect(latestLanguage(['hello there my rent is high', 'ok'])).toBe('en');
  });
  it('requires English for an English speaker and usted for a Spanish one', () => {
    const en = ['I want my officials to fix the road'];
    const es = ['Quiero que arreglen la calle'];
    expect(code('¿Qué quiere que hagan sus funcionarios al respecto?', { lang: 'en', ownTurns: en })).toBe('wrong_language');
    expect(code('What do you want your officials to do about this?', { lang: 'es', ownTurns: es })).toBe('wrong_language');
    expect(code('¿Qué quieres que hagan tus funcionarios al respecto?', { lang: 'es', ownTurns: es })).toBe('informal');
    expect(code('¿Qué quiere que hagan sus funcionarios al respecto?', { lang: 'es', ownTurns: es })).toBeNull();
  });
  it('reads short unaccented Spanish as Spanish', () => {
    for (const t of ['no tenemos agua caliente desde enero', 'mi mama usa oxigeno', 'Arreglen la calle Wells']) {
      expect(turnLanguage(t)).toBe('es');
      expect(latestLanguage([t])).toBe('es');
    }
  });
  it('does not take short English for Spanish', () => {
    expect(turnLanguage('no')).toBeNull();
    expect(turnLanguage('me too')).not.toBe('es');
    expect(turnLanguage('mi casa restaurant on Wells closed')).not.toBe('es');
    expect(turnLanguage('que sera')).not.toBe('es');
    expect(turnLanguage('my son lost his job')).toBe('en');
  });
  it('accepts a correct Spanish reply to unaccented Spanish (the hot-water case)', () => {
    expect(code('¿Qué quiere que hagan sus funcionarios al respecto?', { lang: latestLanguage(['no tenemos agua caliente desde enero']), ownTurns: ['no tenemos agua caliente desde enero'] })).toBeNull();
  });
  it('never rejects a reply for language when nothing they wrote shows one', () => {
    for (const own of [['ok'], ['no'], ['me too'], []]) {
      expect(code('¿Qué quiere que hagan sus funcionarios al respecto?', { lang: 'en', ownTurns: own })).toBeNull();
      expect(code('What do you want your officials to do about this?', { lang: 'es', ownTurns: own })).toBeNull();
    }
  });
  it('keeps the language the conversation has been in when the last message shows none', () => {
    expect(latestLanguage(['no tenemos agua caliente desde enero', 'ok'])).toBe('es');
  });
});

describe('questionFault: repeats and stated facts', () => {
  it('refuses a repeated intent', () => {
    expect(code('What do you want your officials to do about the rent?', { earlier: ['What do you want your officials to do about this?'] })).toBe('repeat');
  });
  it('does not discard a reasonable question just because it is another piece', () => {
    expect(code('What do you want your officials to do about the road?', { expect: 'personal' })).toBeNull();
    expect(code('How many months has the road been gravel?', { expect: 'personal', ownTurns: ['the road is gravel'] })).toBeNull();
  });
  it('refuses a question for a fact in their words when subject and slot both match', () => {
    expect(code('How long has the claim been stuck?', { ownTurns: ['My VA claim has been stuck for 14 months.'] })).toBe('stated_fact');
    expect(code('How many kids do you have?', { ownTurns: ['I have three kids and my rent went up.'] })).toBe('stated_fact');
    expect(code('How long have you waited for the passport?', { ownTurns: ['I have waited 4 months for my passport.'] })).toBe('stated_fact');
  });
  it('allows it when the subject differs or when unsure', () => {
    expect(code('How long have you volunteered with the department?', { ownTurns: ['We waited 40 minutes for mutual aid on a house fire.'] })).toBeNull();
    expect(code('How many months has the road been gravel?', { ownTurns: ['The county tore it up in April and it has been gravel since.'] })).toBeNull();
    expect(code('What has the late passport cost you so far?', { ownTurns: ['I mailed my passport renewal August 4 and paid the extra $60.'] })).toBeNull();
  });
});

describe('isQuestionToGuide', () => {
  it('tells a question put to the guide from an answer', () => {
    expect(isQuestionToGuide('who will this go to?')).toBe(true);
    expect(isQuestionToGuide('is this free?')).toBe(true);
    expect(isQuestionToGuide('hi, is this where I complain?')).toBe(true);
    expect(isQuestionToGuide('Keep the downtown branch open on Sundays.')).toBe(false);
  });
});

describe('accusations and names', () => {
  it('finds an accusation and a named official', () => {
    expect(isAccusation("Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone")).toBe(true);
    expect(isAccusation('The man is a crook!!')).toBe(true);
    expect(isAccusation('El alcalde es un corrupto')).toBe(true);
    expect(isAccusation('I disagree with how the senator voted on the budget')).toBe(false);
    expect(namedPeople('Councilman Dale Reskin voted yes. Senator Rosen did not.')).toEqual(expect.arrayContaining(['Dale Reskin', 'Reskin', 'Rosen']));
  });
});

describe('issueFault: a label is a short noun phrase from their words', () => {
  const their = "Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone the lot behind our houses for a 300 unit apartment complex";
  const ok = (issue: string, their2 = their) => issueFault(issue, { their: their2, lang: 'en', mixed: false });
  it('accepts true labels', () => {
    expect(ok('rezoning of the lot behind our houses')).toBeNull();
    expect(ok('insulin prices', 'insulin costs to much. cap it at 35 for evryone')).toBeNull();
    expect(ok('911 hold times', 'they need to fix this now. the 911 hold times. I called when my neighbor collapsed')).toBeNull();
    expect(ok('SB 217 solar charge', 'I want my senator to vote no on SB 217, the one that lets the power company add a solar charge')).toBeNull();
    expect(ok('paid sick leave for part time workers', 'I think Nevada should require paid sick leave for part time workers too')).toBeNull();
    expect(issueFault('los alquileres altos', { their: 'Los alquileres están muy altos y no puedo pagarlos', lang: 'es', mixed: false })).toBeNull();
  });
  it('refuses a person, a sentence, a clause, a stray word and a long label', () => {
    expect(ok('Councilman Dale Reskin')).toMatch(/names a person/);
    expect(ok('Reskin')).toMatch(/names a person/);
    expect(ok('Reskin takes developer money')).not.toBeNull();
    expect(ok('rezoning of the lot behind your houses')).toMatch(/your/);
    expect(ok('The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.', 'The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.')).toMatch(/sentence|words/);
    expect(ok('insulin costs too much', 'insulin costs too much')).toMatch(/clause/);
    expect(ok('passport renewal stuck since August', 'my passport renewal is stuck since August')).toBeNull();
    expect(ok("can't get a DMV appointment", "you cant get a DMV appointment near Sparks for months")).toMatch(/clause/);
    expect(ok('Nevada should require paid sick leave for part time workers', 'Nevada should require paid sick leave for part time workers')).toMatch(/clause|words/);
    expect(ok('Nevada should require sick leave', 'Nevada should require paid sick leave')).toMatch(/clause/);
    expect(issueFault('nos están dando más cuartos por turno sin pagarnos más', { their: 'nos están dando más cuartos por turno sin pagarnos más', lang: 'es', mixed: false })).toMatch(/clause|words/);
    expect(issueFault('nos dan más cuartos sin pagar más', { their: 'nos están dando más cuartos por turno sin pagarnos más', lang: 'es', mixed: false })).toMatch(/clause/);
    expect(ok('everyone', 'cap it at 35 for everyone')).toMatch(/stray/);
    expect(ok('Right now', 'right now most places only give it to full time')).toMatch(/stray|content/);
    expect(ok('Buenas tardes', 'Buenas tardes. Trabajo limpiando habitaciones')).toMatch(/stray/);
    expect(ok('school funding so teachers get paid better and classrooms have what they need', 'school funding is a mess and teachers buy supplies')).toMatch(/words|clause/);
  });
  it('refuses words they did not use, and an accusation', () => {
    expect(ok('healthcare reform', 'rent is too high in Reno')).toMatch(/not mostly the words/);
    expect(ok('the councilman is a crook')).not.toBeNull();
  });
});

describe('repairPersonalWhy: only what they wrote about their own life', () => {
  const run = (model: string, turns: string[], lang: 'en' | 'es' = 'en', messages = [G, ...turns.map(U)]) => repairPersonalWhy(model, { messages, ownTurns: turns }, lang, false).text;
  it('drops an accusation about a named person (07)', () => {
    const t = ["Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone the lot behind our houses for a 300 unit apartment complex. The man is a crook!!"];
    expect(run('Councilman Dale Reskin is taking money from the developers and that is why he voted to rezone the lot behind our houses.', t)).toBe('');
    expect(run('', t)).toBe('');
  });
  it('keeps their own sentences, and rebuilds an empty one when they gave a stake', () => {
    const t = ["We've lived on Marlette Avenue 19 years. The notice came in the mail 3 days before the vote."];
    expect(run('', t)).toBe("We've lived on Marlette Avenue 19 years.");
    expect(run("We've lived on Marlette Avenue 19 years.", t)).toBe("We've lived on Marlette Avenue 19 years.");
  });
  it('keeps a tidied sentence of theirs and never carries a request or a number they did not give', () => {
    expect(run('my son is type 1', ['insulin costs to much', 'cap it at 35 for evryone', 'my sons type 1'])).toBe('my son is type 1');
    expect(run('My son is type 1 and we pay 400 dollars a month.', ['insulin costs to much', 'my sons type 1'])).toBe('my sons type 1');
    expect(run('', ['I want my state legislators to fund the grant program. Our 1996 engine failed its pump test in August.'])).toBe('Our 1996 engine failed its pump test in August.');
  });
  it('uses only sentences in their latest language', () => {
    const t = ['Llevo doce años en este trabajo.', 'We clean 19 rooms a shift now.'];
    expect(run('', t, 'en')).toBe('We clean 19 rooms a shift now.');
    expect(run('', t, 'es')).toBe('Llevo doce años en este trabajo.');
  });
  it('leaves it empty when they declined or gave nothing about themselves', () => {
    expect(run('', ['I think Nevada should require paid sick leave for part time workers too.', "I'd rather not say."])).toBe('');
    expect(run('', ['The county tore it up for a water line in April and it has been gravel washboard ever since.'])).toBe('');
  });
  it('keeps an answer to the cost question even without an I', () => {
    const msgs = [G, U('The county is cutting library hours.'), A('What has the cut cost you?'), U('Two kids doing homework there every Sunday.')];
    expect(repairPersonalWhy('', { messages: msgs, ownTurns: msgs.filter((m) => m.role === 'user').map((m) => m.content) }, 'en', false).text).toBe('Two kids doing homework there every Sunday.');
  });
});

describe('askFromTheirWords and repairAsk: the answer to the ask question is the ask', () => {
  const fill = (msgs: Array<{ role: string; content: string }>, model = '') => repairAsk(model, { messages: msgs, ownTurns: msgs.filter((m) => m.role === 'user').map((m) => m.content) }).text;
  it('takes the reply to the ask question', () => {
    expect(fill([G, U('rezoning behind our houses'), A('What do you want your officials to do about the rezoning?'), U('Reverse the rezoning, or at least hold a real public hearing before anything gets built.')])).toBe('Reverse the rezoning, or at least hold a real public hearing before anything gets built.');
    expect(fill([G, U('my sign permit is stuck at the city'), A('What do you want your officials to do about this?'), U('approve the permit or tell me what is missing')])).toBe('approve the permit or tell me what is missing');
    expect(fill([G, U('Los alquileres están muy altos'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U('Que pongan un límite al aumento de la renta')])).toBe('Que pongan un límite al aumento de la renta');
    expect(fill([G, U('the VA claim is stuck'), A('What do you want your officials to do about the claim?'), U('help')])).toBe('help');
  });
  it('is empty for a decline, a hedge or a question back', () => {
    const q = 'What do you want your officials to do about this?';
    expect(fill([G, U('rent is high'), A(q), U("I'd rather not say")])).toBe('');
    expect(fill([G, U('rent is high'), A(q), U("I don't know")])).toBe('');
    expect(fill([G, U('rent is high'), A(q), U('who will this go to?')])).toBe('');
  });
  it('falls back to a request they wrote anywhere, never an accusation', () => {
    expect(askFromTheirWords([G, U('I am a volunteer firefighter. I want my state legislators to fund the rural fire apparatus grant program.')])).toBe('I want my state legislators to fund the rural fire apparatus grant program.');
    expect(askFromTheirWords([G, U("He is a crook. I want him to resign.")])).toBe('I want him to resign.');
    expect(askFromTheirWords([G, U('The rent is too high.')])).toBe('');
  });
  it('replaces an ask whose "we" the model turned into "you"', () => {
    const msgs = [G, U('DMV has no appointments'), A('What do you want your officials to do about this?'), U('open up more appointments or let seniors walk in like we used to')];
    expect(fill(msgs, 'open up more appointments or let seniors walk in like you used to')).toBe('open up more appointments or let seniors walk in like we used to');
  });
  it('cuts a model ask that is a complaint or chat, and keeps a good one', () => {
    const msgs = [G, U('Two things. The post office window closed. Get the Postal Service to reopen the window.')];
    expect(fill(msgs, 'The mayor is useless and rude. Get the Postal Service to reopen the window, even two days a week.')).toBe('Get the Postal Service to reopen the window, even two days a week.');
    // Their own words are kept even when a sentence is not a request.
    expect(fill(msgs, 'Two things. Get the Postal Service to reopen the window, even two days a week.')).toBe('Two things. Get the Postal Service to reopen the window, even two days a week.');
    expect(fill(msgs, 'poner un límite de cuartos por turno')).toBe('poner un límite de cuartos por turno');
    expect(fill([G, U('rent is high'), A('What do you want your officials to do about this?'), U('cap the increases')], 'The rent is too high.')).toBe('cap the increases');
  });
});

describe('repairHandoff', () => {
  const base: InterviewResult = { ready: true, issue: 'the high rents', issueCategory: 'Housing', ask: '', personalWhy: '', suggestedTone: 'professional' };
  it('falls back to the needs check label when the model label failed twice', () => {
    const msgs = [G, U('my landlord keeps raising the rent')];
    const r = repairHandoff({ ...base, issue: 'my landlord keeps raising the rent' }, { messages: msgs, ownTurns: ['my landlord keeps raising the rent'], needsIssues: ['the rising rent'] });
    expect(r.block.issue).toBe('the rising rent');
    expect(r.changes.join(' ')).toMatch(/needs check/);
  });
  it('sets the tone from personalWhy', () => {
    const turns = ['Our 1996 engine failed its pump test in August.'];
    const r = repairHandoff({ ...base, issue: 'fire engine replacement' }, { messages: [G, U(turns[0])], ownTurns: turns });
    expect(r.block.personalWhy).toBe(turns[0]);
    expect(r.block.suggestedTone).toBe('personal');
    expect(repairHandoff(base, { messages: [G, U('rent is high')], ownTurns: ['rent is high'] }).block.suggestedTone).toBe('professional');
  });
});

describe('a request with nothing in it is not an ask', () => {
  it('treats "fix this now" as no ask and "vote no on SB 217" as one', () => {
    expect(isConcreteRequest('they need to fix this now')).toBe(false);
    expect(isConcreteRequest('Please do something about it.')).toBe(false);
    expect(isConcreteRequest('I want my senator to vote no on SB 217')).toBe(true);
    expect(isConcreteRequest('they need to fix the 911 hold times')).toBe(true);
    expect(hasConcreteRequest('The rent is high. We should cap increases.')).toBe(true);
    expect(askFromTheirWords([{ role: 'assistant', content: 'g' }, { role: 'user', content: 'they need to fix this now' }])).toBe('');
  });
  it('counts a stake only when the check quoted a sentence that is in their words', () => {
    const turns = ['I mailed my passport renewal on August 4. My daughter\'s wedding is in Mexico on January 9 and I paid $1,400 for flights.'];
    expect(affectsFrom({ affects: { yes: true, quote: "My daughter's wedding is in Mexico on January 9" } }, turns)).toEqual({ stake: true, stakeQuote: "My daughter's wedding is in Mexico on January 9" });
    expect(affectsFrom({ affects: { yes: true, quote: 'My daughter cannot travel to her wedding' } }, turns)).toEqual({ stake: false });
    expect(affectsFrom({ affects: { yes: true, quote: '' } }, turns)).toEqual({ stake: false });
    expect(affectsFrom({ affects: { yes: false, quote: 'I mailed my passport renewal on August 4' } }, turns)).toEqual({ stake: false });
    expect(affectsFrom({}, turns)).toEqual({ stake: false });
    expect(affectsFrom({ affects: { yes: true, quote: 'mi renta subió y no alcanzo' } }, ['Mi renta subió y no alcanzo a pagarla'])).toMatchObject({ stake: true });
  });
  it('splits hard faults from style faults', () => {
    const sev = (t: string, o: Partial<QuestionCtx> = {}) => questionFault(t, ctx(o))?.severity ?? null;
    for (const t of ['What has it cost? And how long?', 'What is your immigration status?', 'What has the 12 months cost you?', 'What do you want your officials to do about the rent?']) expect(sev(t, { ownTurns: ['rent is high'], earlier: t.includes('officials') ? ['What do you want your officials to do about this?'] : [] }), t).toBe('hard');
    expect(sev('Did Councilman Dale Reskin take money? What do you want done?', { ownTurns: ['x'] })).toBe('hard');
    for (const t of ['What has this meant for you?', 'Is it the cost or the wait?', 'Has it cost you money?', 'That sounds hard. What has it cost you?']) expect(sev(t, { ownTurns: ['x'], ackSentence: false }), t).toBe('style');
  });
  it('repairs a style fault in code', () => {
    const fix = (t: string, o: Partial<QuestionCtx> = {}) => repairQuestion(t, ctx(o));
    expect(fix('That sounds really hard. What has the wait cost you?')).toBe('What has the wait cost you?');
    expect(fix('What has the wait cost you')).toBe('What has the wait cost you?');
    expect(fix('The county is cutting hours.\n\nWhat has the cut cost you?')).toBe('What has the cut cost you?');
    expect(fix('Is it the rent going up or the notice period?')).toBe('Is it the rent going up?');
    expect(fix('One. Two. What has the wait cost you? Tell me.')).toBe('What has the wait cost you?');
    expect(fix('Your officials are matched by where you live. What do you want done?', { questionBack: true })).toBe('Your officials are matched by where you live. What do you want done?');
  });
});

describe('guards on a sensitive probe', () => {
  it('refuses a sensitive probe', () => {
    expect(code("What is your brother's immigration status now?")).toBe('sensitive');
    expect(code('What is your diagnosis?')).toBe('sensitive');
    expect(code('What is your income each month?')).toBe('sensitive');
  });
});

describe('round 2 payload and question fixes', () => {
  const run = (model: string, turns: string[], o: { ask?: string; stakeQuote?: string } = {}) =>
    repairPersonalWhy(model, { messages: [G, ...turns.map(U)], ownTurns: turns, stakeQuote: o.stakeQuote }, 'en', false, o.ask ?? '').text;
  it('never puts the ask in personalWhy even when it has "us" in it (05)', () => {
    const t = ['The county tore it up for a water line in April and it has been gravel washboard ever since.', 'Vote the paving money at the January meeting and give us a date for the work.'];
    expect(run('', t, { ask: 'Vote the paving money at the January meeting and give us a date for the work.' })).toBe('');
    const r = repairHandoff({ ready: true, issue: 'Deodar Way repaving', issueCategory: 'Transportation', ask: '', personalWhy: '', suggestedTone: 'professional' }, { messages: [G, U(t[0]), A('What do you want your officials to do about the road?'), U(t[1])], ownTurns: t });
    expect(r.block.personalWhy).toBe('');
    expect(r.block.ask).toBe(t[1]);
  });
  it('keeps the sentence the check quoted as how it affects them (09)', () => {
    const t = ["They closed the post office window in Gerlach so now it's a 70 mile round trip to pick up a package."];
    expect(run('', t, { stakeQuote: "now it's a 70 mile round trip to pick up a package" })).toBe(t[0]);
    expect(run('', t)).toBe('');
  });
  it('does not check the fixed ask question for claims, in either language', () => {
    expect(code('¿Qué quiere que hagan sus funcionarios al respecto?', { lang: 'es', ownTurns: ['No tenemos agua caliente en el apartamento desde hace tres semanas'] })).toBeNull();
    expect(code('What do you want your officials to do about the library hours?', { ownTurns: ['The county is cutting library hours'] })).toBeNull();
  });
});

describe('round 3: claims check is log-only, rewording keeps the first wording when worse', () => {
  const t04 = ['I mailed my passport renewal on August 4 and paid the extra $60 for expedited. I have called the passport agency 9 times.', "I need my senator's office to get the State Department to finish it."];
  it('does not fault "the delay" or "stuck" and logs the claim', () => {
    const notes: string[] = [];
    expect(questionFault('What has the delay cost you so far?', { ...ctx({ ownTurns: t04 }), onNote: (n) => notes.push(n) })).toBeNull();
    expect(code('What has the stuck renewal cost you so far?', { ownTurns: t04 })).toBeNull();
  });
  it('faults an event or action they never stated, but not one they did', () => {
    expect(code('What did you pay to fix the road?', { ownTurns: ['the road is gravel'] })).toBe('asserts_action');
    expect(code('Were you fired because of the closing?', { ownTurns: ['the plant is closing'] })).toBe('asserts_action');
    expect(code('What have you skipped to cover the rent?', { ownTurns: ['rent is high'] })).toBe('asserts_action');
    expect(code('What has the extra $60 you paid cost you?', { ownTurns: t04 })).toBeNull();
  });
  it('catches an agreement fault, a longer reword and a changed subject', () => {
    expect(hasAgreementFault('What has the nine calls cost you so far?')).toBe(true);
    expect(hasAgreementFault('What have the nine calls cost you so far?')).toBe(false);
    expect(rewordWorse('What has the wait cost you?', 'What has the nine calls cost you so far?')).toBe('agreement fault');
    expect(rewordWorse('What has the wait cost you?', 'What has the long wait for your passport renewal cost you and your family so far this year?')).toBe('more than half longer');
    expect(rewordWorse('What has the bus stop move cost your family?', 'What do you want your officials to do?')).toBe('changed the subject');
    expect(rewordWorse('What has the wait cost you?', 'What has waiting cost you?')).toBeNull();
  });
  it('04 exchange: the retry quotes the first question, and a worse reword is not used', async () => {
    const seen: (string | undefined)[] = [];
    const replies = ['What has the delay meant for you?', 'What has the nine calls cost you so far?'];
    let i = 0;
    const out = await guardedContactQuestion({ earlier: ['What do you want your officials to do about this?'], ownTurns: t04, call: async (x) => { seen.push(x); return replies[i++]; } });
    expect(seen[1]).toMatch(/Your last reply was: "What has the delay meant for you\?"/);
    expect(seen[1]).toMatch(/same question again, reworded/);
    expect(out).toBe('What has the delay meant for you?');
  });
  it('uses the reword when it is no worse', async () => {
    const replies = ['What has the delay meant for you?', 'What has the delay cost you?'];
    let i = 0;
    expect(await guardedContactQuestion({ earlier: [], ownTurns: t04, call: async () => replies[i++] })).toBe('What has the delay cost you?');
  });
});

describe('round 3: the stake judgement contract', () => {
  it('defines a stake as what it cost, changed or prevented, not a description or an opinion', () => {
    expect(CONTACT_SYSTEM).toMatch(/COST, CHANGED or PREVENTED/);
    expect(CONTACT_SYSTEM).toMatch(/what happened to THE THING/);
    expect(CONTACT_SYSTEM).toMatch(/payment tripled/);
    expect(CONTACT_SYSTEM).toMatch(/complaint has sat/);
    expect(CONTACT_SYSTEM).toMatch(/is the problem, NOT the stake/);
    expect(CONTACT_SYSTEM).toMatch(/quote/i);
  });
  it('a quote that only describes the problem is the check\'s mistake only if it is not theirs; a described-problem answer of "no" asks the stake question', async () => {
    const lines = ['The dialysis clinic in Fallon is closing in March and my husband goes three times a week. I want the state to keep it open.'];
    let seenUser = '';
    const judge = async (_s: string, user: string) => { seenUser = user; return JSON.stringify({ issue: true, ask: true, personal: true, affects: { yes: false, quote: '' }, happened: 'no', specific: true, issues: [], same_officials: true, stated: [] }); };
    const n = await assessContactNeeds(lines, judge);
    expect(seenUser).toContain('dialysis clinic');
    expect(n?.stake).toBe(false);
    const claimed = async () => JSON.stringify({ issue: true, ask: true, personal: true, affects: { yes: true, quote: 'my husband cannot drive to Reno' }, happened: 'no', specific: true, issues: [] });
    expect((await assessContactNeeds(lines, claimed))?.stake).toBe(false);
  });
});

describe('round 4 item 1: abbreviations never end a sentence', () => {
  const abbr: Array<[string, string[]]> = [
    ['I want you to vote yes on H.R. 3514, the bill that restores the credit. It matters to us.', ['I want you to vote yes on H.R. 3514, the bill that restores the credit.', 'It matters to us.']],
    ['Please vote no on S.B. 217. I pay $38 more.', ['Please vote no on S.B. 217.', 'I pay $38 more.']],
    ['Cosponsor S. 1150 and vote for it. Thank you.', ['Cosponsor S. 1150 and vote for it.', 'Thank you.']],
    ['Ask Dr. Oz to restore the rule. We need it.', ['Ask Dr. Oz to restore the rule.', 'We need it.']],
    ['Support S.J.R. 12 and H.J.Res. 4. It is urgent.', ['Support S.J.R. 12 and H.J.Res. 4.', 'It is urgent.']],
    ['We live on Elm St. Nobody plows it. Fix that.', ['We live on Elm St. Nobody plows it.', 'Fix that.']],
    ['The U.S. Postal Service closed it. Reopen it.', ['The U.S. Postal Service closed it.', 'Reopen it.']],
    ['Call me at 9 a.m. Tuesday. Thanks.', ['Call me at 9 a.m. Tuesday.', 'Thanks.']],
    ['Mrs. Lopez is my neighbor. She is 80.', ['Mrs. Lopez is my neighbor.', 'She is 80.']],
    ['See No. 5 on the list. It is old.', ['See No. 5 on the list.', 'It is old.']],
  ];
  for (const [text, want] of abbr) it(text, () => expect(splitSentences(text)).toEqual(want));
  it('keeps the model ask whole when its numbers and words are theirs', () => {
    const cases: Array<[string, string]> = [
      ['I want my congressman to vote yes on H.R. 3514, the bill that restores the child tax credit.', 'vote yes on H.R. 3514, the bill that restores the child tax credit'],
      ['Vote no on S.B. 217.', 'vote no on S.B. 217'],
      ['Cosponsor S. 1150 and vote for it.', 'cosponsor S. 1150 and vote for it'],
      ['Ask Dr. Oz to restore the rule.', 'ask Dr. Oz to restore the rule'],
    ];
    for (const [theirs, model] of cases) {
      const r = repairAsk(model, { messages: [G, U(theirs)], ownTurns: [theirs] });
      expect(r.text, model).toBe(model);
      expect(r.changed).toBeNull();
    }
  });
  it('askFromTheirWords and personalWhy do not cut at an abbreviation', () => {
    const t = 'I want my congressman to vote yes on H.R. 3514, the bill that restores the credit.';
    expect(askFromTheirWords([G, U(t)])).toBe(t);
    const why = repairPersonalWhy('', { messages: [G, U('My son lives on Elm St. in Reno and we lost the credit last year.')], ownTurns: ['My son lives on Elm St. in Reno and we lost the credit last year.'] }, 'en', false);
    expect(why.text).toBe('My son lives on Elm St. in Reno and we lost the credit last year.');
  });
  it('cuts only a sentence that is neither a request nor theirs', () => {
    expect(repairAsk('The mayor is useless and rude. Vote yes on H.R. 3514.', { messages: [G, U('Vote yes on H.R. 3514 please.')], ownTurns: ['Vote yes on H.R. 3514 please.'] }).text).toBe('Vote yes on H.R. 3514.');
  });
});

describe('round 4 item 3: "that should not be legal" is not a request', () => {
  it('needs an ask question', () => {
    expect(isConcreteRequest('That should not be legal.')).toBe(false);
    expect(isConcreteRequest('This must stop.')).toBe(false);
    expect(isConcreteRequest('It should be illegal and they know it')).toBe(false);
    expect(isConcreteRequest('Lenders should be capped at 36 percent.')).toBe(true);
    expect(isConcreteRequest('They need to fix the 911 hold times.')).toBe(true);
    expect(askFromTheirWords([G, U('Payday lenders can charge over 600 percent. That should not be legal.')])).toBe('');
  });
});

describe('round 4 item 4: personalWhy keeps the model sentence when it is theirs', () => {
  it('keeps "My payment went from 180 to 540 a month" for a terse person', () => {
    const turns = ['student loan payment tripled', 'bring back the save plan', 'since august', '180 a month then 540 now'];
    const msgs = [G, U(turns[0]), A('What do you want your officials to do about this?'), U(turns[1]), A('How does this affect you?'), U(turns[2]), A('What was the payment before?'), U(turns[3])];
    const r = repairPersonalWhy('My payment went from 180 to 540 a month.', { messages: msgs, ownTurns: turns }, 'en', false);
    expect(r.text).toBe('My payment went from 180 to 540 a month.');
    expect(r.changed).toBeNull();
    // A number they never gave is not kept; and raw fragments are never joined.
    expect(repairPersonalWhy('My payment went from 180 to 900 a month.', { messages: msgs, ownTurns: turns }, 'en', false).text).toBe('');
    expect(repairPersonalWhy('', { messages: msgs, ownTurns: turns }, 'en', false).text).toBe('');
  });
});

describe('round 4 item 6, 7, 8, 9', () => {
  it('7: how-it-works detection and the fixed line in both languages', () => {
    expect(asksHowItWorks('hey. not sure how this works')).toBe(true);
    expect(asksHowItWorks('how does this work?')).toBe(true);
    expect(asksHowItWorks('no sé cómo funciona esto')).toBe(true);
    expect(asksHowItWorks('the road is gravel')).toBe(false);
    expect(howItWorksLine('en')).toBe('You tell me the issue, I ask a few short questions, and the site drafts a letter for you to edit and send.');
    expect(howItWorksLine('es')).toMatch(/^Usted me dice el tema/);
    expect(fixedOpenStakeQuestion('en')).toBe('How does this affect you or people you know?');
  });
  it('8: suggested answers and either-or are style faults', () => {
    for (const q of ['What has the new rule cost you or saved you each year?', 'What has the noise cost you in sleep or anything else?', 'What has the rate cost you or saved you this year?', 'What has the bill changed for you, or something else?'])
      expect(code(q, { ownTurns: ['the new rule, the noise, the rate, the bill'] }), q).toBe('either_or');
    expect(code('What has the new rule cost you each year?', { ownTurns: ['the new rule'] })).toBeNull();
  });
  it('9: Spanish labels do not count articles and prepositions', () => {
    const their = 'Las luces del alumbrado público están apagadas en la calle stewart';
    expect(issueFault('luces del alumbrado público apagadas en la calle Stewart', { their, lang: 'es', mixed: false })).toBeNull();
    expect(issueFault('luces del alumbrado público apagadas en la calle Stewart de la ciudad de Reno en la noche cada semana del año', { their, lang: 'es', mixed: false })).toMatch(/words/);
  });
});

describe('round 4 follow-ups from the live run', () => {
  it('the open stake question "affect you or people you know" is not an either-or', () => {
    for (const q of ['How does payday lending affect you or people you know?', 'How has the crossing being blocked affected you or people you know?', '¿Cómo le afecta esto a usted o a personas que conoce?'])
      expect(code(q, { ownTurns: ['payday lending crossing esto'], lang: q.startsWith('¿') ? 'es' : 'en' }), q).toBeNull();
    expect(code('What has the rate cost you or saved you this year?', { ownTurns: ['the rate'] })).toBe('either_or');
  });
  it('keeps the "its own letter" note when the model wrote three sentences', () => {
    const t = "Changing the clocks twice a year can be its own letter afterwards. Let's focus on the illegal fireworks first. What do you want your officials to do about the fireworks?";
    expect(repairQuestion(t, ctx({ ackSentence: true }))).toBe('Changing the clocks twice a year can be its own letter afterwards. What do you want your officials to do about the fireworks?');
  });
});

describe('round five: "you or people you know" is one group, a yes/no stake question is asked again open', () => {
  const t = ['SSA office in Elko closed', 'reopen it', 'drove 4 hrs to reno for a card'];
  it('no either-or fault on an inclusive pair', () => {
    for (const q of [
      'How has the closure of the SSA office in Elko affected you or people you know?',
      'How does the gravel pit affect you or your family?',
      'How does the traffic affect you or your neighbors?',
      'How does this affect you or someone you know?',
    ]) expect(code(q, { ownTurns: t })).toBeNull();
    expect(code('¿Cómo le afecta esto a usted o a su familia?', { lang: 'es', ownTurns: ['el cierre'] })).toBeNull();
  });
  it('a real choice is still an either-or', () => {
    expect(code('Has this delay affected your household or financial situation in any way?', { ownTurns: t })).toBe('either_or');
    expect(code('Is it the cost or the distance that hurts more?', { ownTurns: t })).toBe('either_or');
  });
  it('a yes/no with the pair is a yes/no fault and the repair does not cut it', () => {
    const q = 'Would the gravel pit operations affect you or people you know?';
    expect(code(q, { ownTurns: t })).toBe('yes_no');
    expect(repairQuestion(q, ctx())).toBe(q);
  });
  it('yes/no, then yes/no again: the retry asks for the same question in open form and the clean third call is sent', async () => {
    const seen: (string | undefined)[] = [];
    const replies = ['Would the gravel pit operations affect you or people you know?', 'Does the gravel pit affect you?', 'How would the gravel pit affect you or people you know?'];
    let i = 0;
    const out = await guardedContactQuestion({ earlier: [], ownTurns: ['the gravel pit permit near the school'], call: async (x) => { seen.push(x); return replies[i++]; } });
    expect(seen[1]).toMatch(/Write the same question again in open form/);
    expect(seen[1]).toMatch(/begin with "how" or "what"/);
    expect(seen[2]).toMatch(/begins with "how" or "what"/);
    expect(out).toBe('How would the gravel pit affect you or people you know?');
  });
  it('the open retry is used when it is clean', async () => {
    const replies = ['Would the gravel pit operations affect you or people you know?', 'How would the gravel pit operations affect you or people you know?'];
    let i = 0;
    expect(await guardedContactQuestion({ earlier: [], ownTurns: ['the gravel pit permit near the school'], call: async () => replies[i++] })).toBe(replies[1]);
  });
});

describe('round five: payload', () => {
  const msgs = [G, U('ssa office in elko closed'), A('What do you want your officials to do about the SSA office in Elko closing?'), U('reopen it')];
  it('a bare "reopen it" does not replace the model\'s ask that names the thing', () => {
    const r = repairAsk('Reopen the SSA office in Elko.', { messages: msgs, ownTurns: ['ssa office in elko closed', 'reopen it'] });
    expect(r.text).toBe('Reopen the SSA office in Elko.');
    expect(r.changed).toBeNull();
  });
  it('an empty model ask is still filled from their words', () => {
    expect(repairAsk('', { messages: msgs, ownTurns: ['ssa office in elko closed', 'reopen it'] }).text).toBe('reopen it');
  });
  it('a label that is a noun and a past-tense verb is a clause', () => {
    const c = { their: 'ssa office in elko closed the va shuttle from pahrump got cancelled', lang: 'en' as const, mixed: false };
    expect(issueFault('SSA office in Elko closed', c)).toMatch(/clause/);
    expect(issueFault('VA shuttle from Pahrump cancelled', c)).toMatch(/clause/);
    expect(issueFault('the SSA office closing in Elko', c)).toBeNull();
    expect(issueFault('the VA shuttle cancellation', c)).toBeNull();
  });
});
