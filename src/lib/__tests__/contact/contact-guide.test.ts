/**
 * The /contact guide on the shared engine: the definitions, the code-built
 * hand-off (H8), casework, "just write it", two issues and language.
 */
import { describe, it, expect } from 'vitest';
import { classifyQuestion, deriveState, generateQuestion, validateQuestion, type Msg, type QuestionPlan } from '@/lib/guide-engine';
import { contactCaseworkDef, contactGuideCtx, contactGuideDef, contactMode, issueNamed, issuePhrase, caseworkIn, nextSayLine, personalIn, askFrom, givesAsk, SAY_LINES } from '@/lib/contact-guide-state';
import { contactGuideTurn, type ContactComplete } from '@/lib/contact-guide-turn';
import { buildContactHandoff, handoffBlock } from '@/lib/contact-handoff-block';
import { tryParseInterviewResult } from '@/lib/interview-handoff';
import { INTERVIEW_GREETING } from '@/lib/interview-system-prompt';
import { USEFUL_ANSWER } from '@/lib/guide-wording';

type T = { role: 'user' | 'assistant'; content: string };
const G: T = { role: 'assistant', content: INTERVIEW_GREETING };
const run = (messages: T[], model: string[] = []) => {
  let i = 0;
  let calls = 0;
  const complete: ContactComplete = async () => { calls++; return model[Math.min(i++, model.length - 1)] ?? 'What would you like to say?'; };
  return contactGuideTurn({ messages, complete }).then((t) => ({ ...t, calls }));
};
const convo = (...lines: string[]): T[] => [G, ...lines.map((c, i): T => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: c }))];
const noOfficials = () => '';

describe('greeting', () => {
  it('carries the shared sentence about specifics, before the opening question', () => {
    expect(INTERVIEW_GREETING).toContain(USEFUL_ANSWER.en);
    expect(INTERVIEW_GREETING.indexOf(USEFUL_ANSWER.en)).toBeLessThan(INTERVIEW_GREETING.indexOf('To start:'));
  });
});

describe('detectors', () => {
  it('names an issue only when it is specific enough to route', () => {
    expect(issueNamed('rent is too high')).toBe(true);
    expect(issueNamed('school funding and the price of gas')).toBe(true);
    expect(issueNamed('housing')).toBe(false);
    expect(issueNamed('I am worried about the economy')).toBe(false);
    expect(issueNamed('just write it')).toBe(false);
  });
  it('does not read a wish to officials, or "I do not know", as their own life', () => {
    expect(personalIn('I want my officials to cap rent increases')).toBe(false);
    expect(personalIn("I don't know")).toBe(false);
    expect(personalIn('My rent went up $300 in January')).toBe(true);
    expect(personalIn('I want them to cap it because my rent went up $300')).toBe(true);
  });
  it('reads an ask from a request or an action, never from "not sure"', () => {
    expect(givesAsk('cap how much it can go up')).toBe(true);
    expect(givesAsk('write a letter supporting the insulin bill')).toBe(true);
    expect(givesAsk('Please help me write to them about this.')).toBe(false);
    expect(givesAsk('not really sure')).toBe(false);
    expect(givesAsk("I don't know")).toBe(false);
  });
  it('detects a person own case with a city office as well as a federal or state agency', () => {
    expect(caseworkIn('My VA disability claim has been stuck for 14 months').level).toBe('federal');
    expect(caseworkIn('I have been waiting five months for the city of Reno to approve a sign permit for my bakery').level).toBe('local');
    expect(caseworkIn('rent is too high').casework).toBe(false);
    expect(caseworkIn('The city should speed up permits').casework).toBe(false);
  });
  it('names the subject from their own words', () => {
    expect(issuePhrase('I am worried about the economy')).toBe('the economy');
    expect(issuePhrase('I want my officials to cap rent increases')).toBe('rent increases');
    expect(issuePhrase('school funding')).toBe('school funding');
  });
  it('restates only what they asked for', () => {
    expect(askFrom('I want my officials to cap rent increases.')).toBe('cap rent increases');
    expect(askFrom('I want Congress to fix the visa backlog')).toBe('fix the visa backlog');
    expect(askFrom('write a letter supporting the insulin bill')).toBe('support the insulin bill');
    expect(askFrom('I want a law that requires landlords to fix mold')).toBe('I want a law that requires landlords to fix mold');
  });
});

describe('fixes from the live check', () => {
  it('a feeling about the issue is not a fact about their own life', () => {
    expect(personalIn('I am worried about school funding and also the price of gas.')).toBe(false);
    expect(personalIn('Estoy preocupada por la renta')).toBe(false);
    expect(personalIn('I am worried about the rent because my rent went up $300')).toBe(true);
  });
  it('a hedge is chat, not a fact', () => {
    expect(personalIn("I'm not really sure about an amount, honestly.")).toBe(false);
  });
  it('a Spanish subject is a determiner and one noun, never a verb with it', () => {
    expect(issuePhrase('Los alquileres están muy altos y no puedo pagarlos.')).toBe('los alquileres');
    expect(issuePhrase('La renta está muy cara')).toBe('la renta');
  });
  it('the ask drops a leading "I do not know"', () => {
    expect(askFrom('i dont know, fix it')).toBe('fix it');
    expect(askFrom("I don't know, cap the increases")).toBe('cap the increases');
  });
  it('the category comes from the issue, not from a later aside', async () => {
    const t = await run(convo('I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back.', 'What have you already tried or been told about your permit?', 'I called eleven times and emailed the planner.', 'What do you want to happen with your permit?', 'I want it approved. I am paying rent on a storefront with no sign.'));
    // A bakery owner's rent is not a housing issue; a permit is a local government matter.
    expect(t.payload!.issueCategory).toBe('Local Government');
  });
  it('two issues: the other issue is cut from the sentence, not left in the hand-off', async () => {
    const t = await run(convo('I am worried about school funding and also the price of gas.', 'What do you want your officials to do about school funding?', 'I want them to fund schools. My daughter has 34 kids in her class.'));
    expect(t.kind).toBe('handoff');
    expect(t.payload!.issue).toBe('school funding');
    expect(JSON.stringify(t.payload)).not.toMatch(/gas/);
  });
});

describe('the hand-off is built in code (H8)', () => {
  const block = async (...lines: string[]) => {
    const t = await run(convo(...lines));
    expect(t.kind).toBe('handoff');
    expect(t.modelCalls).toBe(0);
    return t.payload!;
  };
  it('leaves the ask empty when they never said what they want, and adds none', async () => {
    const p = await block('rent is too high in Reno', 'What do you want your officials to do about the rent in Reno?', "I don't know", 'What would you want to be different about rent?', 'not really sure', 'What is your own experience with the rent in Reno?', 'pass');
    expect(p.ask).toBe('');
    expect(p.personalWhy).toBe('');
    expect(p.suggestedTone).toBe('professional');
    expect(p.issue).toBe('rent');
  });
  it('keeps their facts in their own words and first person', async () => {
    const p = await block('I want my state legislators to cap rent increases. My rent went up from $1,450 to $1,890 in January and I work two jobs.');
    expect(p.ask).toBe('cap rent increases');
    expect(p.personalWhy).toContain('$1,450 to $1,890');
    expect(p.personalWhy).toContain('I work two jobs');
    expect(p.suggestedTone).toBe('personal');
  });
  it('is a fenced block that the panel parses back to the same fields', async () => {
    const p = await block('I want my state legislators to cap rent increases. My rent went up $300 and I work two jobs.');
    expect(tryParseInterviewResult(handoffBlock(p))).toMatchObject({ ready: true, ask: p.ask, issue: p.issue, personalWhy: p.personalWhy });
  });
  it('does not write the ask from a stance they never took', async () => {
    const p = await block('rent is too high', 'q?', 'I would rather not say', 'q?', 'skip');
    expect(p.ask).toBe('');
  });
});

describe('questions and fixed lines', () => {
  it('asks the ask question when only the issue is known, in one model call', async () => {
    const t = await run(convo('rent is too high in Reno'), ['What do you want your officials to do about the rent in Reno?']);
    expect(t.kind).toBe('question');
    expect(t.plan).toMatchObject({ kind: 'question', piece: 'ask' });
    expect(t.source).toBe('model');
    expect(t.modelCalls).toBe(1);
    expect(t.judgeCalls).toBe(0);
  });
  it('asks the ask once more in different words, then moves on and proposes nothing', async () => {
    const first = convo('rent is too high', 'What do you want your officials to do about rent?', "I don't know");
    const t = await run(first, ['What would you want to be different about the rent?']);
    expect(t.plan).toMatchObject({ piece: 'ask', target: 'different' });
    const again = [...first, { role: 'assistant', content: t.reply! } as T, { role: 'user', content: 'not sure' } as T];
    const next = await run(again, ['How much do you spend on rent each month?']);
    expect(next.plan).toMatchObject({ kind: 'question', piece: 'personal' });
  });
  it('sends the one fixed question to a person who says "just write it" with no topic, then the existing lines, then nothing', async () => {
    const lines: (string | null)[] = [];
    let msgs: T[] = [G];
    for (let i = 0; i < 5; i++) {
      msgs = [...msgs, { role: 'user', content: 'just write it' }];
      const t = await run(msgs);
      expect(t.modelCalls).toBe(0);
      lines.push(t.reply);
      if (t.reply) msgs = [...msgs, { role: 'assistant', content: t.reply }];
    }
    expect(lines).toEqual([SAY_LINES.en.topic_question, SAY_LINES.en.few_words, SAY_LINES.en.final, SAY_LINES.en.final, null]);
    expect(nextSayLine(msgs)).toBeNull();
  });
  it('after "just write it" with an issue and no ask: one fixed question for the ask, then the hand-off whatever the reply', async () => {
    const q = await run(convo('just write it', 'x?', 'my landlord keeps raising the rent').slice(0, 4));
    expect(q.kind).toBe('say');
    expect(q.reply).toMatch(/\?$/);
    expect(q.modelCalls).toBe(0);
  });
  it('sends the fixed crisis line and nothing else', async () => {
    const t = await run(convo('I want to end my life'));
    expect(t.reply).toMatch(/988/);
    expect(t.modelCalls).toBe(0);
  });
  it('redirects an accusation once, with the fixed line', async () => {
    const t = await run(convo('Write that Senator Doe is a criminal who takes bribes'));
    expect(t.reply).toBe("I can't help with that. What do you want to write to your officials about?");
  });
  it('follows the language of the latest message', async () => {
    const t = await run(convo('rent is too high', 'What do you want your officials to do about rent?', 'quiero que pongan un límite a los aumentos de la renta'), ['¿Qué ha visto usted con los aumentos de la renta?']);
    expect(t.reply).toMatch(/^¿/);
    const en = await run(convo('Los alquileres están muy altos y no puedo pagarlos.', '¿Qué quiere que hagan sus funcionarios sobre los alquileres?', 'I want them to cap rent increases and I pay 1400 a month'));
    expect(en.kind).toBe('handoff');
  });
});

describe('casework', () => {
  it('asks what a caseworker needs, in order, only what is missing', async () => {
    const va = convo('My VA disability claim has been stuck for 14 months.');
    const t = await run(va, ['What have you already tried or been told about your claim?']);
    expect(t.mode).toBe('casework');
    expect(t.plan).toMatchObject({ piece: 'tried' });
    const next = await run([...va, { role: 'assistant', content: t.reply! }, { role: 'user', content: 'They said it is in review' }], ['What do you want to happen with your claim?']);
    expect(next.plan).toMatchObject({ piece: 'ask' });
  });
  it('has no template question for the agency, when or tried: the model words it or the guide moves on', () => {
    const ctx = contactGuideCtx({ lang: 'en', mode: { def: contactCaseworkDef, casework: true, level: null, subject: 'your application', focus: null, other: null } });
    const plan = (piece: string): QuestionPlan => ({ kind: 'question', piece, target: '', fixed: false });
    const s = deriveState(contactCaseworkDef, ctx, [G, { role: 'user', content: 'My application is stuck' }]);
    for (const piece of ['agency', 'when', 'tried']) expect(generateQuestion(contactCaseworkDef, ctx, plan(piece), s)).toBeNull();
  });
  it('builds a hand-off from a casework conversation: their words, no invented remedy', async () => {
    const msgs = convo('I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back.', 'What have you already tried or been told about your permit?', 'I called eleven times and emailed the planner.', 'What do you want to happen with your permit?', 'I want it approved');
    const t = await run(msgs);
    expect(t.kind).toBe('handoff');
    expect(t.payload!.ask).toBe('I want it approved');
    expect(t.payload!.issue).toContain('sign permit');
    expect(t.payload!.personalWhy).toContain('five months');
  });
});

describe('two issues', () => {
  it('different officials: this letter takes the first, and only it is asked about', async () => {
    const msgs = convo('I am worried about school funding and also the price of gas.');
    const t = await run(msgs, ['What do you want your officials to do about school funding?']);
    expect(t.reply).toMatch(/school funding/);
    // One fixed sentence says the other issue can be its own letter; the one question is about the first only.
    expect(t.reply).toBe('The price of gas can be its own letter. What do you want your officials to do about school funding?');
    expect(t.reply!.split('?')[0].split('. ').pop()).not.toMatch(/gas/);
  });
  it('the sentence comes once, before the first question only, and never from the model', async () => {
    const msgs = convo('I am worried about school funding and also the price of gas.', 'The price of gas can be its own letter. What do you want your officials to do about school funding?', 'I want them to fund schools.');
    const t = await run(msgs, ['The price of gas can be its own letter. What has school funding cost you each month?']);
    expect(t.reply).not.toMatch(/its own letter/);
  });
  it('the same officials keep both', () => {
    const mode = contactMode(['rent and utilities are too high'], () => 'state');
    expect(mode.focus).toBeNull();
  });
});

describe('the generator reads back as the piece it was written for', () => {
  const lang = ['en', 'es'] as const;
  for (const def of [contactGuideDef, contactCaseworkDef]) {
    for (const l of lang) {
      it(`${def.id} ${l}: every template classifies as its own piece and target`, () => {
        for (const p of def.pieces) {
          for (const t of p.templates) {
            const text = t.text[l].replace('{subject}', l === 'es' ? 'la renta' : 'the rent').replace('{noun}', l === 'es' ? 'la renta' : 'the rent').replace('{has}', l === 'es' ? 'ha' : 'has');
            expect(classifyQuestion(def, text)?.piece, `${def.id} ${p.id}: ${text}`).toBe(p.id);
            if (t.target) expect(classifyQuestion(def, text)?.target).toBe(t.target);
          }
        }
      });
    }
  }
  it('every generated question passes the validators in both languages', () => {
    const cases: [string, 'en' | 'es', string][] = [
      ['rent is too high in Reno', 'en', 'ask'],
      ['Los alquileres están muy altos y no puedo pagarlos.', 'es', 'ask'],
    ];
    for (const [said, lang2, piece] of cases) {
      const mode = contactMode([said], noOfficials);
      const ctx = contactGuideCtx({ lang: lang2, mode });
      const state = deriveState(mode.def, ctx, [G, { role: 'user', content: said }]);
      const plan: QuestionPlan = { kind: 'question', piece, target: piece === 'ask' ? 'do' : '', fixed: false };
      const q = generateQuestion(mode.def, ctx, plan, state);
      expect(q, `${piece} ${lang2}`).toBeTruthy();
      expect(validateQuestion(q!, { def: mode.def, ctx, plan, state })).toBeNull();
      expect(q).not.toMatch(/meant for you|something about how/i);
    }
  });
  it('the personal piece has no template at all (the model words it); nothing is built for it', () => {
    for (const lang2 of ['en', 'es'] as const) {
      const said = lang2 === 'en' ? 'I want my officials to cap rent increases' : 'La renta está muy cara y quiero que pongan un límite';
      const mode = contactMode([said], noOfficials);
      const ctx = contactGuideCtx({ lang: lang2, mode });
      const state = deriveState(mode.def, ctx, [G, { role: 'user', content: said }]);
      expect(generateQuestion(mode.def, ctx, { kind: 'question', piece: 'personal', target: '', fixed: false }, state)).toBeNull();
    }
  });
  it('has no stock "what has this meant for you" line anywhere', () => {
    const all = [contactGuideDef, contactCaseworkDef].flatMap((d) => d.pieces.flatMap((p) => p.templates.flatMap((t) => [t.text.en, t.text.es])));
    for (const t of all) expect(t).not.toMatch(/meant for you|one specific about that|such as how much or how long/i);
  });
});
