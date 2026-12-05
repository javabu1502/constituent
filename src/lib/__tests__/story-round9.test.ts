import { describe, it, expect } from 'vitest';

// Round 9 story faults. The model is always mocked: nothing here reaches the network.
import { isAskDecline, isAskReply, askCandidate, draftHasAsk, foldText } from '../story-ask';
import { composeStory, shortAnswerContext, fixCaps, fixMoney } from '../story-compose';
import { storyGuideTurn } from '../story-guide-turn';
import { changedCountedNouns, } from '../story-faithful';
import { draftProblemDetails, tellerNotes, newProperNouns, titleCodeFaults, familyWordMismatches, repairDraft } from '../story-draft-check';
import { unsupportedSentences, contentStems } from '../story-faithful';
import { statedFactAsked, correctionFor, checkReply, pendingStated } from '../story-guide-guards';
import { deriveStoryExtras, isFirstPerson } from '../story-extras';
import { buildGuideBlocks, JUDGE_SYSTEM } from '../story-guide-prompt';
import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';

const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const ASKQ = 'What do you want decision-makers to understand or do about this?';

describe('fix 1: the ask is judged, not read off the first word', () => {
  it('"Don\'t ..." and "I don\'t know. <request>" are asks, not declines (the four round 9 replies)', () => {
    for (const reply of [
      "Don't let a town lose its only clinic. Or at least pay for the ride.",
      'dont take food from a kid over 14 dollars',
      "I don't know. It just shouldn't follow you around forever.",
      "I don't know. just pay people faster i guess",
    ]) {
      expect(isAskDecline(reply), reply).toBe(false);
      expect(isAskReply(reply), reply).toBe(true);
    }
  });
  it('a reply that is nothing but a decline is decided by code', () => {
    for (const reply of ['i dont know', 'nothing', 'no', 'not sure', "I don't know.", 'no sé', 'Honestly, I have nothing', 'idk really, thats not my area', "I don't know. I'm just telling you what happened."]) {
      expect(isAskDecline(reply), reply).toBe(true);
    }
  });
  it('askCandidate: the reply is handed on whole; only a bare decline is final', () => {
    const msgs = [g('Tell us.'), t('x '.repeat(40)), g(ASKQ), t("Don't let a town lose its only clinic.")];
    expect(askCandidate(msgs)).toEqual({ text: "Don't let a town lose its only clinic.", declined: false });
    expect(askCandidate([g('Tell us.'), t('x '.repeat(40)), g(ASKQ), t('i dont know')])).toEqual({ text: '', declined: true });
    expect(askCandidate([g('Tell us.'), t('x '.repeat(40))])).toEqual({ text: '', declined: false });
  });

  it('the Spanish ask line is found, so a Spanish teller\'s ask is judged and kept (s05)', () => {
    const es = [g('Hola'), t('cuando me dieron mi diagnostico no habia interprete'), g('¿Qué quiere que entiendan o hagan quienes toman decisiones sobre los intérpretes en los hospitales?'), t('que siempre haya un interprete. una niña no debería tener que decirle eso a su mamá')];
    expect(askCandidate(es)).toEqual({ text: 'que siempre haya un interprete. una niña no debería tener que decirle eso a su mamá', declined: false });
  });

  const clinic = [
    g('Tell us.'),
    t('Our clinic closed in March. My husband has dialysis three times a week and it is 95 miles each way now. He started skipping treatments and died in February.'),
    g(ASKQ),
    t("Don't let a town lose its only clinic. Or at least pay for the ride."),
  ];
  const draftNoAsk = 'Our clinic closed in March. My husband had dialysis three times a week, 95 miles each way. He started skipping treatments and died in February.';
  const draftAsk = `${draftNoAsk}\n\nI do not want a town to lose its only clinic, or at least I want the ride paid for.`;

  it('compose tells the model to judge the reply, quoting it, and keeps the ask the model returns', async () => {
    const seen: string[] = [];
    const r = await composeStory({
      messages: clinic, language: 'en', topic: ['rural clinics'],
      complete: async (blocks) => (seen.push(blocks.map((b) => b.text).join('\n')), JSON.stringify({ title: 'My husband died after our clinic closed', body: draftAsk, ask: "Don't let a town lose its only clinic. Or at least pay for the ride.", notes: [] })),
    });
    expect(seen[0]).toContain(`their reply was: "Don't let a town lose its only clinic.`);
    expect(seen[0]).not.toMatch(/They gave no ask/);
    expect(r.ok && r.body).toContain('only clinic');
    expect(seen).toHaveLength(1);
  });

  it('a pure decline: no ask sentence is asked for', async () => {
    const seen: string[] = [];
    await composeStory({
      messages: [...clinic.slice(0, 3), t('i dont know')], language: 'en', topic: ['rural clinics'],
      complete: async (blocks) => (seen.push(blocks.map((b) => b.text).join('\n')), JSON.stringify({ title: 'Our clinic closed', body: draftNoAsk, ask: null, notes: [] })),
    });
    expect(seen[0]).toMatch(/They gave no ask/);
  });

  it('the judgement missing from the JSON: the reply is kept as the ask', async () => {
    const r = await composeStory({
      messages: clinic, language: 'en', topic: ['rural clinics'],
      complete: async () => JSON.stringify({ title: 'Our clinic closed', body: draftAsk, notes: [] }),
    });
    expect(r.ok && r.body).toContain('only clinic');
  });
});

describe('fix 2: a dropped ask or number is one retry, never a deletion', () => {
  const night = [
    g('Hi.'),
    t('They cut the 18 bus at night and now I can\'t get home from work on it.'),
    g('How are you getting home from work now?'),
    t('Uber or Lyft. About $22 a night.'),
    g('Ok'),
    t('I work 5 nights a week so thats like $110 a week just to get home. I make $17 an hour.'),
    g(ASKQ),
    t('Bring back the late run. A lot of us at the hospital get off at 11.'),
  ];
  const with110 = 'They cut the 18 bus at night. I take Uber or Lyft home, about $22 a night. I work 5 nights a week, so that is $110 a week just to get home. I make $17 an hour.\n\nI want decision-makers to bring back the late run.';
  const without110 = 'They cut the 18 bus at night. I take Uber or Lyft home, about $22 a night. I work 5 nights a week. I make $17 an hour.\n\nI want decision-makers to bring back the late run.';

  it('a missing number is named once and the second draft is kept', async () => {
    let n = 0;
    const seen: string[] = [];
    const r = await composeStory({
      messages: night, language: 'en', topic: ['bus service'],
      complete: async (b) => (seen.push(b.map((x) => x.text).join('\n')), JSON.stringify({ title: 'T', body: n++ === 0 ? without110 : with110, ask: 'Bring back the late run.', notes: [] })),
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatch(/numbers the storyteller gave that the story leaves out: 110/);
    expect(seen[1]).toMatch(/their own arithmetic/i);
    expect(r.ok && r.body).toContain('$110 a week');
  });

  it('a missing ask is named once; if the retry is no better the better draft is kept and the ask goes back in their words', async () => {
    const noAsk = with110.replace(/\n\nI want.*$/, '');
    const seen: string[] = [];
    const r = await composeStory({
      messages: night, language: 'en', topic: ['bus service'],
      complete: async (b) => (seen.push(b.map((x) => x.text).join('\n')), JSON.stringify({ title: 'T', body: noAsk, ask: 'Bring back the late run.', notes: [] })),
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('the story leaves out what they want done: "Bring back the late run."');
    expect(r.ok && r.body).toContain('Bring back the late run.');
    expect(r.ok && r.body).toContain('$110 a week');
  });

  it('the better draft is kept even when it is the first', async () => {
    let n = 0;
    const r = await composeStory({
      messages: night, language: 'en', topic: ['bus service'],
      complete: async () => JSON.stringify({ title: 'T', body: n++ === 0 ? with110.replace('$17 an hour', '$17 an hour, which is a lot') : without110, ask: 'Bring back the late run.', notes: [] }),
    });
    expect(r.ok && r.body).toContain('$110 a week');
  });

  it('"so that" next to their own arithmetic is not an addition (the $110 sentence)', () => {
    const s = 'I work 5 nights a week, so that is $110 a week just to get home.';
    expect(unsupportedSentences(s, night.filter((m) => m.role === 'user').map((m) => m.content).join('\n'))).toEqual([]);
    // Without a number of theirs the link is still an addition.
    expect(unsupportedSentences('I took the bus, so that was not a simple arrangement.', 'I took the bus.').length).toBe(1);
  });

  it('"none yet" to "What work have you found since July?" is "I have not found work yet"', () => {
    const msgs = [g('Hi'), t('library closed saturdays now'), g('What work have you found since July?'), t('none yet')];
    const teller = 'library closed saturdays now\nnone yet';
    const body = 'The library is closed on Saturdays now. I have not found work yet.';
    expect(unsupportedSentences(body, teller).map((u) => u.sentence)).toContain('I have not found work yet.');
    expect(unsupportedSentences(body, teller, new Set(), '', shortAnswerContext(msgs))).toEqual([]);
    expect(draftProblemDetails(body, teller, 300, { questionContext: shortAnswerContext(msgs) }).map((p) => p.code)).not.toContain('unsupported');
  });

  it('an unaccented Spanish sentence is theirs, whichever side has the accents', () => {
    const teller = 'cuando el hospital me dio mi diagnostico no habia interprete';
    const body = 'Cuando el hospital me dio mi diagnóstico, no había intérprete.';
    expect(unsupportedSentences(body, teller)).toEqual([]);
    expect(contentStems('diagnóstico')).toEqual(contentStems('diagnostico'));
  });
});

describe('fix 4 (replay findings): titles', () => {
  it('a paraphrase after a link word ("after losing my warehouse job") is not an event for code to flag; the judge decides', () => {
    const said = ['I got laid off from the warehouse in March and filed for unemployment right away.', 'It took 11 weeks to get my first payment.'];
    expect(titleCodeFaults('I waited 11 weeks for unemployment after losing my warehouse job', said)).toEqual([]);
  });
  it('a retried or plain title is capitalised and asked for in the story language', async () => {
    const seen: string[] = [];
    const replies = [JSON.stringify({ true: false, fault: 'x', plain: 'eviction keeps me out of housing' }), JSON.stringify({ title: 'still bad' }), JSON.stringify({ true: false, fault: 'y', plain: 'eviction keeps me out of housing' })];
    let n = 0;
    const msgs = [g('Hi'), t('I have an eviction on my record from 2021 and I cannot get an apartment. Six places so far. I am on my cousin\'s couch with my daughter. It just should not follow you around.')];
    const r = await composeStory({
      messages: msgs, language: 'en', topic: ['eviction records'],
      complete: async () => JSON.stringify({ title: 'T', body: 'I have an eviction on my record from 2021 and I cannot get an apartment. Six places so far. I am on my cousin\'s couch with my daughter.', notes: [] }),
      judge: async (sys) => (seen.push(sys), replies[n++]),
    });
    expect(r.ok && r.title).toBe('Eviction keeps me out of housing');
    expect(seen[1]).toMatch(/in the language the story is written in/);
  });
});

describe('fix 3: no false "check this" note', () => {
  it('"Before" after "p.m." is not a name', () => {
    expect(newProperNouns('I clean at the hospital and my shift ends at 11 p.m. Before they cut the 18 bus at night, I took it home.', 'I clean at the hospital 11pm they cut the 18 bus at night I took it home')).toEqual([]);
  });
  it('"my sons lunch" does not make "son" a word they never used', () => {
    const p = draftProblemDetails('My son owes $14.60 for lunch.', 'my sons lunch is 14.60 in debt', 300, {});
    expect(p.map((x) => x.code)).not.toContain('gender');
    expect(tellerNotes(p, 'en')).toEqual([]);
  });
  it('a frequency word is never shown to the teller', () => {
    const p = draftProblemDetails('Saturday is my only day off, and I used to spend it at the library every week.', 'library closed saturdays now every saturday its my only day off', 300, {});
    expect(tellerNotes(p, 'en')).toEqual([]);
  });
  it('a real mismatch still is shown', () => {
    const p = draftProblemDetails('I pay 1500 a month.', 'I pay 1200 a month', 300, {});
    expect(tellerNotes(p, 'en').join(' ')).toMatch(/Check these numbers/);
  });
});

describe('fix 5: the already-said guard needs the answer to THAT question', () => {
  const msgs = [g('Hi'), t('They cut the 18 bus at night.'), g('How are you getting home?'), t('Uber or Lyft. About $22 a night.')];
  it('"How many nights a week do you work?" is not answered by "About $22 a night."', () => {
    expect(statedFactAsked('How many nights a week do you work?', msgs)).toBeNull();
    expect(checkReply('How many nights a week do you work?', { messages: msgs, lang: 'en' }).some((v) => v.guard === 'd')).toBe(false);
  });
  it('but it is answered by "I work 5 nights a week"', () => {
    expect(statedFactAsked('How many nights a week do you work?', [...msgs, t('I work 5 nights a week')])).not.toBeNull();
  });
});

describe('fix 6: the summary and quote get a limit each', () => {
  const body = 'They cut the 18 bus at night. I pay about $22 a night for Uber to get home. I want decision-makers to bring back the late run.';
  const quote = 'I want decision-makers to bring back the late run.';
  it('a summary call (30 ms) and a redaction call (60 ms) both finish inside a 50 ms limit per step', async () => {
    const out = await deriveStoryExtras(body, 'anonymous', 'Ana Lopez', {
      timeoutMs: 50,
      redactTimeoutMs: 200,
      complete: () => new Promise((res) => setTimeout(() => res(JSON.stringify({ pull_quote: quote, summary: 'A worker says the late bus was cut.' })), 30)),
      redact: () => new Promise((res) => setTimeout(() => res(JSON.stringify({ summary: 'A worker says the late bus was cut.' })), 60)),
    });
    expect(out.pull_quote).toBe('I pay about $22 a night for Uber to get home.');
    expect(out.summary).toBe('A worker says the late bus was cut.');
  });
  it('a redaction that is late costs the summary only, never the quote, and the raw summary is never stored', async () => {
    const out = await deriveStoryExtras(body, 'anonymous', null, {
      timeoutMs: 50,
      redactTimeoutMs: 40,
      complete: async () => JSON.stringify({ pull_quote: quote, summary: 'A worker says the late bus was cut.' }),
      redact: () => new Promise(() => undefined),
    });
    expect(out.summary).toBeNull();
    expect(out.pull_quote).toBe('I pay about $22 a night for Uber to get home.');
  });
});

describe('summary redaction (PR 88 check): its own instruction, and a result that is wrong is dropped, never cut', () => {
  const body = 'My husband has diabetes and we lost our insurance when the place where I worked closed. I want decision-makers to cap insulin costs.';
  const run = (summary: string, redacted: string | null, level: 'anonymous' | 'named' = 'anonymous') => {
    let sys = '';
    return deriveStoryExtras(body, level, 'Ana Ruiz', {
      complete: async () => JSON.stringify({ summary, pull_quote: 'I want decision-makers to cap insulin costs.' }),
      redact: async (s) => ((sys = s), redacted === null ? 'not json' : JSON.stringify({ summary: redacted })),
    }).then((o) => ({ ...o, sys }));
  };
  it('keeps a third-person redaction of the same length and gives the redaction its own instruction', async () => {
    const o = await run('A person whose husband has diabetes lost the family insurance when their workplace closed.', 'A person whose husband has diabetes lost the family insurance when their employer closed.');
    expect(o.summary).toBe('A person whose husband has diabetes lost the family insurance when their employer closed.');
    expect(o.sys).toMatch(/Remove identifying details only/);
    expect(o.sys).toMatch(/Keep it in the third person/);
    expect(o.sys).toMatch(/Add nothing/);
  });
  it('first person after redaction (p07, p03): null', async () => {
    expect((await run('A parent pays $1,360 a month for child care.', 'I pay $1,360 a month for child care for my two children.')).summary).toBeNull();
    expect((await run('A bus stop was removed and the child walks 2 miles.', 'A bus stop was removed, requiring my child to walk 2 miles each way.')).summary).toBeNull();
  });
  it('Spanish first person (p08, p09): null', async () => {
    expect((await run('Una familia perdió el seguro médico cuando cerró el lugar de trabajo.', 'Mi esposo tiene diabetes y perdimos el seguro médico cuando cerró el lugar donde yo trabajaba.')).summary).toBeNull();
    expect((await run('Una familia vive con moho en su apartamento.', 'Vivo en un apartamento con moho. Sigo buscando que se resuelva esta situación para proteger la salud de mi familia.')).summary).toBeNull();
  });
  it('lengthened by an invented sentence (p07): null', async () => {
    const pre = 'A parent pays $1,360 a month for child care, more than the $1,300 rent.';
    expect((await run(pre, `${pre} That increase has shaped every financial decision in the household and the family has felt it.`)).summary).toBeNull();
  });
  it('over the limit: whole sentences that fit, never a cut inside a word (p05)', async () => {
    const s1 = 'A home care worker lost hours when the agency cut her shifts and now earns about $900 a month less than before the change.';
    const long = `${s1} ${s1.replace('home care worker', 'worker')} ${s1.replace('home care worker', 'caregiver')}`;
    const o = await run(long, long);
    expect(o.summary === null || /[.!?]$/.test(o.summary!)).toBe(true);
    expect(o.summary === null || o.summary!.length <= 400).toBe(true);
  });
  it('a failed redaction call: null, never the raw summary', async () => {
    expect((await run('A parent pays $1,360 a month.', null)).summary).toBeNull();
  });
  it('named: no redaction call, the summary is kept', async () => {
    const o = await run('Ana Ruiz pays $1,360 a month for child care.', 'x', 'named');
    expect(o.summary).toBe('Ana Ruiz pays $1,360 a month for child care.');
    expect(o.sys).toBe('');
  });
});

describe('fix 7: the guide prompt lines', () => {
  const text = buildGuideBlocks({ headline: 'x', description: 'y', story_prompt: 'z', usage_statement: null }, { asked: [], declined: [], facts: [], words: 10, left: 3, terse: false, hardship: false, hint: null, lang: 'en' }).map((b) => b.text).join('\n');
  it('does not presuppose an outcome', () => expect(text).toMatch(/Do not presuppose an outcome they have not stated/));
  it('after a death: who was there, how long, what the teller was told', () => expect(text).toMatch(/do not ask about the person's health, their last days[^]*Ask who was there, how long it took, or what the teller was told/));
  it('a case, claim or application: how it ended, in the guide and the judge', () => {
    expect(text).toMatch(/turns on a case, a claim, a filing or an application, ask how it ended/);
    expect(JUDGE_SYSTEM).toMatch(/a case, a claim, a filing, an eviction record, a lawsuit, a charge or an application: how it ended/);
  });
  it('the either-or retry quotes the rejected clause and shows the first half', () => {
    const q = 'What did you do for work during those 7 months, or how did you manage financially?';
    const v = checkReply(q, { messages: [g('Hi'), t('I was out of work 7 months')], lang: 'en' }).filter((x) => x.guard === 'f');
    expect(v.length).toBeGreaterThan(0);
    const c = correctionFor(v, q);
    expect(c).toContain('The rejected clause is');
    expect(c).toContain('"What did you do for work during those 7 months?"');
  });
  it('the compose prompt carries the short-answer, arithmetic and title-noun lines', () => {
    expect(STORY_COMPOSE_PROMPT).toMatch(/A short answer takes its meaning from the question before it/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/Their own arithmetic/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/A number in the title keeps the noun they gave it/);
  });
});

describe('PR 88 check: item 2, a review still pending is open, not missing', () => {
  it('the guide prompt says a no-answer is the answer', () => {
    const text = buildGuideBlocks({ headline: 'x', description: 'y', story_prompt: 'z', usage_statement: null }, { asked: [], declined: [], facts: [], words: 10, left: 3, terse: false, hardship: false, hint: null, lang: 'en' }).map((b) => b.text).join('\n');
    expect(text).toMatch(/have not heard back, are still waiting or got no answer about something, that is the answer/);
  });
  it('the judge line says so', () => {
    expect(JUDGE_SYSTEM).toMatch(/have not heard back, are still waiting, got no answer, or that it is pending, how it stands is KNOWN \(still open\)/);
    expect(JUDGE_SYSTEM).toMatch(/never asks what they have heard about it/);
  });
});

describe('PR 88 check: item 3, the title judge and capitals', () => {
  it('the judge prompt accepts a faithful paraphrase and a repeat, and checks comparisons', async () => {
    let sys = '';
    await composeStory({
      messages: [g('Hi'), t('My brother died 16 days into waiting for his insurance approval. Child care is $1,360 a month, and our rent is $1,300.')], language: 'en', topic: ['x'],
      complete: async () => JSON.stringify({ title: 'My brother died 16 days into waiting for his insurance approval', body: 'My brother died 16 days into waiting for his insurance approval. Child care is $1,360 a month, and our rent is $1,300.', notes: [] }),
      judge: async (s) => ((sys = s), JSON.stringify({ true: true, fault: null, plain: 'x' })),
    });
    expect(sys).toMatch(/A faithful paraphrase is true \("sin reparar" for "no ha arreglado nada"\)/);
    expect(sys).toMatch(/died 16 days into waiting/);
    expect(sys).toMatch(/\$1,360 is not "the same as" a \$1,300 rent/);
  });
  it('a title the judge marks untrue (the $1,360 / $1,300 comparison) is retried', async () => {
    const replies = [JSON.stringify({ true: false, fault: 'the same as our rent', plain: 'Child care costs $1,360 a month' }), JSON.stringify({ title: 'Child care costs $1,360 a month and our rent is $1,300' }), JSON.stringify({ true: true, fault: null, plain: 'x' })];
    let n = 0;
    const body = 'Child care is $1,360 a month, and our rent is $1,300.';
    const r = await composeStory({
      messages: [g('Hi'), t('Child care is $1,360 a month, and our rent is $1,300.')], language: 'en', topic: ['x'],
      complete: async () => JSON.stringify({ title: 'Child care costs $1,360 a month, the same as our rent', body, notes: [] }),
      judge: async () => replies[n++],
    });
    expect(r.ok && r.title).toBe('Child care costs $1,360 a month and our rent is $1,300');
  });
  it('a place name keeps its capital in a retried or plain title (p09 "sparks")', () => {
    expect(fixCaps('Vivimos en un apartamento con moho en sparks', 'Vivimos en un apartamento con moho en Sparks. Mi hijo tiene asma.')).toBe('Vivimos en un apartamento con moho en Sparks');
    expect(fixCaps('the bus stop is gone', 'The bus stop is gone.')).toBe('the bus stop is gone');
  });
});

describe('PR 88 check: item 4, the ask is never printed twice', () => {
  const body = 'A bus stop was removed. I am late to work. I want decision-makers to put the stop back.';
  it('sees an ask already in the draft, whatever the case, punctuation or apostrophes', () => {
    expect(draftHasAsk(body, 'Put the stop back.')).toBe(true);
    expect(draftHasAsk('I want decision-makers to put the stop back!', 'put the STOP back')).toBe(true);
    expect(draftHasAsk('No dejen que la gente escoja entre la medicina y la comida.', 'no dejen que la gente escoja entre la medicina y la comida')).toBe(true);
    expect(foldText("Don’t  Let a TOWN, lose it")).toBe("don't let a town lose it");
    expect(draftHasAsk('Sentence one.', 'Put the stop back.')).toBe(false);
  });
  it('compose does not append what is there', async () => {
    const msgs = [g('Hi'), t('They removed the bus stop and I am late to work every day now.'), g('What do you want decision-makers to understand or do about this?'), t('Put the stop back.')];
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['bus'], complete: async () => JSON.stringify({ title: 'T', body, ask: 'Put the stop back.', notes: [] }) });
    expect(r.ok && (r.body.match(/put the stop back/gi) ?? []).length).toBe(1);
  });
});

describe('PR 88 check: item 5, a rejected yes/no question does not turn into an assumption', () => {
  it('a yes/no is a note, and the keep-subject retry line says to ask what happened with it', () => {
    const q = 'Have you had the hearing yet?';
    const v = checkReply(q, { messages: [g('Hi'), t('I appealed. It got denied again. Then I asked for a hearing.')], lang: 'en' });
    expect(v.find((x) => x.guard === 'j')?.tier).toBe('note');
    expect(correctionFor(v.filter((x) => x.tier !== 'note'), q, true)).toMatch(/Ask it again as one open question\. If the open form would take for granted that something happened, ask what happened with it\./);
  });
});

describe('PR 88 check: item 6, a Spanish "do not let" is an ask', () => {
  it('reads as an ask', () => {
    for (const r of ['No dejen que la gente tenga que escoger entre la medicina y la comida.', 'No permitan que cierren la clínica.', 'Que no suban más el precio de la insulina.']) {
      expect(isAskReply(r), r).toBe(true);
      expect(isAskDecline(r), r).toBe(false);
    }
    expect(isAskDecline('No sé')).toBe(true);
    expect(isAskDecline('no')).toBe(true);
  });
});

describe('PR 88 check: item 7, accents folded in the family-word note, note in the story language', () => {
  it('"ninos" typed without accents matches "niños"', () => {
    expect(familyWordMismatches('El cuarto de los niños tiene moho.', 'el cuarto de los ninos tiene moho')).toEqual([]);
  });
  it('a real Spanish mismatch gives a note with no English in it', () => {
    const p = draftProblemDetails('Mi hijo duerme ahí.', 'mi familia duerme ahi', 300, {});
    const note = tellerNotes(p, 'es').join(' ');
    expect(note).toMatch(/Revise estas palabras de familia/);
    expect(note).not.toMatch(/storyteller|never used/);
  });
});

describe('pass 2, item 1: a pending item is known, not missing', () => {
  const camp = { headline: 'Share your home care story', description: 'd', story_prompt: 'Tell us about home care.', usage_statement: null, language: 'en' as const };
  const base = [
    g('Hi'),
    t('My mom has Parkinsons and lives with me in Carson City. She had an aide through Medicaid 30 hours a week. In September they cut it to 18.'),
    g('What changed for your mom?'),
    t('The aide only comes mornings now. Mom is 81 and she cannot get out of the tub or cook alone, so somebody has to be there afternoons.'),
    g('Who is there with your mom now?'),
    t('Me. I cover 12 hours a week myself. I went from full time to 3 days a week at the dental office to do it.'),
    g('What is your situation now with your mom and your work?'),
    t('I am still at 3 days a week, which costs me about $900 a month in pay. I asked for a review of her hours in October and have not heard back.'),
  ];
  it('pendingStated finds English and Spanish statements', () => {
    expect(pendingStated(base)).toMatch(/have not heard back/);
    for (const x of ['I still have not heard back about the renewal.', 'No me han contestado.', 'Sigue en trámite.', 'Sigo esperando.', 'Still waiting on the county.', 'No answer so far.', "I haven't heard anything"]) expect(pendingStated([t(x)]), x).not.toBeNull();
    expect(pendingStated([t('They cut the aide hours in September.')])).toBeNull();
  });
  it('a judge "next" about that item\'s outcome is treated as enough', async () => {
    const turn = await storyGuideTurn({
      campaign: camp, topic: 'home care hours', messages: base,
      judge: async () => JSON.stringify({ enough: false, next: 'what became of the October review request' }),
      complete: async () => JSON.stringify({ question: 'What would you tell someone about this?', assumes: null }),
    });
    expect(turn.judged?.enough).toBe(true);
    expect(turn.kind).toBe('ask');
  });
  it('a judge "next" about something else still stands', async () => {
    const turn = await storyGuideTurn({
      campaign: camp, topic: 'home care hours', messages: base,
      judge: async () => JSON.stringify({ enough: false, next: 'how many hours the mother sleeps' }),
      complete: async () => JSON.stringify({ question: 'How many hours does she sleep?', assumes: null }),
    });
    expect(turn.judged?.enough).toBe(false);
  });
  it('a question asking what they heard, or whether it is back on, is a style fault with the exact correction', () => {
    for (const q of ['What did they tell you when you followed up on that October review request?', "Is your son's coverage back on now?", 'What have you heard about that October review since you asked for it?']) {
      const v = checkReply(q, { messages: base, lang: 'en' }).filter((x) => x.guard === 'l');
      expect(v.length, q).toBe(1);
      expect(v[0].tier).toBe('style');
      expect(correctionFor(v, q)).toContain('They said they have not heard back. Do not ask what they heard or whether it is resolved.');
    }
    expect(checkReply('How many hours a week do you cover yourself?', { messages: base, lang: 'en' }).some((x) => x.guard === 'l')).toBe(false);
    expect(checkReply("Is your son's coverage back on now?", { messages: [g('Hi'), t('His coverage stopped.')], lang: 'en' }).some((x) => x.guard === 'l')).toBe(false);
  });
});

describe('pass 2, item 2: title capitals and money as the teller wrote it', () => {
  it('a standalone i becomes I in an English retried title', async () => {
    const replies = [JSON.stringify({ true: false, fault: 'x', plain: 'p' }), JSON.stringify({ title: 'Landlord kept my $1400 deposit after i won in court' }), JSON.stringify({ true: true, fault: null, plain: 'p' })];
    let n = 0;
    const r = await composeStory({
      messages: [g('Hi'), t('My landlord kept my $1,400 deposit. I won in court.')], language: 'en', topic: ['x'],
      complete: async () => JSON.stringify({ title: 'T', body: 'My landlord kept my $1,400 deposit. I won in court.', notes: [] }),
      judge: async () => replies[n++],
    });
    expect(r.ok && r.title).toBe('Landlord kept my $1,400 deposit after I won in court');
  });
  it('fixMoney keeps the teller\'s form and never invents a symbol', () => {
    expect(fixMoney('Rent is $2300 a month', 'rent is 2300 de renta')).toBe('Rent is 2300 a month');
    expect(fixMoney('Rent is 2300 a month', 'I pay $2,300')).toBe('Rent is $2,300 a month');
    expect(fixMoney('They took $1400', 'They took $1,400')).toBe('They took $1,400');
    expect(fixMoney('A $12 fee', 'a $12 fee')).toBe('A $12 fee');
  });
  it('a Spanish title keeps its words', () => expect(fixCaps('Vivo en Sparks', 'Vivo en Sparks.')).toBe('Vivo en Sparks'));
  it('the title judge: the same fact from the teller\'s side is true', async () => {
    let sys = '';
    await composeStory({
      messages: [g('Hi'), t('I won in small claims in March and he still hasnt paid.')], language: 'en', topic: ['x'],
      complete: async () => JSON.stringify({ title: 'I won in small claims in March and still have not been paid', body: 'I won in small claims in March and he still has not paid.', notes: [] }),
      judge: async (s) => ((sys = s), JSON.stringify({ true: true, fault: null, plain: 'x' })),
    });
    expect(sys).toMatch(/The same fact in other words, or told from the teller's side, is true/);
    expect(sys).toMatch(/he still hasnt paid/);
  });
});

describe('pass 2, item 3: isFirstPerson matches pronouns only', () => {
  it('third person with a mine, a highway, a war, a quote and a name is not first person', () => {
    for (const x of [
      'A man says he and his wife work at a mine in Winnemucca and cannot afford rent.',
      'A woman drives I-80 to dialysis three times a week.',
      'A veteran of World War I era rules says nothing changed.',
      'A parent said the school told her "we cannot help you" and she left.',
      'Una familia vive cerca de Mi Casa en Reno y no tiene seguro.',
    ]) expect(isFirstPerson(x), x).toBe(false);
  });
  it('first person is still first person', () => {
    for (const x of ['I pay $1,360 a month for child care.', 'We lost our insurance.', 'A bus stop was removed, requiring my child to walk 2 miles.', 'Mi esposo tiene diabetes y perdimos el seguro.', 'Yo trabajo en el campo.', "I'm tired of waiting."]) expect(isFirstPerson(x), x).toBe(true);
  });
});

describe('pass 2, item 4: the count repair takes the noun from the same message', () => {
  it('"$1,400 deposit" is not rewritten with the next message\'s first word ("none")', () => {
    const teller = 'My landlord kept my $1,400\nnone. place was clean';
    expect(changedCountedNouns('My landlord kept my $1,400 deposit.', teller)).toEqual([]);
    expect(repairDraft('My landlord kept my $1,400 deposit. The place was clean.', [ 'My landlord kept my $1,400', 'none. place was clean' ]).body).toBe('My landlord kept my $1,400 deposit. The place was clean.');
  });
  it('a noun in the same message still repairs a changed count', () => {
    expect(changedCountedNouns('Eight families lost their spot.', 'Eight babies lost their spot.')).toHaveLength(1);
  });
});
