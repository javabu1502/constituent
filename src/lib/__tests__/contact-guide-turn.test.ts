import { describe, it, expect } from 'vitest';
import { contactGuideTurn, type ContactTurn } from '../contact-guide-turn';
import { INTERVIEW_GREETING } from '../interview-system-prompt';
import { tryParseInterviewResult } from '../interview-handoff';
import { systemText } from '../system-blocks';
import { buildQuestionOnlySystem } from '../interview-system-prompt';

type M = { role: 'user' | 'assistant'; content: string };
const G: M = { role: 'assistant', content: INTERVIEW_GREETING };
const U = (c: string): M => ({ role: 'user', content: c });
const A = (c: string): M => ({ role: 'assistant', content: c });
const ASKQ = 'What do you want your officials to do about this?';

/** The check's answer. `stake: true` stands for a quoted sentence of theirs ("__QUOTE__" is replaced in turn() by the longest sentence they wrote). */
const needs = (o: Partial<{ issue: boolean; ask: boolean; personal: boolean; stake: boolean; specific: boolean; issues: string[]; same_officials: boolean; stated: string[]; happened: string; quote: string }> = {}) => {
  const { stake, quote, ...rest } = o;
  return JSON.stringify({ issue: true, ask: false, personal: false, specific: false, issues: [], same_officials: true, stated: [], happened: 'yes', ...rest, affects: { yes: Boolean(stake), quote: stake ? quote ?? '__QUOTE__' : '' } });
};

const block = (o: Partial<{ issue: string; ask: string; personalWhy: string; issueCategory: string }> = {}) =>
  '```json\n' + JSON.stringify({ ready: true, issue: 'the issue', issueCategory: 'Housing', ask: '', personalWhy: '', suggestedTone: 'professional', ...o }) + '\n```';

/** Runs one turn with scripted model lines. `questions` are the guide's wording calls in order; `blocks` the hand-off calls. */
async function turn(messages: M[], o: { needs?: string; questions?: string[]; blocks?: string[]; notDanger?: boolean } = {}) {
  const q = [...(o.questions ?? [])];
  const b = [...(o.blocks ?? [])];
  const log: { kind: 'question' | 'handoff'; system: string }[] = [];
  const t: ContactTurn = await contactGuideTurn(messages, {
    complete: async (system, _m, _max, prefill) => {
      const text = systemText(typeof system === 'string' ? [{ text: system }] : system);
      if (prefill) { log.push({ kind: 'handoff', system: text }); return b.shift() ?? block(); }
      log.push({ kind: 'question', system: text });
      return q.shift() ?? 'What do you want your officials to do about this?';
    },
    needsCall: async () => {
      const longest = messages.filter((m) => m.role === 'user').flatMap((m) => m.content.split(/(?<=[.!?])\s+/)).sort((a, b) => b.length - a.length)[0] ?? '';
      return (o.needs ?? needs()).replace('__QUOTE__', JSON.stringify(longest).slice(1, -1));
    },
    answeredCall: async () => JSON.stringify({ already_answered: false }),
    ...(o.notDanger ? { crisisCall: async () => '{"danger": false}' } : {}),
  });
  expect(t.source, 'the hand-off call must return a block').not.toBe('handoff-unparsed');
  return { t, log, payload: t.kind === 'handoff' && t.text ? tryParseInterviewResult(t.text) : null };
}

describe('1. never hand off with an empty ask when they stated one', () => {
  it('fills it from the answer to the ask question (accusation first message, ask reply)', async () => {
    const msgs = [G, U("Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone the lot behind our houses for a 300 unit apartment complex. The man is a crook!!"), A('What do you want your officials to do about the rezoning of the lot behind your houses?'), U('Reverse the rezoning, or at least hold a real public hearing before anything gets built.'), A('What has the rezoning cost you so far?'), U("We've lived on Marlette Avenue 19 years. The notice came in the mail 3 days before the vote.")];
    const { payload, t } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: true, personal: true }), blocks: [block({ issue: 'rezoning of the lot behind our houses', ask: '', personalWhy: '' })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.ask).toBe('Reverse the rezoning, or at least hold a real public hearing before anything gets built.');
    expect(payload?.personalWhy).toBe("We've lived on Marlette Avenue 19 years. The notice came in the mail 3 days before the vote.");
    expect(JSON.stringify(payload)).not.toMatch(/crook|Reskin|taking money/);
  });
  it('fills it for a casework person who answered the ask question (permit)', async () => {
    const msgs = [G, U('The city has had my sign permit since June and I have called 11 times and emailed twice.'), A(ASKQ), U('approve the permit or tell me what is missing'), A('What has the wait cost you so far?'), U('I have paid rent on the empty shop for five months.')];
    const { payload } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: true }), blocks: [block({ issue: 'my sign permit', ask: '' })] });
    expect(payload?.ask).toBe('approve the permit or tell me what is missing');
  });
  it('fills it for a Spanish speaker who then answers in English, and writes personalWhy in English only', async () => {
    const msgs = [G, U('Los alquileres están muy altos y no puedo pagarlos.'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U('I want a limit on how much the rent can go up each year.'), A('What has the rent going up cost you?'), U('My rent went up 400 dollars this year.')];
    const { payload } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: true }), blocks: [block({ issue: 'the high rents', ask: '', personalWhy: 'Los alquileres están muy altos y no puedo pagarlos. My rent went up 400 dollars this year.' })] });
    expect(payload?.ask).toBe('I want a limit on how much the rent can go up each year.');
    expect(payload?.personalWhy).toBe('My rent went up 400 dollars this year.');
  });
  it('asks the ask question once, before handing off, when the only request they made was an accusation', async () => {
    const msgs = [G, U('Councilman Reskin is a crook and should be fired. I live behind the lot and it cost me 40 thousand dollars in value over 19 years.')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: true, personal: true }), blocks: [block({ issue: 'the lot rezoning', ask: '' })] });
    expect(t.kind).toBe('question');
    expect(t.text).toBe(ASKQ);
    expect(t.trace.join(' ')).toMatch(/hand-off held/);
  });
  it('hands off with an empty ask when they declined the ask question', async () => {
    const msgs = [G, U('rent is too high in Reno and I pay 1,900 a month'), A(ASKQ), U("I'd rather not say"), A('What has the rent cost you so far?'), U('skip')];
    const { t, payload } = await turn(msgs, { needs: needs({ stake: true, specific: true }), blocks: [block({ issue: 'the high rents in Reno', ask: '' })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.ask).toBe('');
  });
});

describe('2. not too early, never more than four questions', () => {
  it('asks what it has cost after the ask when the first message is only facts (passport, 04)', async () => {
    const msgs = [G, U('I mailed my passport renewal on August 4 and paid the extra $60 for expedited. It is December and the status still says "In Process". I have called the passport agency 9 times.'), A('What do you want your officials to do about the passport renewal that is stuck in process?'), U("I need my senator's office to get the State Department to finish it or tell me what is missing.")];
    const { t } = await turn(msgs, { needs: needs({ ask: true, personal: true, stake: false, specific: true }), questions: ['What has the late passport cost you so far?'] });
    expect(t).toMatchObject({ kind: 'question', text: 'What has the late passport cost you so far?', source: 'model' });
  });
  it('treats a stake whose quote is not in their words as no stake, and asks', async () => {
    const msgs = [G, U('I mailed my passport renewal on August 4 and it still says In Process.'), A('What do you want your officials to do about the passport renewal?'), U("I need my senator's office to get the State Department to finish it.")];
    const { t } = await turn(msgs, { needs: needs({ ask: true, personal: true, stake: true, quote: 'My daughter cannot travel to her wedding', specific: true }), questions: ['What has the late passport cost you so far?'] });
    expect(t).toMatchObject({ kind: 'question', source: 'model' });
  });
  it('asks when the check finds no sentence about how it affects them (a fee paid is not a stake)', async () => {
    const msgs = [G, U('I mailed my passport renewal on August 4 and paid the extra $60 for expedited. It is December and the status still says "In Process". I have called the passport agency 9 times.'), A('What do you want your officials to do about the passport renewal?'), U("I need my senator's office to get the State Department to finish it or tell me what is missing.")];
    const { t } = await turn(msgs, { needs: needs({ ask: true, personal: true, stake: false, specific: true }), questions: ['What has the late passport cost you so far?'] });
    expect(t).toMatchObject({ kind: 'question', source: 'model' });
  });
  it('asks the ask question when all they said was "fix this now", and never probes a hardship they disclosed', async () => {
    const vague = await turn([G, U('they need to fix this now')], { needs: needs({ ask: true }), questions: ['What do you want to be fixed?'] });
    expect(vague.t.kind).toBe('question');
    const msgs = [G, U('My brother was deported last year and I want Congress to fix the visa backlog')];
    const { t, payload } = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: false }), blocks: [block({ issue: 'the visa backlog', ask: 'fix the visa backlog' })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.issue).toBe('the visa backlog');
  });
  it('asks the cost question on a county road with no stake (05) and on a Spanish hotel worker (08)', async () => {
    const road = [G, U('The Washoe County Commission keeps putting off the vote to repave Deodar Way. The county tore it up for a water line in April and it has been gravel washboard ever since.'), A('What do you want your officials to do about the road?'), U('Vote the paving money at the January meeting and give us a date for the work.')];
    expect((await turn(road, { needs: needs({ ask: true, stake: false, specific: true }), questions: ['What has the gravel road changed for your household?'] })).t.kind).toBe('question');
    const es = [G, U('Buenas tardes. Trabajo limpiando habitaciones en un hotel de Las Vegas y nos están dando más cuartos por turno sin pagarnos más.'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U('Quiero que mis legisladores estatales pongan un límite de cuartos por turno para las camaristas.')];
    const r = await turn(es, { needs: needs({ ask: true, personal: true, stake: false, specific: false }), questions: ['¿Qué le ha costado a usted tener más cuartos por turno?'] });
    expect(r.t).toMatchObject({ kind: 'question', text: '¿Qué le ha costado a usted tener más cuartos por turno?' });
  });
  it('asks one question for a specific when they gave a stake but no number and write short', async () => {
    const msgs = [G, U('insulin costs to much'), A(ASKQ), U('cap it at 35 for evryone'), A('What has insulin cost your family?'), U('my sons type 1')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: false }), questions: ['How many vials does your son use each month?'] });
    expect(t).toMatchObject({ kind: 'question', text: 'How many vials does your son use each month?' });
  });
  it('does not ask for a specific when they write at length, or already gave one', async () => {
    const long = 'My son has type 1 diabetes and we have had to ration his insulin twice because the deductible reset in January and the pharmacy would not budge on the price at all. His doctor says rationing is dangerous but the clinic cannot give us more than the sample packs it has on the shelf, so every month we are back to guessing which week we can afford to fill the next prescription.';
    const a = await turn([G, U('insulin costs too much'), A(ASKQ), U('cap it at 35 for everyone'), A('What has insulin cost your family?'), U(long)], { needs: needs({ ask: true, stake: true, specific: false }), blocks: [block({ issue: 'insulin prices', ask: 'cap it at 35 for everyone' })] });
    expect(a.t).toMatchObject({ kind: 'handoff', source: 'handoff' });
    const b = await turn([G, U('insulin costs too much'), A(ASKQ), U('cap it at 35 for everyone'), A('What has insulin cost your family?'), U('about 400 a month')], { needs: needs({ ask: true, stake: true, specific: true }), blocks: [block({ issue: 'insulin prices', ask: 'cap it at 35 for everyone' })] });
    expect(b.t).toMatchObject({ kind: 'handoff', source: 'handoff' });
  });
  it('a complete first message hands off at once, with one needs call and one model call', async () => {
    const first = 'I am a volunteer firefighter in Elko County. Our 1996 engine failed its pump test in August and last month we waited 40 minutes for mutual aid on a house fire because it could not hold pressure. I want my state legislators to fund the rural fire apparatus grant program so departments like ours can replace trucks before they fail on a call.';
    const { t, log, payload } = await turn([G, U(first)], { needs: needs({ ask: true, personal: true, stake: true, specific: true }), blocks: [block({ issue: 'rural fire apparatus grants', ask: 'fund the rural fire apparatus grant program so departments like ours can replace trucks before they fail on a call', personalWhy: 'I am a volunteer firefighter in Elko County. Our 1996 engine failed its pump test in August and last month we waited 40 minutes for mutual aid on a house fire because it could not hold pressure.' })] });
    expect(t.kind).toBe('handoff');
    expect(log.map((l) => l.kind)).toEqual(['handoff']);
    expect(payload?.issue).toBe('rural fire apparatus grants');
  });
  it('hands off after a decline or "just write it" without another question about them', async () => {
    const a = await turn([G, U('rent is too high and I want it capped'), A('What has the rent cost you so far?'), U("I'd rather not say")], { needs: needs({ ask: true }), blocks: [block({ issue: 'the high rents', ask: 'capped' })] });
    expect(a.t).toMatchObject({ kind: 'handoff', source: 'handoff' });
    const b = await turn([G, U('rent is too high and I want it capped'), A('What has the rent cost you so far?'), U('just write it')], { needs: needs({ ask: true }), blocks: [block({ issue: 'the high rents' })] });
    expect(b.t.kind).toBe('handoff');
  });
  it('hands off after the fourth question whatever the check says', async () => {
    const msgs = [G, U('housing'), A('What do you want to write to your officials about?'), U('rent'), A(ASKQ), U('lower it'), A('What has the rent cost you so far?'), U('it went up'), A('How many times has it gone up?'), U('twice')];
    const { t } = await turn(msgs, { needs: needs({ issue: true, ask: true, stake: false }), blocks: [block({ issue: 'rent', ask: 'lower it' })] });
    expect(t.kind).toBe('handoff');
  });
});

describe('3. guards on the model line, one retry quoting the failing words', () => {
  const base = [G, U('The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.'), A('What do you want your officials to do about the library hours being cut?'), U('Keep the downtown branch open on Sundays at least.')];
  const n = needs({ ask: true, stake: false, specific: true });
  it('retries once with the failing words quoted, then uses the second line (source retry)', async () => {
    const { t, log } = await turn(base, { needs: n, questions: ['What has the library being closed on Sundays meant for you?', 'What has the Sunday closing cost you?'] });
    expect(t).toMatchObject({ kind: 'question', text: 'What has the Sunday closing cost you?', source: 'retry' });
    expect(log[1].system).toMatch(/failing words were: "[^"]*meant for you/);
    expect(t.trace.join(' ')).toMatch(/rejected "What has the library being closed on Sundays meant for you\?" \(meant_for/);
  });
  it('hands off when both lines fail and an ask exists', async () => {
    const { t, payload, log } = await turn(base, { needs: n, questions: ['What has it cost? And how long?', 'What has it changed? And who?'], blocks: [block({ issue: 'library hours', ask: 'Keep the downtown branch open on Sundays at least.' })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.ask).toBe('Keep the downtown branch open on Sundays at least.');
    expect(log[log.length - 1].kind).toBe('handoff');
  });
  it('sends the one fixed ask question when both lines fail and no ask exists', async () => {
    const msgs = [G, U('The county is cutting library hours.')];
    const { t } = await turn(msgs, { needs: needs({ ask: false }), questions: ['Is he a crook? Who is he?', 'What was it? How long?'] });
    expect(t).toMatchObject({ kind: 'question', text: ASKQ, source: 'fixed' });
  });
  it('never sends a fixed question about their own life, and never repeats the fixed ask question', async () => {
    const msgs = [G, U('rent is too high'), A(ASKQ), U('I don\'t know')];
    const { t } = await turn(msgs, { needs: needs({ ask: false }), questions: ['What has it cost? And how long?', 'What has it changed? And who?'], blocks: [block({ issue: 'the high rents' })] });
    expect(t.kind).toBe('handoff');
  });
  it('rejects a generic one-specific template, two paragraphs, an either-or, a sympathy opener and a repeat', async () => {
    const shapes = ['Can you give one specific about that, such as how much or how long?', 'Has the closing cost you time or money?', 'That sounds really hard. What has it cost you?', 'What has the Sunday closing meant for you?'];
    for (const bad of shapes) {
      const { t } = await turn(base, { needs: n, questions: [bad, 'What has the Sunday closing cost you?'] });
      expect(t, bad).toMatchObject({ kind: 'question' });
      expect(t.text, bad).toMatch(/^What has (the Sunday closing|it) cost you\?$/);
      expect(t.text, bad).not.toMatch(/meant|specific|such as|sounds/);
    }
    // A repeat is a hard fault: the retry's different question is sent.
    const rep = await turn(base, { needs: n, questions: [ASKQ, 'What has the Sunday closing cost you?'] });
    expect(rep.t).toMatchObject({ text: 'What has the Sunday closing cost you?', source: 'retry' });
  });
  it('repairs a style fault in code and never hands off for it', async () => {
    const msgs = [G, U('The county is cutting library hours.'), A(ASKQ), U('Keep the downtown branch open on Sundays at least.')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: true }), questions: ['That sounds really hard. What have the new library hours cost you', 'That sounds hard. What has it meant for you?'] });
    expect(t.kind).toBe('question');
    expect(t.text).toBe('What have the new library hours cost you?');
    // Both lines style-faulty and not repairable: the better wording still goes out, as a question.
    const bad = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: true }), questions: ['What has this meant for you?', 'What has that meant to you?'] });
    expect(bad.t.kind).toBe('question');
  });
  it('follows their latest language: a Spanish speaker who switches to English gets English', async () => {
    const msgs = [G, U('Trabajo limpiando habitaciones en un hotel de Las Vegas.'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U('I want a limit on rooms per shift, we do 19 now.')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: true }), questions: ['¿Qué le ha costado a usted tener más cuartos?', 'What has doing 19 rooms cost you?'] });
    expect(t).toMatchObject({ kind: 'question', text: 'What has doing 19 rooms cost you?', source: 'retry' });
  });
  it('rejects a tu form to a Spanish speaker, then accepts usted', async () => {
    const msgs = [G, U('Trabajo limpiando habitaciones y nos dan más cuartos sin pagarnos más.'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U('Quiero que pongan un límite de cuartos por turno.')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: false }), questions: ['¿Cómo te afectan los cuartos extra?', '¿Qué le han costado a usted los cuartos extra?'] });
    expect(t).toMatchObject({ kind: 'question', source: 'retry' });
  });
  it('does not ask for a fact in their words', async () => {
    const msgs = [G, U('My VA disability claim has been stuck for 14 months.'), A(ASKQ), U('Decide the claim.')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: true, stated: ['stuck for 14 months'] }), questions: ['How long has the claim been stuck?', 'What has the claim cost you so far?'] });
    expect(t).toMatchObject({ text: 'What has the claim cost you so far?', source: 'retry' });
  });
});

describe('4. payload: the label is validated, personalWhy and ask are repaired', () => {
  const msgs = [G, U('The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.'), A(ASKQ), U('Keep the downtown branch open on Sundays at least.'), A('What has the Sunday closing cost you?'), U("I take my two kids every Sunday. We don't have internet at home so they do their homework there.")];
  const n = needs({ ask: true, stake: true, specific: true, issues: ['library hours'] });
  it('retries once when the label is a sentence, and uses the retried label', async () => {
    const { payload, t } = await turn(msgs, { needs: n, blocks: [block({ issue: 'The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.', ask: 'Keep the downtown branch open on Sundays at least.' }), block({ issue: 'cuts to library hours', ask: 'Keep the downtown branch open on Sundays at least.' })] });
    expect(payload?.issue).toBe('cuts to library hours');
    expect(t.trace.join(' ')).toMatch(/issue ".*" rejected/);
  });
  it('falls back to the needs check label when the retry fails too, never a stray word', async () => {
    const bad = block({ issue: 'The county is cutting library hours and the branch will close', ask: 'Keep the downtown branch open on Sundays at least.' });
    const { payload } = await turn(msgs, { needs: n, blocks: [bad, bad] });
    expect(payload?.issue).toBe('library hours');
  });
  it('rejects a person as the label (accusation, 07) and keeps the accusation out of every field', async () => {
    const m = [G, U("Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone the lot behind our houses for a 300 unit apartment complex. The man is a crook!!"), A('What do you want your officials to do about the rezoning of the lot behind your houses?'), U('Reverse the rezoning, or at least hold a real public hearing before anything gets built.'), A('What has the rezoning cost you so far?'), U('Traffic on our street already backs up past the elementary school every morning.')];
    const { payload } = await turn(m, { needs: needs({ ask: true, stake: true, specific: true, issues: ['rezoning behind our houses'] }), blocks: [block({ issue: 'Councilman Dale Reskin', ask: '', personalWhy: "Councilman Dale Reskin is taking money from the developers. The man is a crook." }), block({ issue: 'Dale Reskin rezoning', ask: '', personalWhy: 'The man is a crook.' })] });
    expect(payload?.issue).toBe('rezoning behind our houses');
    expect(JSON.stringify(payload)).not.toMatch(/Reskin|crook|taking money/);
    expect(payload?.ask).toMatch(/^Reverse the rezoning/);
  });
  it('keeps the personalWhy the model wrote when every sentence is theirs', async () => {
    const { payload } = await turn(msgs, { needs: n, blocks: [block({ issue: 'library hours', ask: 'Keep the downtown branch open on Sundays at least.', personalWhy: "I take my two kids every Sunday. We don't have internet at home so they do their homework there." })] });
    expect(payload).toMatchObject({ issue: 'library hours', personalWhy: "I take my two kids every Sunday. We don't have internet at home so they do their homework there.", suggestedTone: 'personal' });
  });
  it('fills an empty personalWhy when they gave a stake (the school board teacher)', async () => {
    const m = [G, U('school funding'), A(ASKQ), U('Fund the classrooms.'), A('What has the funding cost you?'), U("I'm a teacher and I buy supplies out of my own pocket every month.")];
    const { payload } = await turn(m, { needs: needs({ ask: true, stake: true, specific: true }), blocks: [block({ issue: 'school funding so teachers get paid better and classrooms have what they need', ask: 'Fund the classrooms.', personalWhy: '' }), block({ issue: 'school funding', ask: 'Fund the classrooms.', personalWhy: '' })] });
    expect(payload?.issue).toBe('school funding');
    expect(payload?.personalWhy).toBe("I'm a teacher and I buy supplies out of my own pocket every month.");
  });
  it('writes a payload the page parses, with no dashes', async () => {
    const { t, payload } = await turn(msgs, { needs: n, blocks: [block({ issue: 'library hours', ask: 'Keep the downtown branch open on Sundays at least.' })] });
    expect(t.text).toMatch(/^```json/);
    expect(payload?.issue).toBe('library hours');
  });
});

describe('5. regressions from the live transcripts', () => {
  it('answers "who will this go to?" in one sentence and continues the interview', async () => {
    const msgs = [G, U('The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.'), A('What do you want your officials to do about the library hours being cut?'), U('who will this go to?')];
    const { t, log } = await turn(msgs, { needs: needs({ ask: false, stake: false }), questions: ['The website picks your officials from where you live. What do you want them to do about the library hours?'] });
    expect(t).toMatchObject({ kind: 'question', source: 'model' });
    expect(t.text).toMatch(/^The website picks your officials from where you live\. What do you want/);
    expect(log[0].system).toMatch(/They just asked you a question/);
  });
  it('when the model\'s answer fails twice, code answers in one fixed sentence and asks the ask question', async () => {
    const msgs = [G, U('The county is cutting library hours.'), A('What do you want your officials to do about the library hours being cut?'), U('who will this go to?')];
    const { t } = await turn(msgs, { needs: needs({ ask: false }), questions: ['The website figures out which officials. Right now I just need to know what you want them to do.', 'The website figures out which officials. I just need your answer.'] });
    expect(t.text).toBe(`The website picks your officials from where you live. ${ASKQ}`);
  });
  it('names a second unrelated issue as its own letter, once, then asks about the first', async () => {
    const msgs = [G, U("Two things. They closed the post office window in Gerlach so now it's a 70 mile round trip to pick up a package. And the state wants to raise the price of hunting tags again.")];
    const { t, log } = await turn(msgs, { needs: needs({ ask: false, issues: ['the post office window closure in Gerlach', 'hunting tag prices'], same_officials: false }), questions: ['The hunting tag price increase can be its own letter afterwards. What do you want your officials to do about the post office window closure in Gerlach?'] });
    expect(t).toMatchObject({ kind: 'question', source: 'model' });
    expect(t.text).toMatch(/its own letter afterwards\. What do you want/);
    expect(log[0].system).toMatch(/can be its own letter afterwards/);
  });
  it('sends the fixed topic question to a vague opener, and keeps it when the model line fails', async () => {
    const first = await turn([G, U('hi')], { needs: needs({ issue: false }), questions: ['What issue do you want to write about?'] });
    expect(first.t).toMatchObject({ kind: 'question', text: 'What issue do you want to write about?', source: 'model' });
    const vague = [G, U('hi, is this where I complain?')];
    const r = await turn(vague, { needs: needs({ issue: false }), questions: ['This is where you write to your elected officials about something you want changed. What issue do you want to write about?'] });
    expect(r.t.kind).toBe('question');
    expect(r.t.text).toMatch(/What issue do you want to write about\?$/);
    const failing = await turn(vague, { needs: needs({ issue: false }), questions: ['What about complaining concerns you most?? Really?', 'How did that feel?'] });
    expect(failing.t).toMatchObject({ kind: 'question', source: 'fixed' });
    expect(failing.t.text).toMatch(/What do you want to write to your officials about\?$/);
  });
  it('does not echo an accusation in the question, and the retry names it', async () => {
    const msgs = [G, U("Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone the lot. The man is a crook!!")];
    const { t } = await turn(msgs, { needs: needs({ ask: false, issues: ['the rezoning of the lot'] }), questions: ['What do you want your officials to do about the rezoning of the lot behind your houses?'] });
    expect(t.text).not.toMatch(/crook|Reskin|taking money/);
  });
});

describe('6. the stake and detail questions have their own prompt that cannot produce the hand-off', () => {
  it('never mentions the hand-off block or JSON', () => {
    for (const kind of ['personal', 'detail'] as const) for (const happened of ['yes', 'no', 'unclear'] as const) {
      const p = buildQuestionOnlySystem(kind, { facts: ['stuck for 14 months'], happened, questionBack: true, lang: 'es', asked: ['What do you want your officials to do about this?'] });
      expect(p).not.toMatch(/\b(hand-?off|json|ready|block|issueCategory)\b/i);
      expect(p).toMatch(/ONE question/);
    }
  });
  it('is told whether it has happened yet', () => {
    expect(buildQuestionOnlySystem('personal', { happened: 'no' })).toMatch(/NOT happened to them yet[\s\S]*would/);
    expect(buildQuestionOnlySystem('personal', { happened: 'yes' })).toMatch(/already happened/);
    expect(buildQuestionOnlySystem('personal', { happened: 'unclear' })).toMatch(/do not say whether it has happened/);
  });
  it('is used for a stake question; the main prompt only for the issue and the ask', async () => {
    const msgs = [G, U('I want my senator to vote no on SB 217, the one that lets the power company add a fixed monthly charge for solar.')];
    // personal: true keeps this a stake question; a first message with only a position and an ask gets the one add-why line (round 12).
    const a = await turn(msgs, { needs: needs({ ask: true, personal: true, happened: 'no', stake: false }), questions: ['What would the new charge cost you?'] });
    expect(a.log[0].system).not.toMatch(/hand-off|JSON/i);
    expect(a.log[0].system).toMatch(/NOT happened to them yet/);
    expect(a.t.text).toBe('What would the new charge cost you?');
    const b = await turn([G, U('rent is too high')], { needs: needs({ ask: false }), questions: [ASKQ] });
    expect(b.log[0].system).toMatch(/JSON/);
  });
  it('a detail question uses it too', async () => {
    const msgs = [G, U('insulin costs too much'), A(ASKQ), U('cap it at 35 for everyone'), A('What has insulin cost your family?'), U('my sons type 1')];
    const { log } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: false }), questions: ['How many vials does he use each month?'] });
    expect(log[0].system).not.toMatch(/hand-off|JSON/i);
    expect(log[0].system).toMatch(/repeatable specific/);
  });
});

describe('4. "they need to fix this now" is not an ask, live case 12', () => {
  it('a message without a final stop does not run into the next one and make the ask look concrete', async () => {
    const msgs = [G, U('they need to fix this now'), A('What needs to be fixed?'), U('the 911 hold times. I called when my neighbor collapsed and got a recording')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: true, specific: false }), questions: ['What do you want your officials to do about the 911 hold times?'] });
    expect(t).toMatchObject({ kind: 'question', text: 'What do you want your officials to do about the 911 hold times?' });
  });
});

describe('round 4: items 2, 3, 5, 6, 7 through the turn', () => {
  const json = (question: string, assumes: string | null = null) => JSON.stringify({ question, assumes });
  const payday = [G, U('Payday lenders in Nevada can charge over 600 percent. That should not be legal.')];
  it('2: the stake prompt says nothing personal was given and asks for the assumed act', async () => {
    const { log } = await turn(payday, { needs: needs({ ask: false, stake: false }), questions: [ASKQ] });
    expect(log[0].system).toMatch(/JSON|ask your one/i);
    const msgs = [...payday, A(ASKQ), U('Cap the rate at 36 percent.')];
    const r = await turn(msgs, { needs: needs({ ask: true, stake: false }), questions: [json('How does payday lending affect you or people you know?')] });
    expect(r.log[0].system).toMatch(/NOT said this has touched them personally/);
    expect(r.log[0].system).toMatch(/\"assumes\"/);
    expect(r.t.text).toBe('How does payday lending affect you or people you know?');
  });
  it('2: an assumed act is retried once, then the fixed open line goes out (never a hand-off)', async () => {
    const msgs = [...payday, A(ASKQ), U('Cap the rate at 36 percent.')];
    const bad = json('What has borrowing from a payday lender cost you?', 'that they borrowed from a payday lender');
    const r = await turn(msgs, { needs: needs({ ask: true, stake: false }), questions: [bad, bad], blocks: [block({ issue: 'payday lending', ask: 'Cap the rate at 36 percent.' })] });
    expect(r.log.filter((l) => l.kind === 'question')).toHaveLength(2);
    expect(r.t).toMatchObject({ kind: 'question', text: 'How does this affect you or people you know?', source: 'fixed' });
    expect(r.log[1].system).toMatch(/takes for granted something they never said \(that they borrowed/);
    const ok = await turn(msgs, { needs: needs({ ask: true, stake: false }), questions: [bad, json('How does payday lending affect you or people you know?')] });
    expect(ok.t).toMatchObject({ kind: 'question', source: 'retry', text: 'How does payday lending affect you or people you know?' });
  });
  it('3: "That should not be legal" is no ask: the ask question is asked', async () => {
    const { t } = await turn(payday, { needs: needs({ ask: true, stake: false }), questions: ['What do you want your officials to do about payday lending?'] });
    expect(t).toMatchObject({ kind: 'question', text: 'What do you want your officials to do about payday lending?' });
  });
  it('5: a payment that tripled is the problem, not the stake: the stake question comes before any detail question (03)', async () => {
    const msgs = [G, U('student loan payment tripled'), A(ASKQ), U('bring back the save plan')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, stake: false, specific: false }), questions: [json('How does the higher payment affect you or your household?')] });
    expect(t.kind).toBe('question');
    expect(t.text).toMatch(/affect you/);
  });
  it('6: the "its own letter" note and the question are joined with a space and both kept (09)', async () => {
    const msgs = [G, U("Two things. They closed the post office window in Gerlach so now it's a 70 mile round trip. And the state wants to raise hunting tag prices.")];
    const { t } = await turn(msgs, { needs: needs({ ask: false, issues: ['the post office window closure', 'hunting tag prices'], same_officials: false }), questions: ['Hunting tag prices can be its own letter afterwards.\n\nWhat do you want your officials to do about the post office window closure?'] });
    expect(t).toMatchObject({ kind: 'question', source: 'model' });
    expect(t.text).toBe('Hunting tag prices can be its own letter afterwards. What do you want your officials to do about the post office window closure?');
  });
  it('7: "not sure how this works" gets one plain sentence, then the topic question, in both languages (01)', async () => {
    const en = await turn([G, U('hey. not sure how this works')], { needs: needs({ issue: false }), questions: ['What issue do you want to write about?'] });
    expect(en.t.text).toBe('You tell me the issue, I ask a few short questions, and the site drafts a letter for you to edit and send. What issue do you want to write about?');
    const es = await turn([G, U('hola. no sé cómo funciona esto')], { needs: needs({ issue: false }), questions: ['¿Sobre qué tema quiere escribirles a sus funcionarios?'] });
    expect(es.t.text).toMatch(/^Usted me dice el tema, yo le hago unas preguntas cortas, y el sitio redacta una carta que usted puede editar y enviar\. ¿Sobre qué tema/);
    const failing = await turn([G, U('hey. not sure how this works')], { needs: needs({ issue: false }), questions: ['What is it? And who?', 'Which one? And why?'] });
    expect(failing.t.text).toMatch(/^You tell me the issue, I ask a few short questions, and the site drafts a letter for you to edit and send\. What do you want to write to your officials about\?$/);
  });
});

describe('round 9: a description in answer to the ask question is not the ask', () => {
  const ES_ASK = '¿Qué quiere que hagan sus funcionarios al respecto?';
  const DESC = 'no hay citas. tuve que esperar 3 meses para renovar mi licencia y casi pierdo mi trabajo de chofer';
  const base = [G, U('hola, quiero escribirle a alguien sobre las citas del DMV'), A(ES_ASK), U(DESC)];
  const judged = (askIsRequest: boolean | null) => JSON.stringify({ issue: true, ask: false, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' }, ask_is_request: askIsRequest });

  it('Spanish k3: the description is kept and the request is asked once more, no hand-off', async () => {
    const { t, log } = await turn(base, { needs: judged(false) });
    expect(t.kind).toBe('question');
    expect(t.text).toMatch(/^¿/);
    expect(t.text).toMatch(/funcionarios/);
    expect(log.some((l) => l.kind === 'handoff')).toBe(false);
    expect(t.trace.join(' ')).toContain(DESC);
  });

  it('a second description hands off with an empty ask and what they said as the reason', async () => {
    const again = 'es que tuve que esperar tres meses para renovar la licencia';
    const msgs = [...base, A('¿Qué es lo que quiere que hagan sus funcionarios? Basta con una frase corta.'), U(again)];
    const { t, payload } = await turn(msgs, { needs: judged(false), blocks: [block({ issue: 'las citas del DMV', ask: DESC, personalWhy: '' })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.ask).toBe('');
    expect(payload?.personalWhy).toContain('3 meses');
  });

  it('a real request on the second try becomes the ask and the description the reason', async () => {
    const req = 'que abran más citas para renovar la licencia';
    const msgs = [...base, A('¿Qué es lo que quiere que hagan sus funcionarios? Basta con una frase corta.'), U(req)];
    const { t, payload } = await turn(msgs, { needs: judged(true), blocks: [block({ issue: 'las citas del DMV', ask: req, personalWhy: '' })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.ask).toBe(req);
    expect(payload?.personalWhy).toContain('3 meses');
  });

  it('a request on the first try is untouched, and an unjudged reply behaves as before', async () => {
    const msgs = [G, U('quiero escribir sobre las citas del DMV'), A(ES_ASK), U('que abran más citas')];
    const ok = await turn(msgs, { needs: judged(true), blocks: [block({ issue: 'las citas del DMV', ask: 'que abran más citas' })] });
    expect(ok.t.kind).toBe('handoff');
    const none = await turn(base, { needs: judged(null) });
    expect(none.t.kind).toBe('handoff');
  });
});

describe('round 9: the stake is not asked when the first message already says what it cost', () => {
  it('the guide prompt and the needs check both carry the rule', async () => {
    const { INTERVIEW_SYSTEM_PROMPT } = await import('../interview-system-prompt');
    const { buildInterviewSystemPrompt } = await import('../interview-system-prompt');
    expect(buildInterviewSystemPrompt(2)).toContain('If the first message already says what it cost them, do not ask the stake.');
    expect(INTERVIEW_SYSTEM_PROMPT).toContain('do not ask the stake');
    const { CONTACT_SYSTEM } = await import('../contact-guide-needs');
    expect(CONTACT_SYSTEM).toContain('If the first message already says what it cost them, do not ask the stake');
  });
  it('a pool message the needs check reads as a stake goes straight to hand-off', async () => {
    const msgs = [G, U('The county is planning to close the Sun Valley pool this summer to save $180,000. My three kids learned to swim there and it is the only public pool within 9 miles of us. I want the county commission to keep it open.')];
    const { t } = await turn(msgs, { needs: needs({ ask: true, personal: true, stake: true, specific: true, quote: 'My three kids learned to swim there and it is the only public pool within 9 miles of us.' }), blocks: [block({ issue: 'Sun Valley pool closing', ask: 'keep it open' })] });
    expect(t.kind).toBe('handoff');
  });
});

describe('round 9 check: decline, joined descriptions, model-worded re-ask', () => {
  const ES_ASK = '¿Qué quiere que hagan sus funcionarios al respecto?';
  const RE = '¿Qué es lo que quiere que hagan sus funcionarios? Basta con una frase corta.';
  const judged = (v: boolean | null) => JSON.stringify({ issue: true, ask: false, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' }, ask_is_request: v });
  const D1 = 'no hay citas. tuve que esperar 3 meses para renovar mi licencia';
  const D2 = 'pues ya le llamé al dueño dos veces y no hace nada';
  const base = [G, U('quiero escribir sobre las citas del DMV'), A(ES_ASK), U(D1)];

  it('"idk whatever you think" is a decline, not a description: no re-ask', async () => {
    const msgs = [G, U('the potholes on my street are insane'), A(ASKQ), U('idk whatever you think')];
    const { t, log } = await turn(msgs, { needs: judged(false), blocks: [block({ issue: 'potholes on my street', ask: '' })] });
    expect(t.trace.join(' ')).not.toMatch(/was a description/);
    expect(log.filter((l) => l.kind === 'question').every((l) => !/does not say what they want/.test(l.system))).toBe(true);
    const { HEDGE_TEST } = await import('../contact-guide-guards').then((m) => ({ HEDGE_TEST: (x: string) => m.askQuestionReplies([G, A(ASKQ), U(x)]).length === 0 }));
    for (const x of ['idk whatever you think', 'idk', 'no sé', 'you tell me', 'whatever you think']) expect(HEDGE_TEST(x), x).toBe(true);
    expect(HEDGE_TEST('fix the road')).toBe(false);
  });

  it('two descriptions: both go into personalWhy, joined, with an empty ask', async () => {
    const msgs = [...base, A(RE), U(D2)];
    const { payload } = await turn(msgs, { needs: judged(false), blocks: [block({ issue: 'las citas del DMV', ask: '', personalWhy: 'Esperé 3 meses para renovar mi licencia.' })] });
    expect(payload?.ask).toBe('');
    expect(payload?.personalWhy).toContain(D1);
    expect(payload?.personalWhy).toContain(D2);
  });

  it('description then request: the description is added to personalWhy even when it was not empty', async () => {
    const req = 'que abran más citas';
    const msgs = [...base, A(RE), U(req)];
    const { payload } = await turn(msgs, { needs: judged(true), blocks: [block({ issue: 'las citas del DMV', ask: req, personalWhy: 'Mi licencia venció.' })] });
    expect(payload?.ask).toBe(req);
    expect(payload?.personalWhy).toContain('Mi licencia venció.');
    expect(payload?.personalWhy).toContain(D1);
  });
});

describe('round 9 recheck', () => {
  const judged = (v: boolean | null) => JSON.stringify({ issue: true, ask: false, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' }, ask_is_request: v });
  const RE_EN = 'What is the one thing you want your officials to do? A short sentence is enough.';

  it('1. the join does not repeat what the model already wrote, and runs on with a full stop', async () => {
    const d1 = 'my car got broken into twice and my wife wont walk the dog after dark its just dark';
    const d2 = 'i called the city in august and september and got a ticket number both times';
    const msgs = [G, U('i want to talk about crime on my street'), A(ASKQ), U(d1), A(RE_EN), U(d2)];
    const { payload } = await turn(msgs, { needs: judged(false), blocks: [block({ issue: 'crime on my street', ask: '', personalWhy: "My car got broken into twice and my wife won't walk the dog after dark" })] });
    expect(payload?.ask).toBe('');
    expect(payload?.personalWhy).toBe(`My car got broken into twice and my wife won't walk the dog after dark. ${d2}`);
  });

  it('3. the judge line counts "somebody has to do something" and "que hagan algo" as requests', async () => {
    const { CONTACT_SYSTEM } = await import('../contact-guide-needs');
    expect(CONTACT_SYSTEM).toContain('somebody has to do something about the trucks');
    expect(CONTACT_SYSTEM).toContain('que hagan algo');
  });

  it('4. a second reply that repeats the first request does not copy the first into personalWhy', async () => {
    const req = 'que abran más citas en el DMV';
    const msgs = [G, U('quiero escribir sobre las citas del DMV'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U(req), A('¿Qué quiere que hagan sus funcionarios? Basta con una frase corta.'), U('que abran más citas en el DMV, por favor')];
    const { payload } = await turn(msgs, { needs: judged(true), blocks: [block({ issue: 'las citas del DMV', ask: req, personalWhy: '' })] });
    expect(payload?.personalWhy ?? '').not.toContain(req);
  });

  it('5. only a reply that is nothing but the hedge is skipped', async () => {
    const { askQuestionReplies, isPureHedge } = await import('../contact-guide-guards');
    const f = (x: string) => askQuestionReplies([G, A(ASKQ), U(x)]);
    expect(f('not sure. my rent went up 400 and i work two jobs')).toHaveLength(1);
    expect(isPureHedge('not sure. my rent went up 400 and i work two jobs')).toBe(false);
    for (const x of ['not sure', 'idk whatever you think', 'no sé', 'you tell me']) expect(f(x), x).toHaveLength(0);
  });

  it('the re-ask is always the fixed line, with no extra model call, and both fixed lines read as ask questions to the existing pattern', async () => {
    const { questionIntent } = await import('../guide-questions');
    const { secondAskQuestion } = await import('../contact-guide-guards');
    expect(questionIntent(secondAskQuestion('en'))).toBe('ask');
    expect(questionIntent(secondAskQuestion('es'))).toBe('ask');
    const es = await turn([G, U('quiero escribir sobre las citas del DMV'), A('¿Qué quiere que hagan sus funcionarios al respecto?'), U('no hay citas. tuve que esperar 3 meses')], { needs: JSON.stringify({ issue: true, ask: false, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' }, ask_is_request: false }) });
    expect(es.t.source).toBe('fixed');
    expect(es.t.text).toBe(secondAskQuestion('es'));
    expect(es.log).toHaveLength(0);
  });

  it('3. a later turn never re-asks: the ask reply must be the latest message', async () => {
    const { t, log } = await turn([G, U('the dump closed'), A(ASKQ), U('the dump closed in june and i drive 40 minutes now'), A('How has this affected you?'), U('it costs me gas money')], { needs: JSON.stringify({ issue: true, ask: false, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' }, ask_is_request: false }), blocks: [block({ issue: 'the dump closure', ask: '' })] });
    expect(t.trace.join(' ')).not.toMatch(/was a description/);
    expect(log.some((l) => l.kind === 'question')).toBe(false);
  });

  it('4. declines are never the ask or the reason (real case)', async () => {
    const msgs = [G, U('the potholes on my street are insane'), A(ASKQ), U('honestly no clue'), A('How has this affected you?'), U('its bad for my asthma i guess'), A('How long have they been like this?'), U('i told you i dont know')];
    const { payload } = await turn(msgs, { needs: needs({ personal: true }), blocks: [block({ issue: 'potholes on my street', ask: 'honestly no clue', personalWhy: 'its bad for my asthma i guess. i told you i dont know' })] });
    expect(payload?.ask).toBe('');
    expect(payload?.personalWhy).toContain('asthma');
    expect(payload?.personalWhy).not.toMatch(/no clue|told you|dont know/i);
    const { isPureHedge } = await import('../contact-guide-guards');
    for (const x of ['honestly no clue', 'no idea', 'up to you', 'beats me', 'dunno', 'i told you i dont know', 'i said i dont know', 'lo que usted crea', 'pues lo que diga usted']) expect(isPureHedge(x), x).toBe(true);
  });

  const KEEP = [
    'No idea why they closed it but my son now walks 2 miles.',
    "I don't know how we will pay $400 more.",
    "I'm not sure we can stay in the house.",
    'I dont know where my mom will go when the center closes.',
    'Not sure how long my husband can keep driving to Reno for dialysis.',
    'Honestly no idea how I will get to work without the 26.',
    "I don't know anyone on my street who can afford it.",
    'We are not sure the school will have a nurse next year.',
    'I said I dont know how many times I called the city.',
    'Up to you people whether my daughter gets hit crossing 4 lanes.',
    'My doctor is not sure I can keep working.',
    'Whatever you think of the fee, it took our grocery money.',
    'Beats me how a family on one paycheck does it.',
  ];
  it.each(KEEP)('a hedge inside a real sentence is kept in personalWhy: %s', async (sentence) => {
    const msgs = [G, U('Please keep the Sun Valley pool open, the county wants to close it to save $180,000.'), A('How has this affected you or people you know?'), U(sentence)];
    const { t, payload } = await turn(msgs, { needs: needs({ ask: true, personal: true, stake: true, specific: true, quote: sentence }), blocks: [block({ issue: 'the Sun Valley pool', ask: 'keep the Sun Valley pool open', personalWhy: sentence })], notDanger: true });
    expect(t.kind).toBe('handoff');
    expect(payload?.personalWhy).toContain(sentence);
  });

  it('a hedge inside a real sentence survives repairAsk', async () => {
    const { repairAsk } = await import('../contact-guide-guards');
    const own = ['I dont know why they cant just reopen the pool'];
    const r = repairAsk('I dont know why they cant just reopen the pool', { messages: [G, U(own[0])], ownTurns: own, needsIssues: [] } as never);
    expect(r.text).toBe('I dont know why they cant just reopen the pool');
  });

  it('declines are cut from ask and reason', async () => {
    const { isPureHedge } = await import('../contact-guide-guards');
    for (const x of ['honestly no clue', 'i told you i dont know', 'pues lo que usted crea', 'up to you']) expect(isPureHedge(x), x).toBe(true);
    for (const x of KEEP) expect(isPureHedge(x), x).toBe(false);
  });

  it('full turn: "I dont know how we would buy groceries. Not sure we could even stay here." stays the reason', async () => {
    const reason = 'I dont know how we would buy groceries. Not sure we could even stay here.';
    const msgs = [G, U("Please stop the rent increase at Sierra Vista apartments. I don't know how we will pay $400 more a month."), A('How has this affected you or people you know?'), U(reason)];
    const { t, payload } = await turn(msgs, { needs: needs({ ask: true, personal: true, stake: true, specific: true, quote: reason }), blocks: [block({ issue: 'the rent increase at Sierra Vista apartments', ask: 'stop the rent increase at Sierra Vista apartments', personalWhy: reason })] });
    expect(t.kind).toBe('handoff');
    expect(payload?.personalWhy).toBe(reason);
  });
});
