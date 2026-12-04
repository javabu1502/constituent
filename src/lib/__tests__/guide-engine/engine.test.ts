import { describe, it, expect } from 'vitest';
import {
  canDraft, classifyQuestion, cleanQuestion, correctionFor, deriveState, generateQuestion, nounIn, parseVerdict, planFromState, planTurn, runTurn, validateQuestion,
  type GuideCtx, type GuideDef, type JudgeVerdict, type Msg, type QuestionPlan, type State,
} from '../../guide-engine';
import { campaignGuideCtx, campaignGuideDef, HANDOFF_EN } from '../../campaign-guide-state';
import { titleGuards } from '../../opening-question';

const ctx = (over: Partial<GuideCtx> = {}, flags: { positionOpen?: boolean; openingQuestion?: boolean } = {}): GuideCtx => ({
  ...campaignGuideCtx({ lang: 'en', subject: 'Department of Corrections vehicles', flags: { positionOpen: !!flags.positionOpen, openingQuestion: !!flags.openingQuestion } }),
  ...over,
});
const G: Msg = { role: 'assistant', content: 'Hi. To start: how does it affect you or people you know?' };
const u = (t: string): Msg => ({ role: 'user', content: t });
const a = (t: string): Msg => ({ role: 'assistant', content: t });
const Q = {
  connection: 'What connection do you or someone you know have to Department of Corrections vehicles?',
  detail: 'What has your father told you about the vehicles?',
  detail2: 'What is happening with the vehicles right now?',
  change: 'What would Department of Corrections vehicles change for your father?',
  know: 'What do you want your officials to know about Department of Corrections vehicles?',
};
const LONG = 'My father drives inmates to court and to the hospital in old vans that break down, and he told me twice that the brakes failed on the highway last winter.';

describe('deriveState', () => {
  it('recovers the asked log from the text and pairs it with replies', () => {
    const s = deriveState(campaignGuideDef, ctx(), [G, u('I support it'), a(Q.connection), u('my father works there'), a(Q.detail), u('rather not say')]);
    expect(s.asked.map((e) => `${e.piece}/${e.target}`)).toEqual(['connection/', 'detail/father']);
    expect(s.pieces.connection).toBe('asked_answered');
    expect(s.pieces.detail).toBe('declined');
    expect(s.counters).toMatchObject({ declines: 1, questions: 2, wroteIt: false });
  });
  it('counts the greeting as the connection question only when the organization wrote it', () => {
    const m = [G, u('yes my dad')];
    expect(deriveState(campaignGuideDef, ctx({}, { openingQuestion: true }), m).pieces.connection).toBe('asked_answered');
    expect(deriveState(campaignGuideDef, ctx(), m).pieces.connection).toBe('volunteered');
    expect(deriveState(campaignGuideDef, ctx({}, { openingQuestion: true }), m).counters.questions).toBe(0);
  });
  it('marks pieces volunteered only by detectors, and never reopens a closed one', () => {
    const s = deriveState(campaignGuideDef, ctx(), [G, u('My father has driven vans for 19 years and they need to be replaced to be safe')]);
    expect(s.pieces).toMatchObject({ connection: 'volunteered', detail: 'volunteered', change: 'volunteered' });
    const asked = deriveState(campaignGuideDef, ctx(), [G, u('x y'), a(Q.connection), u('my father works there')]);
    expect(asked.pieces.connection).toBe('asked_answered');
  });
  it('closes the detail piece on a hardship', () => {
    const s = deriveState(campaignGuideDef, ctx(), [G, u('I was a child that was hungry')]);
    expect(s.pieces.detail).toBe('no_probe');
    expect(s.hardship).toBe(true);
  });
  it('does not count a decline, "just write it" or an off-topic message as their words', () => {
    const s = deriveState(campaignGuideDef, ctx(), [G, u('just write it'), a(HANDOFF_EN), u("I'd rather not say"), a('x?'), u('Honestly I care more about potholes than this')]);
    expect(s.counters.answerWords).toBe(0);
    expect(s.counters.wroteIt).toBe(true);
  });
});

describe('planTurn', () => {
  const plan = (msgs: Msg[], c = ctx()) => planTurn(campaignGuideDef, c, msgs);
  const q = (p: ReturnType<typeof plan>) => (p.kind === 'question' ? `${p.piece}/${p.target}` : p.kind === 'say' ? `say:${p.line}` : p.kind);

  it('asks connection after a bare position, then detail about the person they named', () => {
    expect(q(plan([G, u('I think we should pass this bill')]))).toBe('connection/');
    expect(q(plan([G, u('I think we should pass this bill'), a(Q.connection), u('my father works there')]))).toBe('detail/father');
  });
  it('asks a second detail about today while the letter is thin, before the change', () => {
    const m = [G, u('x'), a(Q.connection), u('my father works there at the prison in the north of the state'), a(Q.detail), u('he drives all day on the highways between the prisons')];
    expect(q(plan(m))).toBe('detail/current');
    expect(q(plan([...m, a(Q.detail2), u('they break down on the highway every week and it is dangerous')]))).toBe('change/');
    // when they already said what is needed, the change is closed and the second detail is still about today
    const said = [G, u('x'), a(Q.connection), u('my father works there'), a(Q.detail), u('they need new vehicles to be safe')];
    expect(q(plan(said))).toBe('detail/current');
  });
  it('hands off when the required pieces are closed and there are 40 words or a specific', () => {
    const m = [G, u('x'), a(Q.connection), u('my father works there'), a(Q.detail), u(LONG), a(Q.change), u('new vans would mean he comes home safe')];
    expect(plan(m).kind).toBe('handoff');
    // the client never runs the judge: it learns of the hand-off from the server's line
    expect(canDraft(campaignGuideDef, ctx(), m)).toBe(false);
    expect(canDraft(campaignGuideDef, ctx(), [...m, a(HANDOFF_EN)])).toBe(true);
  });
  it('asks what officials should know last, only while thin; with the floors met it hands off', () => {
    const base = [G, u('x'), a(Q.connection), u('my father works there at the prison in the north of the state'), a(Q.detail), u('he drives all day on the highways between the prisons'), a(Q.detail2), u('it is tiring work and the days are long for everyone'), a(Q.change), u('it would be safer for him and for the people he carries')];
    expect(plan(base).kind).toBe('handoff');
    const s = deriveState(campaignGuideDef, ctx(), base);
    expect(planFromState(campaignGuideDef, ctx(), s, [], { enough: false, missing: 'officials_know', about: null, why: 'x' })).toMatchObject({ kind: 'question', piece: 'officials_know' });
  });
  it('is never done before the ceiling of five questions', () => {
    const five = [G, u('a b'), a(Q.connection), u('c d'), a(Q.detail), u('e f'), a(Q.detail2), u('g h'), a(Q.change), u('i j'), a(Q.know), u('k l')];
    expect(plan(five).kind).toBe('handoff');
  });
  it('hands off on "just write it", zero answers or not, with no model', () => {
    expect(plan([G, u('just write it')])).toEqual({ kind: 'handoff', reason: 'write_it' });
    expect(canDraft(campaignGuideDef, ctx(), [G, u('just write it')])).toBe(true);
  });
  it('on an open weigh-in asks the view once after "just write it", then hands off whatever the reply', () => {
    const open = ctx({}, { positionOpen: true });
    const p = plan([G, u('just write it')], open);
    expect(p).toMatchObject({ kind: 'question', piece: 'view', fixed: true });
    const view = 'What is your view on Head Start funding?';
    expect(plan([G, u('just write it'), a(view), u('hm')], open).kind).toBe('handoff');
    expect(plan([G, u('just write it'), a(view), u('just write it')], open).kind).toBe('handoff');
  });
  it('a decline closes the piece and the next question is a different piece; two declines end it', () => {
    const m = [G, u('my father works there'), a(Q.detail), u("that's private")];
    expect(q(plan(m))).toBe('change/');
    expect(plan([...m, a(Q.change), u('no')]).kind).toBe('handoff');
  });
  it('after a hardship the next piece is change, with no cost or detail question', () => {
    expect(q(plan([G, u('I was a child that was hungry')]))).toBe('change/');
  });
  it('sends fixed lines for self-harm and for a message that is not about the campaign, once', () => {
    expect(q(plan([G, u('I want to kill myself')]))).toBe('say:crisis');
    const off = [G, u('I care more about the potholes than this'),];
    expect(q(plan(off))).toBe('say:redirect');
    expect(q(plan([...off, a('This letter is about X. To write to your officials about a different issue, use the Contact page.'), u('I care more about the potholes than this')]))).not.toBe('say:redirect');
  });
  it('the button never disagrees with the server: enabled after any hand-off line', () => {
    const m = [G, u('hello there')];
    expect(canDraft(campaignGuideDef, ctx(), m)).toBe(false);
    expect(canDraft(campaignGuideDef, ctx(), [...m, a(HANDOFF_EN)])).toBe(true);
  });
});

describe('classifyQuestion', () => {
  it('reads each piece and target, and round-trips every generator template', () => {
    expect(classifyQuestion(campaignGuideDef, 'How are you, or someone you know, connected to AB 1?')).toEqual({ piece: 'connection', target: '' });
    expect(classifyQuestion(campaignGuideDef, 'What would AB 1 change for you?')).toEqual({ piece: 'change', target: '' });
    expect(classifyQuestion(campaignGuideDef, 'What would you want your officials to know?')).toEqual({ piece: 'officials_know', target: '' });
    expect(classifyQuestion(campaignGuideDef, 'What is your view on it?')).toEqual({ piece: 'view', target: '' });
    expect(classifyQuestion(campaignGuideDef, 'What happens with the vehicles they have now?')).toEqual({ piece: 'detail', target: 'current' });
    expect(classifyQuestion(campaignGuideDef, 'No question here.')).toBeNull();
  });
  it('every template, in both languages, reads back as the piece and target it was written for', () => {
    for (const lang of ['en', 'es'] as const) {
      const c = ctx({ lang, subject: lang === 'es' ? 'los aumentos de renta' : 'rent increases' });
      const targetFor = (id: string, t: { target?: string }): string[] => (t.target === '@relation' ? ['father'] : t.target !== undefined ? [t.target] : ['']);
      for (const p of campaignGuideDef.pieces) {
        for (const t of p.templates) {
          for (const target of targetFor(p.id, t)) {
            const text = t.text[lang].replace('{relation}', lang === 'es' ? 'mamá' : target || 'father').replace('{noun}', c.subject!).replace('{subject}', c.subject!).replace('{about}', 'a ' + c.subject!);
            const k = classifyQuestion(campaignGuideDef, text);
            expect(k?.piece, text).toBe(p.id);
            if (p.id === 'detail') expect(k?.target, text).toBe(target === 'father' && lang === 'es' ? 'mamá' : target);
          }
        }
      }
    }
  });
});

describe('cleanQuestion and validateQuestion', () => {
  const state = (msgs: Msg[], c = ctx()) => deriveState(campaignGuideDef, c, msgs);
  const check = (text: string, piece: string, target: string, msgs: Msg[], c = ctx()) => {
    const plan: QuestionPlan = { kind: 'question', piece, target, fixed: false };
    return validateQuestion(text, { def: campaignGuideDef, ctx: c, plan, state: state(msgs, c) });
  };
  const base = [G, u('my father works at the department of corrections.')];

  it('cleans a filler opener, dashes, exclamation marks, and cuts to the first question', () => {
    expect(cleanQuestion('I understand. What would it change for your father?')).toBe('What would it change for your father?');
    expect(cleanQuestion('Thank you for sharing.')).toBeNull();
    expect(cleanQuestion('What has your father told you — about the vans?')).toBe('What has your father told you, about the vans?');
    expect(cleanQuestion('What does he drive? And what does he carry?')).toBe('What does he drive?');
    expect(cleanQuestion('Great! What does he drive?')).toBe('What does he drive?');
  });
  it('accepts a good question', () => {
    expect(check(Q.detail, 'detail', 'father', base)).toBeNull();
  });
  it.each([
    ['What has your father told you about the vehicles and how does he get to work?', 'joined'],
    ['What has your father told you about the vehicles? Does he like it?', 'question_marks'],
    ['What has your father told you about BDR 43-156?', 'title'],
    ['What has your father told you about this issue?', 'title'],
    ['What was your father diagnosed with?', 'sensitive'],
    ['Tell me more about your father?', 'banned_shape'],
    ['What does your father say about the dangerous vehicles?', 'presupposes'],
    ["I think we have enough. Press 'Draft my letter' whenever you're ready.", 'handoff_not_allowed'],
    ['What would Department of Corrections vehicles change for your father?', 'wrong_piece'],
    ['How would the vehicles help your father?', 'neutral'],
    ['How do you feel about your father vehicles?', 'banned_shape'],
  ])('rejects %s as %s', (text, code) => {
    expect(check(text, 'detail', 'father', base)?.code).toBe(code);
  });
  it('rejects the long bill title, an example, and a benefit they did not name', () => {
    const c = ctx({ forbidden: titleGuards('Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)') });
    expect(check('What has your father told you about revises provisions relating to certain vehicles?', 'detail', 'father', base, c)?.code).toBe('title');
    const long = 'my father drives the vans for the department every day and says that for example the brakes would help';
    const m = [G, u(long)];
    expect(check('What has your father told you, for example, about the vans?', 'detail', 'father', m)?.code).toBe('neutral');
    expect(check('What has your father told you about the vans that would help?', 'detail', 'father', m)).toBeNull();
    expect(check('What would the vans help?', 'detail', 'father', [G, u(long.replace('help', 'fix'))])?.code).not.toBeNull();
  });
  it('rejects a question about a fact they already stated', () => {
    const m = [G, u('my father has driven the vans for 19 years')];
    expect(check('How long has your father driven the vans?', 'detail', 'father', m)?.code).toBe('stated_fact');
    expect(check('What has your father told you about the vans?', 'detail', 'father', m)).toBeNull();
  });
  it('rejects a repeat of the same piece and target, and a near repeat in wording', () => {
    const m = [G, u('x y'), a(Q.detail), u('my father drives the vehicles every day for the department')];
    expect(check('What has your father told you about the vehicles?', 'detail', 'father', m)?.code).toBe('repeat');
    const m2 = [G, u('x y'), a('What has your father told you about the vans on the road?'), u('my father drives the vans on the highway every day for the department')];
    expect(check('What has your father told you about the vans on the highway?', 'detail', 'father', m2)?.code).toBe('repeat');
  });
  it('requires a few-words opener after a short answer', () => {
    const m = [G, u('my father drives the vans')];
    expect(check('Does your father drive the vans?', 'detail', 'father', m)?.code).toBe('few_words');
    expect(check('What does your father drive?', 'detail', 'father', m)).toBeNull();
  });
  it('requires the question to build on their last answer, except for change and view', () => {
    const m = [G, u('my father drives the vans')];
    expect(check('What have you seen about Department of Corrections vehicles?', 'detail', 'self', m)).toBeNull();
    expect(check('What have you seen about the department?', 'detail', 'self', [G, u('my father drives the vans'), a(Q.connection), u('the department is big')])).toBeNull();
    expect(check('What have you seen about the weather?', 'detail', 'self', m)?.code).toBe('builds_on');
    // A noun from any of their last three answers is theirs to build on (S6): "vans" two answers back.
    expect(check('What have you seen about the vans?', 'detail', 'self', [G, u('my father drives the vans'), a(Q.connection), u('and the buses too')])).toBeNull();
    expect(check('What have you seen about the vans?', 'detail', 'self', [G, u('my father drives the vans'), a(Q.connection), u('and the buses too'), a(Q.detail), u('it is old'), a(Q.detail2), u('it runs daily'), a(Q.change), u('it is loud')])?.code).toBe('builds_on');
  });
  it('after a hardship, no cost or how-often question', () => {
    const m = [G, u('my father was hurt in a crash with the vans')];
    expect(check('How often does your father drive the vans?', 'detail', 'father', m)?.code).toBe('hardship_cost');
    const m2 = [G, u('my father was hurt in a crash with the vans and drives them often')];
    expect(check('How often does your father drive the vans?', 'detail', 'father', m2)?.code).toBe('hardship_cost');
  });
  it('Spanish uses usted and Spanish words', () => {
    const es = ctx({ lang: 'es', subject: 'los aumentos de renta' });
    const m = [G, u('Mi renta subió 300 dólares y mi mamá vive conmigo')];
    expect(check('¿Cómo te afecta el aumento?', 'change', '', m, es)?.code).toBe('informal');
    expect(check('What would it change for your mother?', 'change', '', m, es)?.code).toBe('wrong_language');
    expect(check('¿Qué cambiaría para su mamá en cuanto a los aumentos de renta?', 'change', '', m, es)).toBeNull();
  });
});

describe('generateQuestion', () => {
  const st = (msgs: Msg[], c = ctx()): State => deriveState(campaignGuideDef, c, msgs);
  const gen = (piece: string, target: string, msgs: Msg[], c = ctx()) => generateQuestion(campaignGuideDef, c, { kind: 'question', piece, target, fixed: false }, st(msgs, c));
  it('builds from the relation and the nouns in what they said', () => {
    const m = [G, u('my father works at the department of corrections.')];
    // no bare noun in a fixed frame: a detail question needs a noun and a verb of theirs
    expect(gen('detail', 'father', m)).toBeNull();
    expect(gen('change', '', m)).toBe('What would change for your father when it comes to Department of Corrections vehicles?');
  });
  it('has a question for every piece when they gave no relation, from the policy phrase', () => {
    const m = [G, u('I support it')];
    expect(gen('connection', '', m)).toBe('What connection do you or someone you know have to Department of Corrections vehicles?');
    // nothing of theirs to build on: no stock line, the piece is skipped
    expect(gen('detail', 'self', m)).toBeNull();
    expect(gen('detail', 'self', [G, u('the vans break down a lot')])).toBe('How often do the vans break down?');
    expect(gen('detail', 'self', [G, u('teacher')])).toBeNull();
    expect(gen('officials_know', '', m)).toMatch(/^What do you want your officials to know/);
    expect(gen('view', '', m)).toBe('What is your view on Department of Corrections vehicles?');
  });
  it('speaks Spanish with usted', () => {
    const es = ctx({ lang: 'es', subject: 'el costo del cuidado infantil' });
    const m = [G, u('Mi mamá cuida a los niños')];
    expect(gen('detail', 'mamá', m, es)).toBeNull();
    expect(gen('change', '', m, es)).toBe('¿Qué cambiaría para su mamá en cuanto al costo del cuidado infantil?');
  });
  it('uses "this" when the policy has no name, never the title', () => {
    expect(gen('view', '', [G, u('I support it')], ctx({ subject: null }))).toBe('What is your view on this?');
  });
  it('never uses a hardship for a cost question, and never reuses an asked target', () => {
    expect(gen('detail', 'father', [G, u('x y'), a(Q.detail), u('my father drives the vans')])).toBeNull();
  });
  it('reads a noun out of their words', () => {
    expect(nounIn('the vans they use break down a lot', 'en')).toBe('the vans');
    expect(nounIn('I teach second grade in Sparks', 'en')).toBeNull();
    expect(nounIn('they need new vehicles to be safe', 'en')).toBe('the vehicles');
    expect(nounIn('Los vehículos están viejos', 'es')).toBe('los vehículos');
  });
});

describe('runTurn', () => {
  const run = (msgs: Msg[], lines: string[], c = ctx()) => {
    let calls = 0;
    const requests: { correction: string | null; attempt: number }[] = [];
    return runTurn({
      def: campaignGuideDef, ctx: c, messages: msgs,
      complete: async (req) => { requests.push({ correction: req.correction, attempt: req.attempt }); return lines[Math.min(calls++, lines.length - 1)]; },
    }).then((r) => ({ ...r, requests }));
  };
  const base = [G, u('my father works at the department of corrections.')];

  it('uses the model wording when it passes, in one call', async () => {
    const r = await run(base, [Q.detail]);
    expect(r).toMatchObject({ source: 'model', modelCalls: 1, reply: Q.detail });
  });
  it('retries once with a correction naming the failure', async () => {
    const r = await run(base, ['Tell me more about your father?', Q.detail]);
    expect(r).toMatchObject({ source: 'retry', modelCalls: 2 });
    expect(r.requests[1].correction).toMatch(/stock shape/);
    expect(r.requests[1].correction).toMatch(/detail/);
    expect(r.failures[0].code).toBe('banned_shape');
  });
  it('falls to the generator after two failures, never a third call', async () => {
    const r = await run(base, ['Tell me more about your father?']);
    expect(r).toMatchObject({ source: 'generator', modelCalls: 2 });
    // the generator has nothing safe for the detail piece, so the engine moves to the next open piece
    expect(r.plan).toMatchObject({ piece: 'change' });
    expect(r.reply).toBe('What would change for your father when it comes to Department of Corrections vehicles?');
  });
  it('falls to the generator when the model call throws', async () => {
    const r = await runTurn({ def: campaignGuideDef, ctx: ctx(), messages: base, complete: async () => { throw new Error('boom'); } });
    expect(r.source).toBe('generator');
    expect(r.failures[0].code).toBe('model_error');
  });
  it('the hand-off, fixed lines and the write-it question cost no model call, and the model never writes the hand-off', async () => {
    const hand = await run([G, u('just write it')], ['should not be called']);
    expect(hand).toMatchObject({ kind: 'handoff', modelCalls: 0, reply: HANDOFF_EN, source: 'code' });
    const crisis = await run([G, u('I want to kill myself')], ['x']);
    expect(crisis).toMatchObject({ kind: 'say', modelCalls: 0 });
    expect(crisis.reply).toMatch(/988/);
    const view = await run([G, u('just write it')], ['x'], ctx({}, { positionOpen: true }));
    expect(view).toMatchObject({ kind: 'question', modelCalls: 0, source: 'code' });
    const model = await run(base, [`I think we have enough. Press 'Draft my letter' now.`, `I think we have enough. Press 'Draft my letter' now.`]);
    expect(model.reply).not.toMatch(/Draft my letter/);
  });
  it('moves to the next piece, then hands off, when no wording passes', async () => {
    const empty: GuideDef = { ...campaignGuideDef, pieces: campaignGuideDef.pieces.map((p) => ({ ...p, templates: [] })) };
    const r = await runTurn({ def: empty, ctx: ctx(), messages: base, complete: async () => 'Tell me more?' });
    expect(r.kind).toBe('handoff');
    expect(r.modelCalls).toBeLessThanOrEqual(8);
  });
  it('correctionFor names the asked log and what they stated', () => {
    const s = deriveState(campaignGuideDef, ctx(), [G, u('x'), a(Q.connection), u('my father drove 300,000 miles in 19 years')]);
    const c = correctionFor({ code: 'repeat', detail: 'again' }, { kind: 'question', piece: 'detail', target: 'father', fixed: false }, s);
    expect(c).toMatch(/Already asked: connection/);
    expect(c).toMatch(/19 years/);
  });
});

// The engine knows nothing about letters: a different guide is only a definition.
describe('a second guide on the same engine', () => {
  const toy: GuideDef = {
    id: 'toy',
    pieces: [
      { id: 'issue', required: true, volunteeredBy: [(t) => /rent/i.test(t)], match: [/\bwhat (issue|topic)\b/i], templates: [{ text: { en: 'What issue do you want to write about?', es: '¿Sobre qué tema quiere escribir?' } }] },
      { id: 'ask', required: true, volunteeredBy: ['request'], match: [/\bwhat do you want\b/i], templates: [{ text: { en: 'What do you want your officials to do about {subject}?', es: '¿Qué desea que hagan sobre {subject}?' } }] },
    ],
    defaultPiece: 'issue',
    classifyOrder: ['ask'],
    ceiling: () => 3,
    floors: { words: 5, specifics: 1 },
    minimumWords: 2,
    lines: { handoff: { en: 'Ready.', es: 'Listo.' }, crisis: { en: 'Call 988.', es: 'Llame al 988.' }, needMore: { en: 'More?', es: '¿Más?' }, redirect: () => 'Other page.' },
    handoffPattern: /^Ready\.|^Listo\./,
    redirectPattern: /^Other page\./,
    lexicon: '',
  };
  const c: GuideCtx = { lang: 'en', subject: 'rent', flags: {}, forbidden: [] };
  it('plans, generates and hands off from its own pieces', async () => {
    expect(planTurn(toy, c, [G, u('hello')])).toMatchObject({ kind: 'question', piece: 'issue' });
    expect(planTurn(toy, c, [G, u('rent is too high')])).toMatchObject({ kind: 'question', piece: 'ask' });
    expect(planTurn(toy, c, [G, u('rent is too high, I want them to cap it')]).kind).toBe('handoff');
    const r = await runTurn({ def: toy, ctx: c, messages: [G, u('rent is too high')], complete: async () => 'Why does it matter to you personally?' });
    expect(r.reply).toBe('What do you want your officials to do about rent?');
    expect(canDraft(toy, c, [G, u('rent is too high, I want them to cap it'), a('Ready.')])).toBe(true);
  });
});

describe('the sufficiency judge inside the code guards', () => {
  const c = ctx();
  const V = (o: Partial<JudgeVerdict>): JudgeVerdict => ({ enough: false, missing: null, about: null, why: 'x', ...o });
  const answered = [G, u('I support it'), a(Q.connection), u('my father works at the department of corrections.')];
  const plan = (msgs: Msg[], v: JudgeVerdict | null) => planFromState(campaignGuideDef, c, deriveState(campaignGuideDef, c, msgs), [], v);

  it('parses a strict verdict and treats a truncated, empty or off-schema response as a failure, never as "missing everything"', () => {
    expect(parseVerdict('{"enough": false, "missing": "detail", "about": "the vans", "why": "x"}', campaignGuideDef)).toEqual({ enough: false, missing: 'detail', about: 'the vans', why: 'x' });
    expect(parseVerdict('```json\n{"enough": true, "missing": null, "about": null, "why": "ok"}\n```', campaignGuideDef)?.enough).toBe(true);
    for (const bad of ['', '{"enough": false, "missing": "conn', '{"enough": false, "missing": "detail"', 'not json', '{"enough": "no", "missing": null, "why": "x"}', '{"enough": false, "missing": "bogus", "about": null, "why": "x"}', '{"enough": false, "missing": null, "about": null}']) {
      expect(parseVerdict(bad, campaignGuideDef), bad).toBeNull();
    }
    expect(parseVerdict(null, campaignGuideDef)).toBeNull();
  });
  it('enough hands off once two questions were asked and answered, even before the code rule would', () => {
    const two = [...answered, a(Q.detail), u('the vans break down a lot')];
    expect(plan(two, V({ enough: true }))).toEqual({ kind: 'handoff', reason: 'judge' });
  });
  it('enough after ONE answered question is not a hand-off: one more question, promised as the last', () => {
    const p = plan(answered, V({ enough: true }));
    expect(p).toMatchObject({ kind: 'question', last: true });
  });
  it('the minimum is waived for a decline, "just write it" and a first message that holds every required piece', () => {
    expect(plan([...answered, a(Q.detail), u("that's private")], V({ enough: true })).kind).toBe('handoff');
    expect(plan([G, u('just write it')], V({ enough: true })).kind).toBe('handoff');
    const all = [G, u('My father works at the department of corrections for eleven years and they need new vehicles to be safe.')];
    const s = deriveState(campaignGuideDef, c, all);
    expect(s.openingComplete).toBe(true);
    expect(planFromState(campaignGuideDef, c, s, [], V({ enough: true }))).toEqual({ kind: 'handoff', reason: 'judge' });
  });
  it('a question opened with "One more question." is the last: the next answer is handed off whatever the judge says', () => {
    const lastQ = 'One more question. What would the vans change for your father?';
    const m = [...answered, a(Q.detail), u('the vans break down a lot'), a(lastQ), u('they are a danger')];
    expect(plan(m, V({ missing: 'detail' }))).toEqual({ kind: 'handoff', reason: 'last_question' });
  });
  it('not enough asks the piece it names, about their words, only when that piece is open', () => {
    expect(plan(answered, V({ missing: 'detail', about: 'department of corrections' }))).toMatchObject({ kind: 'question', piece: 'detail', target: 'father', about: 'department of corrections' });
    expect(plan(answered, V({ missing: 'detail', about: 'something they never said' }))).toMatchObject({ piece: 'detail', about: null });
  });
  it('a closed or declined piece it names is ignored: the next open piece, else the hand-off', () => {
    expect(plan(answered, V({ missing: 'connection' }))).toMatchObject({ kind: 'question', piece: 'detail' });
    const declined = [...answered, a(Q.detail), u("that's private")];
    expect(plan(declined, V({ missing: 'detail' }))).toMatchObject({ kind: 'question', piece: 'change' });
    const spent = [G, u('x'), a(Q.connection), u('my father drives'), a(Q.detail), u('vans'), a(Q.detail2), u('old'), a(Q.change), u('safer'), a(Q.know), u('yes')];
    expect(plan(spent, V({ missing: 'change' })).kind).toBe('handoff');
  });
  it('the judge about-phrase must be in their words and never first person', () => {
    const m = [G, u('I support it'), a(Q.connection), u('my father works at the department of corrections. I am doing everything myself')];
    expect(plan(m, V({ missing: 'detail', about: 'doing everything myself' }))).toMatchObject({ piece: 'detail', about: null });
    expect(plan(m, V({ missing: 'detail', about: 'the department of corrections' }))).toMatchObject({ piece: 'detail', about: 'the department of corrections' });
  });
  it('the guards win over the judge: ceiling, two declines, write-it, crisis', () => {
    const five = [G, u('a b'), a(Q.connection), u('c d'), a(Q.detail), u('e f'), a(Q.detail2), u('g h'), a(Q.change), u('i j'), a(Q.know), u('k l')];
    expect(plan(five, V({ missing: 'detail' }))).toEqual({ kind: 'handoff', reason: 'ceiling' });
    expect(plan([...answered, a(Q.detail), u('no'), a(Q.change), u('skip')], V({ missing: 'detail' }))).toEqual({ kind: 'handoff', reason: 'declines' });
    expect(plan([...answered, u('just write it')], V({}))).toEqual({ kind: 'handoff', reason: 'write_it' });
    expect(plan([G, u('I want to kill myself')], V({ enough: true }))).toEqual({ kind: 'say', line: 'crisis' });
  });
  const run = (msgs: Msg[], judgeText: string | Error, lines = [Q.detail]) => {
    let calls = 0;
    return runTurn({
      def: campaignGuideDef, ctx: c, messages: msgs,
      complete: async () => lines[Math.min(calls++, lines.length - 1)],
      judge: async () => { if (judgeText instanceof Error) throw judgeText; return judgeText; },
    });
  };
  it('runTurn: the judge is skipped before any answered question, and at the guards', async () => {
    expect((await run([G, u('I support it')], '{"enough": true}')).judgeCalls).toBe(0);
    expect((await run([G, u('just write it')], '{"enough": true}')).judgeCalls).toBe(0);
  });
  it('runTurn: enough costs one call and no wording call; not enough costs the judge plus the wording', async () => {
    const two = [...answered, a(Q.detail), u('the vans break down a lot')];
    const e = await run(two, '{"enough": true, "missing": null, "about": null, "why": "ok"}');
    expect(e).toMatchObject({ kind: 'handoff', judgeCalls: 1, modelCalls: 0 });
    const n = await run(answered, '{"enough": false, "missing": "detail", "about": null, "why": "no detail"}');
    expect(n).toMatchObject({ kind: 'question', judgeCalls: 1, modelCalls: 1, source: 'model' });
    expect(n.verdict?.why).toBe('no detail');
  });
  it('runTurn: a judge that throws or is cut off falls back to the code rule', async () => {
    for (const bad of [new Error('timeout'), '{"enough": tr', '']) {
      const r = await run(answered, bad);
      expect(r).toMatchObject({ kind: 'question', verdict: null, judgeCalls: 1 });
      expect(r.judgeNote).toBeTruthy();
    }
  });
});
