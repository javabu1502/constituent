/**
 * Round 12, letters and /contact. The model is mocked with the recorded outputs of the failing runs.
 * Items: 1 doubled sentence from the restore step, 2 a stated fact lost from the hand-off and then flagged in the draft,
 * 3 and 4 invented objections and clauses glued to statistics, 6 a body of organization sentences, 7 the one question and chat talk,
 * 8 tú in the campaign chat, 9 the label limit, 10 the judge flagging the person's own words.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queue: string[] = [];
const calls: { system: string; user: string; feature?: string }[] = [];
let translation: string | null = null;
let judgeOut = '{"unsupported":[],"stance_ok":true}';
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'YES';
      if (opts.feature === 'claim-judge') return judgeOut;
      if (opts.feature === 'translate-story') return JSON.stringify({ english: translation ?? user });
      calls.push({ system, user, feature: opts.feature });
      return queue.length > 1 ? queue.shift()! : queue[0];
    }),
  };
});

import { draftCoreMessage, sameFacts, kinLicence } from '@/lib/core-draft';
import { judgeClaims, CLAIM_JUDGE_SYSTEM } from '@/lib/claim-judge';
import { contactGuideTurn } from '@/lib/contact-guide-turn';
import { INTERVIEW_GREETING, buildQuestionOnlySystem, buildInterviewSystemBlocks } from '@/lib/interview-system-prompt';
import { tryParseInterviewResult } from '@/lib/interview-handoff';
import { systemText } from '@/lib/system-blocks';
import { ADD_WHY_QUESTION, issueFault, isGuideChat, questionFault, repairAsk, repairPersonalWhy, statesLifeFact } from '@/lib/contact-guide-guards';
import { buildCampaignGuideBlocks } from '@/lib/campaign-interview-prompt';

const out = (o: Record<string, unknown>) => JSON.stringify({ jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...o });
beforeEach(() => { queue.length = 0; calls.length = 0; translation = null; judgeOut = '{"unsupported":[],"stance_ok":true}'; });

type Line = { role: 'user' | 'assistant'; content: string };
const chat = (greeting: string, turns: [string, string?][]): Line[] => {
  const m: Line[] = [{ role: 'assistant', content: greeting }];
  for (const [u, a] of turns) { m.push({ role: 'user', content: u }); if (a) m.push({ role: 'assistant', content: a }); }
  return m;
};
const freeform = async (interview: Line[], issue: string, ask: string, personalWhy: string) => {
  const res = await draftCoreMessage({ issue, ask, personalWhy, interview } as never, null);
  return { status: res.status, json: (await res.json()) as Record<string, string | null> };
};
const base = { is_official: false, direction: 'support', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all', org_name: 'Great Basin Neighbors', language: 'en' };
const camp = async (campaign: object, lines: string[]) => {
  const interview = lines.flatMap((l, i) => [{ role: 'assistant' as const, content: i === 0 ? 'To start: how does it affect you?' : 'Tell me more.' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: lines.join(' '), interview } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as Record<string, string | null> };
};

describe('item 1: the restore step never doubles a sentence', () => {
  it('k3: a retry sentence of theirs stands alone, the first draft version is not appended', async () => {
    const o = { opening: 'I want the 6:15 morning bus from Fernley to Reno brought back.', ask: 'Please bring back the 6:15 morning bus from Fernley to Reno.', subject: 'Bring back the 6:15 morning bus from Fernley to Reno' };
    queue.push(out({ ...o, body: 'I want the 6:15 morning bus from Fernley to Reno brought back. The 6:15 morning bus from Fernley to Reno was how I got to work.' }), out({ ...o, body: 'That bus was how I got to work.' }));
    const r = await freeform(chat('To start: what is on your mind?', [['I want the 6:15 morning bus from Fernley to Reno brought back.', 'How has the loss of that bus route affected your commute?'], ['It was how I got to work.']]), 'the 6:15 morning bus from Fernley to Reno', 'bring back the 6:15 morning bus from Fernley to Reno', 'It was how I got to work.');
    expect(r.status).toBe(200);
    expect(r.json.body).toBe('That bus was how I got to work.');
  });
  it('still restores a first draft sentence of theirs when the final body holds none of theirs', async () => {
    const o = { opening: 'I support the cap on short-term rentals in Incline Village.', ask: 'Please pass the cap on short-term rentals.', subject: 'Pass the cap on short-term rentals in Incline Village' };
    // The retry leaves a body with only the campaign-free general claim; the first draft carried the person's own number.
    queue.push(out({ ...o, body: 'Our rent went up 40 percent in 2024 and my daughter had to move out.' }), out({ ...o, body: 'Landlords change their rents all the time and renters feel it.' }));
    const r = await freeform(chat('To start: what is on your mind?', [['I support the cap on short-term rentals in Incline Village. Our rent went up 40 percent in 2024 and my daughter had to move out.']]), 'the cap on short-term rentals', 'pass the cap', 'Our rent went up 40 percent in 2024 and my daughter had to move out.');
    expect(r.json.body).toMatch(/40 percent|daughter/);
  });
  it('sameFacts: 12 pairs, six restatements and six different sentences', () => {
    const same: [string, string][] = [
      ['That bus was how I got to work.', 'The 6:15 morning bus from Fernley to Reno was how I got to work.'],
      ['It was how I got to work.', 'That bus was how I got to work.'],
      ['My daughter is six and cannot swim.', 'My youngest daughter is six and cannot swim yet.'],
      ['We lost $310 in October.', 'In October we lost $310.'],
      ['The clinic closed last spring.', 'Last spring the clinic closed.'],
      ['I send $300 a month to my mother.', 'Every month I send $300 to my mother.'],
    ];
    const different: [string, string][] = [
      ['I take the bus to work.', 'The bus to work was late.'],
      ['That bus was how I got to work.', 'The bus stop is a mile from my house.'],
      ['My rent went up 40 percent.', 'My wife lost her job.'],
      ['I work nights at the hospital.', 'I work with the flu every winter.'],
      ['The pool has been closed for two summers.', 'My kids learned to swim at that pool.'],
      ['We lost $310 in October.', 'We lost the house in October.'],
    ];
    for (const [a, b] of same) expect(sameFacts(a, b), `${a} / ${b}`).toBe(true);
    for (const [a, b] of different) expect(sameFacts(a, b), `${a} / ${b}`).toBe(false);
  });
});

describe('item 2: a stated fact stays in the hand-off and is not flagged in the draft', () => {
  const es = 'Le mando $300 al mes a mi mamá en Michoacán y no quiero que le quiten parte de eso.';
  const first = `Quiero escribirle a mi senadora sobre el impuesto a las remesas. ${es}`;
  const msgs = [{ role: 'assistant', content: INTERVIEW_GREETING }, { role: 'user', content: first }, { role: 'assistant', content: '¿Qué quiere que haga su senadora al respecto?' }, { role: 'user', content: 'Que vote en contra del impuesto.' }];
  it('k5: personalWhy rebuilt from her sentence even though it holds "no quiero"', () => {
    const r = repairPersonalWhy('', { messages: msgs, ownTurns: [first, 'Que vote en contra del impuesto.'] }, 'es', false, 'que vote en contra del impuesto');
    expect(r.text).toBe(es);
    expect(r.changed).toBe('personalWhy filled from their sentences');
  });
  it('statesLifeFact: a want alone is a request, a fact with a want is theirs', () => {
    expect(statesLifeFact(es)).toBe(true);
    expect(statesLifeFact('I send $300 a month to my mom and I want it left alone.')).toBe(true);
    expect(statesLifeFact('Quiero que vote en contra del impuesto.')).toBe(false);
    expect(statesLifeFact('I want the county to cancel it.')).toBe(false);
    expect(repairPersonalWhy('', { messages: [msgs[0], { role: 'user', content: 'I want the county to cancel the roundabout.' }], ownTurns: ['I want the county to cancel the roundabout.'] }, 'en', false, 'cancel the roundabout').text).toBe('');
  });
  it('k5 draft: "my mother" for "mi mamá" is her own fact; one draft, no retry for it', async () => {
    translation = 'I send $300 a month to my mom in Michoacán and I do not want part of that taken away.';
    const o = { opening: 'I send $300 a month to my mother in Michoacán.', ask: 'Please vote against the remittance tax.', subject: 'Please vote against the remittance tax' };
    queue.push(out({ ...o, body: 'My mother in Michoacán counts on that money, and I do not want part of it taken away by a tax on remittances.' }));
    const r = await freeform(msgs as Line[], 'el impuesto a las remesas', 'que vote en contra del impuesto', es);
    expect(r.status).toBe(200);
    expect(calls.filter((c) => c.feature === 'core-message').length).toBe(1);
    expect(r.json.opening).toContain('my mother');
  });
  it('kinLicence: Spanish and nearby English kin words license each other', () => {
    expect(kinLicence('a mi mamá en Michoacán')).toContain('mother');
    expect(kinLicence('my mom')).toContain('mother');
    expect(kinLicence('mis hijos')).toContain('kids');
    expect(kinLicence('the bus was late')).toBe('');
  });
});

describe('item 3 and 4: no invented objection, a statistic as given', () => {
  const sick = { ...base, headline: 'Paid sick days for every Nevada worker', description: 'Ask your state legislators to pass AB 291, which gives every worker in Nevada at least five paid sick days a year.', bill_ref: 'AB 291', ask: 'Vote yes on AB 291.', message_template: 'Four in ten private-sector workers in Nevada have no paid sick days.\nWorkers without paid sick days are more likely to go to work with a contagious illness.\nRestaurants in cities with paid sick days saw no drop in jobs.' };
  it('the drafter prompt states a point on its own and gives two of the quoted lines as Wrong', async () => {
    queue.push(out({ body: 'I worked with the flu last winter. Four in ten private-sector workers in Nevada have no paid sick days. Restaurants in cities with paid sick days saw no drop in jobs.', opening: 'I am a line cook with no sick days.', ask: 'Please vote yes on AB 291.', subject: 'Line cook, no sick days' }));
    await camp(sick, ["I'm a line cook. No sick days.", 'I worked with the flu last winter.']);
    const sys = calls[0].system;
    expect(sys).toContain('A POINT IS STATED ON ITS OWN');
    expect(sys).toContain('Wrong: "Opponents sometimes say paid sick day laws hurt restaurant jobs, but restaurants in cities with paid sick days saw no drop in jobs."');
    expect(sys).toContain('Wrong: "Some employers worry that a law like this would cost jobs, but');
    expect(sys).toContain('WHEN A POINT ITSELF NAMES AN OPPOSING ARGUMENT AND ANSWERS IT');
    expect(sys).toContain('A CAMPAIGN STATISTIC IS STATED AS GIVEN');
  });
  it('a letter of the new shape (points as plain sentences woven beside his) ships in one draft', async () => {
    const body = 'I worked with the flu last winter. Four in ten private-sector workers in Nevada have no paid sick days. Workers without paid sick days are more likely to go to work with a contagious illness. I am a line cook and I have no sick days. Restaurants in cities with paid sick days saw no drop in jobs.';
    queue.push(out({ body, opening: "I'm a line cook with no sick days.", ask: 'Please vote yes on AB 291.', subject: 'Line cook, no sick days, worked with the flu' }));
    const r = await camp(sick, ["I'm a line cook. No sick days.", 'I worked with the flu last winter.']);
    expect(calls.length).toBe(1);
    expect(r.json.body).toContain('Restaurants in cities with paid sick days saw no drop in jobs.');
    expect(r.json.body).not.toMatch(/opponents|employers worry/i);
  });
  it('the claim judge is told to list an invented objection and a clause glued to a statistic', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('Opponents sometimes say paid sick day laws hurt restaurant jobs');
    expect(CLAIM_JUDGE_SYSTEM).toContain('A campaign statistic is stated as given');
    expect(CLAIM_JUDGE_SYSTEM).toContain('and that access depends on this land staying public');
    expect(CLAIM_JUDGE_SYSTEM).toContain('$400 million a year in Nevada on land like this');
  });
  it('an objection flagged by the judge is kept as a flag, a statistic with a clause too', async () => {
    const letter = "Opponents sometimes say paid sick day laws hurt restaurant jobs, but restaurants in cities with paid sick days saw no drop in jobs. Hunters and anglers spend more than $400 million a year in Nevada, and that access depends on this land staying public.";
    judgeOut = JSON.stringify({ unsupported: [{ sentence: 'Opponents sometimes say paid sick day laws hurt restaurant jobs, but restaurants in cities with paid sick days saw no drop in jobs.', part: 'objection nobody gave' }, { sentence: 'Hunters and anglers spend more than $400 million a year in Nevada, and that access depends on this land staying public.', part: 'clause added to a statistic' }], stance_ok: true });
    const v = await judgeClaims({ personTurns: ["I'm a line cook."], material: 'TALKING POINTS:\nRestaurants in cities with paid sick days saw no drop in jobs.\nHunters and anglers spend more than $400 million a year in Nevada.', position: 'support', letter });
    expect(v?.flagged.length).toBe(2);
  });
});

describe('item 10: the judge never lists the person\'s own words', () => {
  it('u2: "That said, I\'m half with you on this bill." is his "So I\'m half with you."', async () => {
    judgeOut = JSON.stringify({ unsupported: [{ sentence: "That said, I'm half with you on this bill.", part: 'the person opposes overall' }], stance_ok: false });
    const letter = "I don't want that land sold. That said, I'm half with you on this bill.";
    const v = await judgeClaims({ personTurns: ["I don't want the land around Gold Butte sold, we camp out there every spring. But I think the parcels near Mesquite should be sold. So I'm half with you."], material: '', position: 'oppose', letter });
    expect(v?.flagged).toEqual([]);
  });
  it('a sentence that adds a claim to his words is still listed', async () => {
    judgeOut = JSON.stringify({ unsupported: [{ sentence: "That said, I'm half with you because ranchers would lose grazing.", part: 'a reason he did not give' }], stance_ok: true });
    const v = await judgeClaims({ personTurns: ["So I'm half with you."], material: '', position: 'oppose', letter: "That said, I'm half with you because ranchers would lose grazing." });
    expect(v?.flagged.length).toBe(1);
  });
});

describe('item 6: a body with nothing of theirs gets the one block retry', () => {
  const pub = { ...base, direction: 'oppose', headline: "Keep Nevada's public land public", description: 'Ask your members of Congress to vote no on S. 1127, which would require the sale of 2 million acres of federal public land in Nevada to private buyers.', bill_ref: 'S. 1127', ask: 'Vote no on S. 1127.', bill_level: 'federal', target_level: 'federal', message_template: 'Hunters and anglers spend more than $400 million a year in Nevada.\nMore than 300 ranching families hold grazing permits on the land that would be sold.' };
  const mine = 'My family has cut firewood on that land outside Austin since the 1960s and it heats my house all winter.';
  it('s3: his one sentence is the opening, the body left is organization only: one retry names it', async () => {
    const o = { opening: mine, ask: 'Please vote no on S. 1127.', subject: 'Firewood from the land outside Austin' };
    queue.push(
      out({ ...o, body: `${mine}\n\nMore than 300 ranching families hold grazing permits on the land that would be sold. Hunters and anglers spend more than $400 million a year in Nevada. S. 1127 would require the sale of 2 million acres of federal public land in Nevada to private buyers.` }),
      out({ ...o, body: `The firewood is how the house is heated. Hunters and anglers spend more than $400 million a year in Nevada.\n\nMore than 300 ranching families hold grazing permits on the land that would be sold.` }),
    );
    const r = await camp(pub, ["I'm against S. 1127. I oppose selling it.", mine]);
    expect(calls.length).toBe(2);
    expect(calls[1].system).toMatch(/PASTED THE ORGANIZATION'S POINTS AS A BLOCK/);
    expect(r.json.body).toContain('The firewood is how the house is heated.');
  });
});

describe('item 7: the one question, and chat talk stays out of the hand-off', () => {
  const G: Line = { role: 'assistant', content: INTERVIEW_GREETING };
  const needs = (o: Record<string, unknown> = {}) => JSON.stringify({ issue: true, ask: true, personal: false, specific: false, issues: [], same_officials: true, stated: [], happened: 'no', affects: { yes: false, quote: '' }, ...o });
  const run = async (messages: Line[], o: { needs?: string; questions?: string[]; blocks?: string[] } = {}) => {
    const q = [...(o.questions ?? [])];
    const b = [...(o.blocks ?? [])];
    const log: { kind: string; system: string }[] = [];
    const t = await contactGuideTurn(messages, {
      complete: async (system, _m, _max, prefill) => {
        const text = systemText(typeof system === 'string' ? [{ text: system }] : system);
        log.push({ kind: prefill ? 'handoff' : 'question', system: text });
        return prefill ? (b.shift() ?? '') : (q.shift() ?? 'What do you want your officials to do about this?');
      },
      needsCall: async () => o.needs ?? needs(),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall: async () => '{"danger": false}',
    });
    return { t, log, payload: t.kind === 'handoff' && t.text ? tryParseInterviewResult(t.text) : null };
  };
  const block = (o: Record<string, string>) => '```json\n' + JSON.stringify({ ready: true, issue: 'the cap on short-term rentals in Incline Village', issueCategory: 'Housing', ask: '', personalWhy: '', suggestedTone: 'professional', ...o }) + '\n```';

  it('position and ask in the first message: the question is the add-why line, sent as the model wrote it', async () => {
    const r = await run([G, { role: 'user', content: "I'm against the cap on short-term rentals in Incline Village. The Washoe County Commission should vote it down." }], { questions: [JSON.stringify({ question: ADD_WHY_QUESTION.en, assumes: null })] });
    expect(r.t.kind).toBe('question');
    expect(r.t.text).toBe(ADD_WHY_QUESTION.en);
    expect(r.t.source).toBe('model');
    expect(r.log[0].system).toContain(ADD_WHY_QUESTION.en);
    expect(r.log[0].system).toContain('It takes for granted that it affects them');
  });
  it('a person who gave a story is not given the add-why line', () => {
    expect(buildQuestionOnlySystem('personal', { positionAsk: false })).not.toContain(ADD_WHY_QUESTION.en);
    expect(buildQuestionOnlySystem('personal', { positionAsk: true, lang: 'es' })).toContain(ADD_WHY_QUESTION.es);
  });
  it('the yes_no check lets only that exact line through', () => {
    const ctx = { earlier: [] as string[], ownTurns: ["I'm against the cap on short-term rentals."], lang: 'en' as const, expect: 'personal' as const };
    expect(questionFault(ADD_WHY_QUESTION.en, ctx)).toBeNull();
    expect(questionFault('Is there anything else you want to say?', ctx)?.code).toBe('yes_no');
    expect(questionFault(ADD_WHY_QUESTION.es, { ...ctx, lang: 'es', ownTurns: ['Estoy en contra del tope.'] })).toBeNull();
  });
  it('k2: "Please just send that." is never the ask and "Nothing personal to add." is never the why', async () => {
    const msgs: Line[] = [G, { role: 'user', content: "I'm against the cap on short-term rentals in Incline Village. The Washoe County Commission should vote it down." }, { role: 'assistant', content: ADD_WHY_QUESTION.en }, { role: 'user', content: 'Nothing personal to add. Please just send that.' }];
    const r = await run(msgs, { needs: needs({ personal: false }), blocks: [block({ ask: 'The Washoe County Commission should vote it down. Please just send that.', personalWhy: "I'm against the cap on short-term rentals in Incline Village. Nothing personal to add." })] });
    expect(r.payload?.ask).toBe('The Washoe County Commission should vote it down.');
    expect(r.payload?.personalWhy).not.toMatch(/nothing personal|send that/i);
  });
  it('isGuideChat takes a whole chat sentence and leaves a view with a decline in front of it', () => {
    for (const s of ['Please just send that.', 'No story.', 'Nothing personal to add.', 'Just send it.', "That's all."]) expect(isGuideChat(s), s).toBe(true);
    for (const s of ["No story, I just think it's the right call.", 'Please send that to the senator who voted no.', 'I want the county to send a crew.']) expect(isGuideChat(s), s).toBe(false);
  });
  it('repairAsk drops a send instruction from a model ask', () => {
    const r = repairAsk('Vote it down. Please just send that.', { messages: [{ role: 'user', content: 'Vote it down. Please just send that.' }], ownTurns: ['Vote it down. Please just send that.'] });
    expect(r.text).toBe('Vote it down.');
  });
  it('the hand-off prompt names these phrases as never part of ask or personalWhy', () => {
    const sys = buildQuestionOnlySystem('personal', {}) + systemText(buildInterviewSystemBlocksFor());
    expect(sys).toContain('please just send that');
    expect(sys).toContain('are never part of "ask" either');
  });
});

const buildInterviewSystemBlocksFor = () => buildInterviewSystemBlocks(1, false, { mode: 'handoff', missing: null, reason: 'budget', facts: [] } as never);

describe('item 8: the campaign chat in Spanish is usted in every verb', () => {
  it('the language block carries the wrong and right pair, for a Spanish campaign and for an English one', () => {
    for (const language of ['es', 'en']) {
      const blocks = buildCampaignGuideBlocks({ language, headline: 'Días de enfermedad pagados', description: 'x', is_official: false, opening_question: null } as never, null, { left: 1, asked: [], declined: [], facts: [], terse: false, hardship: false, missing: 'stake', hint: '' } as never);
      const text = blocks.map((b) => b.text).join('\n');
      expect(text).toContain('Wrong: "¿Cuánto tiempo llevas trabajando en la lavandería?" Right: "¿Cuánto tiempo lleva trabajando en la lavandería?"');
    }
  });
});

describe('item 9: the issue label may run to ten words', () => {
  const their = 'I oppose the new roundabout at Lemmon Drive and Sky Vista. The county should cancel it.';
  it('nine and ten words pass, eleven fail', () => {
    expect(issueFault('the new roundabout at Lemmon Drive and Sky Vista', { their, lang: 'en', mixed: false })).toBeNull();
    expect(issueFault('the new roundabout planned at Lemmon Drive and Sky Vista', { their, lang: 'en', mixed: false })).toBeNull();
    expect(issueFault('the new roundabout planned at Lemmon Drive and Sky Vista in Reno', { their, lang: 'en', mixed: false })).toMatch(/at most 10 words/);
  });
});
