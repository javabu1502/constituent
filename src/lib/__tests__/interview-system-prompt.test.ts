import { describe, it, expect } from 'vitest';
import {
  buildInterviewSystemPrompt,
  interviewIsFinalTurn,
  interviewTurnDirective,
  planInterviewReply,
  interviewDecision,
  INTERVIEW_HANDOFF_PREFILL,
  INTERVIEW_MAX_FOLLOW_UPS,
  handoffAllowed,
} from '../interview-system-prompt';
import { tryParseInterviewResult } from '../interview-handoff';
import { guardedContactQuestion, stripSkipSuffix, repeatsEarlier, stripDashes, isCompound, templatedQuestion } from '../contact-guide-reply';
import { questionIntent, SAY_LINES, hasRequest, hasFirstPersonSituation } from '../guide-questions';
import { classifyAnswer } from '../answer-kind';
import { assessContactNeeds, questionAlreadyAnswered } from '../contact-guide-needs';

/**
 * The /contact interview asks at most two follow-up questions after the
 * person's first message. The server counts the turns and forces the
 * hand-off on the turn after that; the prompt asking the model to stop was
 * not enough on its own.
 */

const GREETING = { role: 'assistant', content: 'Hi. To start: what is on your mind?' };
const convo = (...userTurns: string[]) => {
  const out: { role: string; content: string }[] = [GREETING];
  userTurns.forEach((u, i) => {
    out.push({ role: 'user', content: u });
    if (i < userTurns.length - 1) out.push({ role: 'assistant', content: 'A question?' });
  });
  return out;
};

const X = { specific: false, issues: [] as string[], sameOfficials: true, stated: [] as string[] };
const ALL = { issue: true, ask: true, personal: true, ...X, specific: true };
const NO_REASON = { issue: true, ask: true, personal: false, ...X };
const ISSUE_ONLY = { issue: true, ask: false, personal: false, ...X };
const LONG = 'My rent went up 300 dollars in January and I work two jobs already, my kids share a room and I have started skipping my own meals so they can eat. I want my representatives to cap how much a landlord can raise rent in one year, because families like mine are one bad month from losing the apartment.';

describe('the turn budget', () => {
  it('is four follow-up questions', () => {
    expect(INTERVIEW_MAX_FOLLOW_UPS).toBe(4);
    expect(interviewIsFinalTurn(4)).toBe(false);
    expect(interviewIsFinalTurn(5)).toBe(true);
  });

  it('treats a zero or negative count as the first turn', () => {
    expect(interviewTurnDirective(0)).toBe(interviewTurnDirective(1));
  });
});

describe('interviewDecision', () => {
  it('never hands off a one-liner: asks for the ask', () => {
    const d = interviewDecision(convo('rent is too high'), ISSUE_ONLY);
    expect(d).toMatchObject({ mode: 'ask', missing: 'ask' });
  });
  it('asks for the personal reason when issue and ask are in hand', () => {
    expect(interviewDecision(convo('I want rent increases capped'), NO_REASON)).toMatchObject({ mode: 'ask', missing: 'personal' });
  });
  it('asks for one specific when the reason names none, and hands off when it names one', () => {
    expect(interviewDecision(convo('Cap rent increases, my rent went up a lot'), { ...ALL, specific: false })).toMatchObject({ mode: 'ask', missing: 'detail' });
    expect(interviewDecision(convo('Cap rent increases, because my rent went up 20 percent this year and I cannot keep up'), ALL)).toMatchObject({ mode: 'handoff', reason: 'complete' });
  });
  it('hands off a long first message that has everything', () => {
    expect(interviewDecision(convo(LONG), ALL)).toMatchObject({ mode: 'handoff', reason: 'complete' });
  });
  it('hands off on "just write it" when issue and ask are in hand', () => {
    expect(interviewDecision(convo('Cap rent increases', 'just write it'), { ...NO_REASON })).toMatchObject({ mode: 'handoff', reason: 'declined' });
  });
  it('still asks for a missing ask after "just write it", then hands off once it is answered', () => {
    expect(interviewDecision(convo('rent is too high', 'just write it'), ISSUE_ONLY)).toMatchObject({ mode: 'ask', missing: 'ask' });
    const asked = [GREETING, { role: 'user', content: 'rent is too high' }, { role: 'assistant', content: 'What do you want your officials to do about rent?' }, { role: 'user', content: 'just write it' }, { role: 'assistant', content: 'What do you want your officials to do about rent?' }, { role: 'user', content: 'ok whatever about rent' }];
    expect(interviewDecision(asked, ISSUE_ONLY).mode).toBe('handoff');
  });
  it('respects a decline of the personal question at once', () => {
    const msgs = [GREETING, { role: 'user', content: 'I want rent increases capped by the legislature this year' }, { role: 'assistant', content: 'What has the rent going up meant for you?' }, { role: 'user', content: 'I’d rather not say' }];
    expect(interviewDecision(msgs, NO_REASON)).toMatchObject({ mode: 'handoff', reason: 'declined' });
  });
  it('never re-asks the ask after it was declined, and asks the personal piece next', () => {
    const msgs = [GREETING, { role: 'user', content: 'rent is too high where I live in Reno' }, { role: 'assistant', content: 'What do you want your officials to do about rent?' }, { role: 'user', content: 'rather not say' }];
    expect(interviewDecision(msgs, ISSUE_ONLY)).toMatchObject({ mode: 'ask', missing: 'personal' });
  });
  it('ends the questions after two declines', () => {
    expect(interviewDecision(convo('rent is too high', 'rather not say', 'skip'), ISSUE_ONLY)).toMatchObject({ mode: 'handoff', reason: 'declines' });
  });
  it('hands off when the budget is spent, however little was said', () => {
    expect(interviewDecision(convo('a', 'b', 'c', 'd', 'e'), ISSUE_ONLY)).toMatchObject({ mode: 'handoff', reason: 'budget' });
  });
  it('treats every unasked piece as not asked when the check is unavailable', () => {
    expect(interviewDecision(convo('rent is too high'), null)).toMatchObject({ mode: 'ask', missing: 'issue' });
    expect(interviewDecision(convo(LONG), null)).toMatchObject({ mode: 'ask', missing: 'issue' });
    expect(interviewDecision(convo('just write it'), null)).toMatchObject({ mode: 'say', say: 'topic_question' });
  });
  it('does not count the server\'s own topic question as the one different question', () => {
    expect(interviewDecision(convo('just write it', 'my landlord keeps raising the rent'), { ...ISSUE_ONLY })).toMatchObject({ mode: 'ask', missing: 'ask' });
  });
  it('treats a change request after a hand-off as a hand-off', () => {
    const msgs = [GREETING, { role: 'user', content: 'x' }, { role: 'assistant', content: '```json\n{"ready": true}\n```' }, { role: 'user', content: 'say statewide' }];
    expect(interviewDecision(msgs, ISSUE_ONLY)).toMatchObject({ mode: 'handoff', reason: 'revising' });
  });
});

describe('nothing to write about', () => {
  it('asks once what to write about, then says a few words is all that is needed, never handing off empty', () => {
    expect(interviewDecision(convo('just write it'), null)).toMatchObject({ mode: 'say', say: 'topic_question' });
    expect(interviewDecision(convo('just write it', 'just write it'), null).mode).toBe('say');
    expect(interviewDecision(convo('just write it', 'just write it', 'just write it', 'just write it'), null).mode).toBe('say');
  });
  it('the panel refuses a hand-off with no issue', () => {
    expect(tryParseInterviewResult('```json\n{"ready": true, "issue": "", "ask": ""}\n```')).toBeNull();
  });
});

describe('two issues', () => {
  const two = { issue: true, ask: false, personal: false, specific: false, issues: ['school funding', 'the price of gas'], sameOfficials: false, stated: [] as string[] };
  it('takes the first issue and says once the other can be its own letter', () => {
    const d = interviewDecision(convo('school funding and the price of gas'), two);
    expect(d).toMatchObject({ mode: 'ask', focus: 'school funding', sayOther: true });
    const text = interviewTurnDirective(1, d);
    expect(text).toMatch(/"school funding" only/);
    expect(text).toMatch(/"the price of gas" \(not "school funding"\) can be its own letter/);
    expect(text).toMatch(/Which one would you like to write about first/);
  });
  it('does not say it twice', () => {
    const msgs = [...convo('school funding and the price of gas'), { role: 'assistant', content: 'The gas prices can be its own letter afterwards. What do you want done about school funding?' }, { role: 'user', content: 'fund it more' }];
    expect(interviewDecision(msgs, two).sayOther).toBe(false);
  });
  it('keeps both when the same officials could act', () => {
    const d = interviewDecision(convo('rent and evictions'), { ...two, issues: ['rent', 'evictions'], sameOfficials: true });
    expect(d.focus).toBeUndefined();
  });
});

describe('the reply directive', () => {
  it('names what is missing and keeps the limits', () => {
    const d = interviewTurnDirective(1, { mode: 'ask', missing: 'ask', reason: 'asking' });
    expect(d).toMatch(/4 questions left/);
    expect(d).toMatch(/never ask which level of government/);
    expect(d).toMatch(/no choices/);
  });
  it('is the hand-off block when deciding to hand off', () => {
    expect(interviewTurnDirective(2, { mode: 'handoff', missing: null, reason: 'complete' })).toMatch(/entire reply is the hand-off JSON block/);
    expect(interviewTurnDirective(9)).toMatch(/no questions left/);
  });
});

describe('planInterviewReply', () => {
  it('leaves a question to the model and counts only the person', () => {
    const plan = planInterviewReply(convo('rent is too high'), ISSUE_ONLY);
    expect(plan.userTurns).toBe(1);
    expect(plan.prefill).toBeUndefined();
    expect(plan.systemPrompt).toContain(interviewTurnDirective(1, plan.decision));
  });

  it('forces the hand-off by seeding the reply when the decision is to hand off', () => {
    const plan = planInterviewReply(convo(LONG), ALL);
    expect(plan.prefill).toBe(INTERVIEW_HANDOFF_PREFILL);
    const spent = planInterviewReply(convo('a b c', 'b d e', 'c f g', 'd h i', 'e j k'), ISSUE_ONLY);
    expect(spent.prefill).toBe(INTERVIEW_HANDOFF_PREFILL);
    expect(spent.systemPrompt).toMatch(/Ask nothing/);
  });

  it('seeds a reply the production parser accepts once the model finishes it', () => {
    const finished = `${INTERVIEW_HANDOFF_PREFILL}\n  "issue": "rent",\n  "issueCategory": "Housing",\n  "ask": "cap rent increases",\n  "personalWhy": "",\n  "suggestedTone": "professional"\n}\n\`\`\``;
    expect(tryParseInterviewResult(finished)).toMatchObject({ ready: true, issue: 'rent', ask: 'cap rent increases' });
  });

  it('answers a change request after the summary with another hand-off, even inside the budget', () => {
    const msgs = [
      GREETING,
      { role: 'user', content: 'Cap rent increases. My rent went up 300 dollars.' },
      { role: 'assistant', content: '```json\n{"ready": true, "issue": "rent", "ask": "cap rent increases", "personalWhy": "My rent went up 300 dollars."}\n```' },
      { role: 'assistant', content: 'Tell me what to change.' },
      { role: 'user', content: 'say statewide' },
    ];
    const plan = planInterviewReply(msgs, ISSUE_ONLY);
    expect(plan.userTurns).toBe(2);
    expect(plan.prefill).toBe(INTERVIEW_HANDOFF_PREFILL);
    expect(plan.systemPrompt).toMatch(/want something changed/);
  });
});

describe('the prompt', () => {
  const p = buildInterviewSystemPrompt(1);

  it('has one word limit', () => {
    expect(p).toMatch(/one or two sentences/);
    expect(p).not.toMatch(/under 60 words/);
    expect(p).not.toMatch(/80 words/);
  });

  it('knows the greeting already asked what is on their mind', () => {
    expect(p).toMatch(/already been greeted and asked what is on their mind/);
    expect(p).toMatch(/do not ask that again/);
  });

  it('makes the personal question skippable with no pushback', () => {
    expect(p).toMatch(/never "You can skip this"/);
    expect(p).toMatch(/Accept it at once, do not comment on their choice and never ask for that piece again/);
    expect(p).toMatch(/Two declines end the questions/);
    expect(p).not.toMatch(/one concrete instance/);
  });

  it('does not write a prose summary or ask whether it looks right', () => {
    expect(p).toMatch(/Do not write a summary in prose and do not ask whether it looks right/);
    expect(p).not.toMatch(/Present a brief summary/);
  });

  it('stays neutral and introduces no bill', () => {
    expect(p).toMatch(/Never bring up a bill they did not mention/);
    expect(p).not.toMatch(/Some people ask their rep/);
    expect(p).not.toMatch(/mention the most relevant bill/);
  });

  it('answers in the language the person writes in', () => {
    expect(p).toMatch(/Reply in the language the person writes in/);
  });

  it('refuses dictated accusations against a named person', () => {
    expect(p).toMatch(/Never write an accusation of a crime/);
  });

  it('does not script the phrases it bans, or use dashes or bold', () => {
    expect(p).not.toMatch(/land harder|powerful on its own|Be warm/);
    expect(p).not.toMatch(/[—–]/);
    expect(p).not.toMatch(/\*\*/);
  });
});

describe('question intent and repeats', () => {
  it('treats the personal questions from the live runs as one question', () => {
    const qs = ['What has the rent going up meant for you?', 'What has this meant for you?', 'How has insulin pricing affected you or your family?', '¿Cómo le afecta esto a usted?', 'Is there anything about how this affects you that you want in the letter?'];
    for (const q of qs) expect(questionIntent(q)).toBe('personal');
    for (const q of qs.slice(1)) expect(repeatsEarlier(q, [qs[0]])).toBe(true);
  });
  it('classifies ask, topic and detail questions', () => {
    expect(questionIntent('What do you want your officials to do about rent?')).toBe('ask');
    expect(questionIntent('¿Qué quiere que hagan sus funcionarios al respecto?')).toBe('ask');
    expect(questionIntent('What do you want to write to your officials about?')).toBe('topic');
    expect(questionIntent('What specifically about school funding concerns you?')).toBe('topic');
    expect(questionIntent('How much did your rent go up, or over how long?')).toBe('detail');
    expect(questionIntent('¿Cuánto subió su alquiler?')).toBe('detail');
    expect(questionIntent('Fine.')).toBeNull();
  });
  it('does not call the topic question and the ask question a repeat', () => {
    expect(repeatsEarlier('What do you want your officials to do about this?', ['What do you want to write to your officials about?'])).toBe(false);
  });
  it('does not call different intents a repeat', () => {
    expect(repeatsEarlier('What has the rent going up meant for you?', ['What do you want your officials to do about rent?'])).toBe(false);
  });
  it('strips the skip suffix', () => {
    expect(stripSkipSuffix('What has this meant for you? You can skip this.')).toBe('What has this meant for you?');
  });
});

// Each of these reproduces a fault from the 2026-12-03 live run, from the transcript.
describe('faults from the live transcripts', () => {
  const g = { role: 'assistant', content: 'greeting' };
  const u = (c: string) => ({ role: 'user', content: c });
  const a = (c: string) => ({ role: 'assistant', content: c });
  const flagsMissingPersonal = { issue: true, ask: true, personal: false, specific: false, issues: ['rent'], sameOfficials: true, stated: [] as string[] };

  it('1. an answered personal question is closed even when the check says personal is missing', () => {
    const msgs = [g, u('rent is too high'), a('What do you want your officials to do about rent?'), u('pass rent control laws to limit increases'), a('What has the rent going up meant for you?'), u('Hard to afford basic needs like food and utilities.')];
    const d = interviewDecision(msgs, { ...flagsMissingPersonal, ask: false });
    expect(d.missing).not.toBe('personal');
    expect(d).toMatchObject({ mode: 'ask', missing: 'detail' });
  });
  it('1b. when the retry also repeats (a hard fault), the guard returns null (the route then hands off or sends the fixed question)', async () => {
    const earlier = ['What has the rent going up cost you?'];
    expect(await guardedContactQuestion({ earlier, call: async () => 'What has the rent cost you each month?' })).toBeNull();
    // A style fault alone is never null: the better wording is sent.
    expect(await guardedContactQuestion({ earlier: [], call: async () => 'What has this meant for you?' })).toBe('What has this meant for you?');
  });
  it('2. a declined personal piece is not asked again: hand off with issue and ask in hand', () => {
    const msgs = [g, u('I want my senators to support capping insulin prices at 35 dollars a month.'), a('How has insulin pricing affected you or your family?'), u('I would rather not say. But I know the current prices are way too high and people are rationing insulin because they cannot afford it.')];
    expect(classifyAnswer(msgs[3].content)).toBe('decline');
    expect(interviewDecision(msgs, { ...flagsMissingPersonal, issues: ['insulin'] })).toMatchObject({ mode: 'handoff', reason: 'declined' });
  });
  it('3. an answered ask is closed whatever the check says', () => {
    const msgs = [g, u('Los alquileres están muy altos y no puedo pagarlos.'), a('¿Qué quiere que hagan sus funcionarios al respecto?'), u('Quiero que limiten cuánto pueden subir los alquileres cada año'), a('¿Cómo le afecta a usted el alquiler alto?'), u('Pago más de la mitad de mi sueldo en renta cada mes.')];
    const d = interviewDecision(msgs, { issue: true, ask: false, personal: false, specific: false, issues: [], sameOfficials: true, stated: [] });
    expect(d.missing).not.toBe('ask');
    expect(repeatsEarlier('¿Qué quiere que hagan sus funcionarios al respecto?', msgs.filter((m) => m.role === 'assistant').map((m) => m.content).slice(1))).toBe(true);
  });
  it('4. facts already stated are named in the directive and the retry', async () => {
    const d = interviewDecision([g, u('My VA disability claim has been stuck for 14 months and nobody will tell me anything.')], { ...flagsMissingPersonal, ask: false, stated: ['stuck for 14 months'] });
    expect(interviewTurnDirective(1, d)).toMatch(/Facts already given, never ask for them: stuck for 14 months/);
    expect(interviewTurnDirective(1, d)).toMatch(/do not ask how long it has been/);
    const seen: (string | undefined)[] = [];
    await guardedContactQuestion({ earlier: ['What has the rent going up meant for you?'], facts: ['stuck for 14 months'], call: async (x) => { seen.push(x); return 'What has this meant for you?'; } });
    expect(seen[1]).toMatch(/banned shape/);
  });
  it('5. just-write-it: topic question, then once the few-words line, then a final line, then nothing', () => {
    const say = (n: number) => {
      const msgs: { role: string; content: string }[] = [g];
      for (let i = 0; i < n; i++) {
        msgs.push(u('just write it'));
        if (i < n - 1) {
          const d = interviewDecision(msgs, null);
          if (d.say) msgs.push(a(SAY_LINES.en[d.say]));
        }
      }
      return interviewDecision(msgs, null);
    };
    expect(say(1).say).toBe('topic_question');
    expect(say(2).say).toBe('few_words');
    expect(say(3).say).toBe('final');
    expect(say(4).say).toBe('final');
    expect(say(5).say).toBeNull();
    expect(say(9).say).toBeNull();
  });
  it('5b. the same line is never sent five times', () => {
    const msgs: { role: string; content: string }[] = [g];
    const sent: string[] = [];
    for (let i = 0; i < 8; i++) {
      msgs.push(u('just write it'));
      const d = interviewDecision(msgs, null);
      if (d.say) { sent.push(d.say); msgs.push(a(SAY_LINES.en[d.say])); }
    }
    expect(sent.filter((x) => x === 'few_words')).toHaveLength(1);
    expect(sent).toEqual(['topic_question', 'few_words', 'final', 'final']);
  });
});

describe('2026-12-03 round three', () => {
  const g = { role: 'assistant', content: 'greeting' };
  const u = (c: string) => ({ role: 'user', content: c });
  const a = (c: string) => ({ role: 'assistant', content: c });
  const optimistic = { issue: true, ask: true, personal: false, specific: false, issues: ['rent'], sameOfficials: true, stated: [] as string[] };

  it('A. no hand-off while the ask is neither asked, declined, nor literally present in their words', () => {
    const msgs = [g, u('just write it'), a('What do you want to write to your officials about?'), u('my landlord keeps raising the rent')];
    expect(hasRequest('my landlord keeps raising the rent')).toBe(false);
    expect(interviewDecision(msgs, optimistic)).toMatchObject({ mode: 'ask', missing: 'ask' });
  });
  it('A. a literal request counts, in English and Spanish', () => {
    for (const t of ['I want a law that fixes mold', 'Pass rent control', 'cap rent increases', 'Quiero que limiten los alquileres', 'deben apoyar la ley']) expect(hasRequest(t)).toBe(true);
    for (const t of ['rent is too high', 'my VA claim has been stuck for 14 months']) expect(hasRequest(t)).toBe(false);
  });
  it('A. an asked-and-answered or declined ask is closed', () => {
    const answered = [g, u('rent is too high'), a('What do you want your officials to do about rent?'), u('something about it'), a('x?'), u('I rent in Reno and it costs half my pay')];
    expect(interviewDecision(answered, { ...optimistic, ask: false }).missing).not.toBe('ask');
    const declined = [g, u('rent is too high where I live in Reno'), a('What do you want your officials to do about rent?'), u('rather not say'), a('What has the rent meant for you?'), u('I pay half my pay in rent and cannot save')];
    expect(interviewDecision(declined, { ...optimistic, ask: false, specific: true }).mode).toBe('handoff');
  });
  it('A. the hand-off instructions allow an empty ask and write nothing for them', () => {
    const d = interviewTurnDirective(4, { mode: 'handoff', missing: null, reason: 'budget' });
    expect(d).toMatch(/"ask" is an empty string/);
    expect(tryParseInterviewResult('```json\n{"ready": true, "issue": "rent", "ask": "", "personalWhy": ""}\n```')).toMatchObject({ issue: 'rent', ask: '' });
  });
  it('B. a question already answered is discarded and the next piece is asked', async () => {
    const msgs = [g, u('My VA disability claim has been stuck for 14 months and nobody will tell me anything.')];
    const q = 'How long have you been waiting to hear back about what happens next with your claim?';
    const out = await guardedContactQuestion({ earlier: [], call: async () => q, isAnswered: async () => true });
    expect(out).toEqual({ answered: q });
    expect(questionIntent(q)).toBe('detail');
    const d = interviewDecision(msgs, { ...optimistic, ask: false, issues: ['claim'] }, ['detail']);
    expect(d).toMatchObject({ mode: 'ask', missing: 'ask' });
    // A question that is not answered goes through.
    expect(await guardedContactQuestion({ earlier: [], call: async () => 'What do you want the VA to do about this?', isAnswered: async () => false })).toBe('What do you want the VA to do about this?');
  });
  it('B. the answered check parses strict JSON and fails safe', async () => {
    expect(await questionAlreadyAnswered('q?', ['a'], async () => '{"already_answered": true}')).toBe(true);
    expect(await questionAlreadyAnswered('q?', ['a'], async () => '{"already_answered": false}')).toBe(false);
    expect(await questionAlreadyAnswered('q?', ['a'], async () => 'nope')).toBe(false);
    expect(await questionAlreadyAnswered('q?', ['a'], async () => { throw new Error('x'); })).toBe(false);
  });
  it('B. a compound question that repeats a stated fact is retried as one question', async () => {
    expect(isCompound('How long has the VA claim been stuck, and what specifically do you want the VA to do about it?')).toBe(true);
    expect(isCompound('What do you want the VA to do about it?')).toBe(false);
    const replies = ['How long has the VA claim been stuck, and what specifically do you want the VA to do about it?', 'What do you want the VA to do about it?'];
    let i = 0;
    expect(await guardedContactQuestion({ earlier: [], call: async () => replies[i++] })).toBe('What do you want the VA to do about it?');
  });
  it('strips dashes of every kind from guide text', async () => {
    expect(stripDashes('You can write about both - the second one can be its own letter.')).toBe('You can write about both, the second one can be its own letter.');
    expect(stripDashes('one – two — three')).toBe('one, two, three');
    expect(await guardedContactQuestion({ earlier: [], call: async () => 'What do you want done - about rent?' })).toBe('What do you want done, about rent?');
  });
  it('payload fields are first person in the person\'s language', () => {
    expect(interviewTurnDirective(4, { mode: 'handoff', missing: null, reason: 'budget' })).toMatch(/Me preocupa", never "Le preocupa/);
    expect(buildInterviewSystemPrompt(1)).toMatch(/first-person sentences they wrote about their own life/);
  });
});

describe('guardedContactQuestion', () => {
  it('passes a question through and strips a filler opener', async () => {
    expect(await guardedContactQuestion({ earlier: [], call: async () => 'I understand. What do you want your officials to do about rent?' })).toBe('What do you want your officials to do about rent?');
  });
  it('refuses a hand-off block where a question is due, then gives up', async () => {
    let i = 0;
    const out = await guardedContactQuestion({ earlier: [], call: async () => { i++; return '```json\n{"ready": true}\n```'; } });
    expect(i).toBe(2);
    expect(out).toBeNull();
  });
  it('retries a repeat and takes the different question', async () => {
    const earlier = ['What do you want your officials to do about rent increases?'];
    const replies = ['What do you want your officials to do about rent increases here?', 'What has the rent going up cost you?'];
    let i = 0;
    expect(await guardedContactQuestion({ earlier, call: async () => replies[i++] })).toMatch(/^What has the rent/);
  });
});

describe('assessContactNeeds', () => {
  it('parses three flags and returns null on failure', async () => {
    expect(await assessContactNeeds(['rent is too high'], async () => '{"issue":true,"ask":false,"personal":false}')).toMatchObject({ issue: true, ask: false, personal: false, issues: [], sameOfficials: true });
    expect(await assessContactNeeds(['x'], async () => 'nope')).toBeNull();
  });
});

// The whole hand-off rule, table-driven over every combination of piece states.
describe('handoffAllowed (deterministic hand-off rule)', () => {
  const statuses = ['not_asked', 'asked_answered', 'declined', 'volunteered'] as const;
  const wordsList = [5, 11, 12, 60];
  const specificList = [false, true];
  const issueList = [false, true];
  const turnsList = [1, 2, 3, 4, 5];
  const declinesList = [0, 1, 2];

  // Written independently of the implementation.
  const expected = (c: { issue: boolean; ask: string; personal: string; specific: boolean; words: number; turns: number; declines: number }) => {
    if (c.turns > 4) return true; // budget spent
    if (c.declines >= 2) return true; // two declines end the questions
    if (c.words < 12 && c.declines === 0) return false; // under 12 words, no decline
    if (!c.issue) return false;
    if (c.ask === 'not_asked') return false; // an empty ask only with a decline or a spent budget
    if (c.personal === 'not_asked') return false;
    if ((c.personal === 'asked_answered' || c.personal === 'volunteered') && !c.specific) return false; // one detail follow-up
    return true;
  };

  const cases: typeof expected extends (c: infer C) => boolean ? C[] : never = [];
  for (const issue of issueList) for (const ask of statuses) for (const personal of statuses) for (const specific of specificList)
    for (const words of wordsList) for (const turns of turnsList) for (const declines of declinesList) cases.push({ issue, ask, personal, specific, words, turns, declines });

  it('matches the written rule in every one of the combinations', () => {
    expect(cases.length).toBeGreaterThan(1000);
    for (const c of cases) {
      const got = handoffAllowed({ issueKnown: c.issue, ask: c.ask as never, personal: c.personal as never, specific: c.specific }, { userTurns: c.turns, words: c.words, declined: c.declines > 0, declines: c.declines });
      expect(got, JSON.stringify(c)).toBe(expected(c));
    }
  });
});

describe('the two transcripts that handed off too early', () => {
  const g = { role: 'assistant', content: 'greeting' };
  const u = (c: string) => ({ role: 'user', content: c });
  const flags = (o: object) => ({ issue: true, ask: false, personal: false, specific: false, issues: ['los alquileres altos'], sameOfficials: true, stated: [] as string[], ...o });

  it('Spanish one-liner: asks the ask question, in Spanish, even when the check says everything is present', () => {
    const msgs = [g, u('Los alquileres están muy altos y no puedo pagarlos.')];
    const d = interviewDecision(msgs, flags({ ask: true, personal: true, specific: true }));
    expect(d).toMatchObject({ mode: 'ask', missing: 'ask' });
    expect(templatedQuestion('ask', 'es')).toBe('¿Qué quiere que hagan sus funcionarios al respecto?');
    expect(templatedQuestion('ask', 'en')).toBe('What do you want your officials to do about this?');
  });
  it('mold: asks the personal question when the person only stated a wish', () => {
    const msgs = [g, u('I want a law that requires landlords to fix mold in rentals.')];
    expect(hasFirstPersonSituation(msgs[1].content)).toBe(false);
    const d = interviewDecision(msgs, flags({ ask: true, personal: true, specific: true, issues: ['mold in rentals'] }));
    expect(d).toMatchObject({ mode: 'ask', missing: 'personal' });
    // No fixed question about their own life exists any more: the fixed lines are the topic and ask questions only.
    expect(templatedQuestion('issue', 'en')).toBe('What do you want to write to your officials about?');
  });
  it('a Spanish question is not mistaken for a compound one, and a different but reasonable question is not discarded', async () => {
    expect(isCompound('¿Qué quiere que hagan sus funcionarios al respecto?')).toBe(false);
    const replies = ['What do you want your officials to do about this?', 'What has the mold cost you so far?'];
    let i = 0;
    expect(await guardedContactQuestion({ earlier: [], expect: 'personal', call: async () => replies[i++] })).toBe('What do you want your officials to do about this?');
  });
  it('a failed flags call asks, never assumes a piece is present', () => {
    expect(interviewDecision([g, u('I want a law that requires landlords to fix mold in rentals.')], null).mode).toBe('ask');
  });
  it('a volunteered piece needs the literal check too', () => {
    const msgs = [g, u('I want my senators to cap rent. My rent went up 300 dollars in January and I work two jobs already.')];
    expect(interviewDecision(msgs, flags({ ask: true, personal: true, specific: true }))).toMatchObject({ mode: 'handoff', reason: 'complete' });
  });
});
