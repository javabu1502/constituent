import { describe, it, expect } from 'vitest';
import {
  buildInterviewSystemPrompt,
  interviewIsFinalTurn,
  interviewTurnDirective,
  planInterviewReply,
  interviewDecision,
  INTERVIEW_HANDOFF_PREFILL,
  INTERVIEW_MAX_FOLLOW_UPS,
} from '../interview-system-prompt';
import { tryParseInterviewResult } from '../interview-handoff';
import { guardedContactQuestion, stripSkipSuffix, repeatsEarlier } from '../contact-guide-reply';
import { questionIntent, SAY_LINES } from '../guide-questions';
import { classifyAnswer } from '../answer-kind';
import { assessContactNeeds } from '../campaign-guide-needs';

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
  it('is three follow-up questions', () => {
    expect(INTERVIEW_MAX_FOLLOW_UPS).toBe(3);
    expect(interviewIsFinalTurn(3)).toBe(false);
    expect(interviewIsFinalTurn(4)).toBe(true);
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
  it('still asks for a missing ask after "just write it", once', () => {
    expect(interviewDecision(convo('rent is too high', 'just write it'), ISSUE_ONLY)).toMatchObject({ mode: 'ask', missing: 'ask' });
    expect(interviewDecision(convo('rent is too high', 'just write it', 'ok something about rent'), ISSUE_ONLY).mode).toBe('handoff');
  });
  it('respects a decline of the personal question at once', () => {
    expect(interviewDecision(convo('Cap rent increases', 'I’d rather not say'), NO_REASON)).toMatchObject({ mode: 'handoff', reason: 'declined' });
  });
  it('never re-asks the ask after it was declined', () => {
    expect(interviewDecision(convo('rent is too high', 'rather not say'), ISSUE_ONLY).mode).toBe('handoff');
  });
  it('ends the questions after two declines', () => {
    expect(interviewDecision(convo('rent is too high', 'rather not say', 'skip'), ISSUE_ONLY)).toMatchObject({ mode: 'handoff', reason: 'declines' });
  });
  it('hands off when the budget is spent, however little was said', () => {
    expect(interviewDecision(convo('a', 'b', 'c', 'd'), ISSUE_ONLY)).toMatchObject({ mode: 'handoff', reason: 'budget' });
  });
  it('falls back to words when the check is unavailable', () => {
    expect(interviewDecision(convo('rent is too high'), null)).toMatchObject({ mode: 'ask', missing: 'unknown' });
    expect(interviewDecision(convo(LONG), null).mode).toBe('handoff');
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
    expect(d).toMatch(/3 questions left/);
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
    const spent = planInterviewReply(convo('a', 'b', 'c', 'd'), null);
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
    expect(p).toMatch(/under 60 words/);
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
    const d = interviewDecision(msgs, flagsMissingPersonal);
    expect(d.missing).not.toBe('personal');
    expect(d).toMatchObject({ mode: 'ask', missing: 'detail' });
  });
  it('1b. no canned question: when the retry also repeats, the guard returns null (hand off)', async () => {
    const earlier = ['What has the rent going up meant for you?'];
    expect(await guardedContactQuestion({ earlier, call: async () => 'What has this meant for you?' })).toBeNull();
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
    expect(seen[1]).toMatch(/stuck for 14 months/);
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
    const replies = ['What do you want your officials to do about rent increases here?', 'What has the rent going up meant for you?'];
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
