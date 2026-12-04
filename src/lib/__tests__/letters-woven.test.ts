/**
 * PR 2, "woven points, the writer's standing, a subject that is true": the report's quoted failures for items g to m.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queue: string[] = [];
const systems: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (s: string, u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'YES';
      systems.push(`${s}\n${u}`);
      return queue.length > 1 ? queue.shift()! : queue[0];
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { writerStandings, standingOpening, subjectUnsupported, stripLetterProblems, letterProblems, cutBackKeepsPoint, pointBlockRun, type LetterContext } from '@/lib/letter-fidelity';
import { weavePlan, reorderBlock } from '@/lib/letter-weave';
import { buildEnvelope } from '@/lib/envelope';
import { checkWordRange } from '@/lib/__tests__/quality/checkers';

const out = (o: Record<string, unknown>) => JSON.stringify({ jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...o });
const base = { is_official: false, direction: 'support', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' };
const G = { role: 'assistant' as const, content: 'To start: how does it affect you?' };
const run = async (campaign: object, lines: string[], extra: Record<string, unknown> = {}) => {
  const interview = lines.flatMap((l, i) => [i === 0 ? G : { role: 'assistant' as const, content: 'What else?' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: lines.join('\n'), interview, ...extra } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as Record<string, string | null> };
};
beforeEach(() => { queue.length = 0; systems.length = 0; });

describe('h: the opening names who the writer is, from their own words', () => {
  it.each([
    [['I teach high school English and our counselors are stretched too thin.'], 'I teach high school English'],
    [['I run a childcare center and I cannot keep teachers at what I am able to pay.'], 'I run a childcare center'],
    [['Well I have been a volunteer EMT out here going on 9 years, and I drive the propane truck days.'], 'I have been a volunteer EMT going on 9 years'],
    [['I am a volunteer with the crew in Gerlach.'], 'I am a volunteer with the crew in Gerlach'],
    [['My dad served two tours in Iraq and got sick a few years after he came home.'], 'My dad served two tours in Iraq'],
    [['My dad is a veteran and I do his paperwork.'], 'My dad is a veteran'],
  ])('finds the standing in %j', (turns, phrase) => {
    expect(writerStandings(turns)[0]?.phrase).toBe(phrase);
  });
  it('does not read "I drive my mom to the VA" or "I ride the bus" as a job', () => {
    expect(writerStandings(['I drive my mom to the VA every week.', 'I ride the 11 bus to my job.'])).toEqual([]);
  });
  it('builds "I teach high school English in Reno and I am writing about ..."', () => {
    const st = writerStandings(['I teach high school English and our counselors are stretched too thin.'])[0];
    expect(standingOpening(st, { city: 'Reno', topic: 'school counselors' })).toBe('I teach high school English in Reno and I am writing about school counselors.');
    const rel = writerStandings(['My dad served two tours in Iraq.'])[0];
    expect(standingOpening(rel, { city: 'Elko', topic: 'S. 1972' })).toBe('I live in Elko, and my dad served two tours in Iraq and I am writing about S. 1972.');
  });
  const camp = { ...base, headline: 'More counselors in Nevada schools', description: 'Ask your state legislators to support SB 121, which funds more school counselors.', bill_ref: 'SB 121', ask: 'Vote yes on SB 121.', message_template: 'SB 121 pays for 300 more school counselors over two years.' };
  const body = 'I support SB 121. Our counselors are stretched too thin and students end up talking to me after class. SB 121 pays for 300 more school counselors over two years.';
  it('replaces the generic opening a model wrote with one built from the standing', async () => {
    queue.push(out({ body, subject: 'SB 121 and our counselors', opening: 'I am writing as your constituent about school counselors.', standing: 'I teach high school English', ask: 'Please vote yes on SB 121.' }));
    const r = await run(camp, ['I teach high school English and our counselors are stretched too thin. Students end up talking to me after class.'], { city: 'Reno' });
    expect(r.json.opening).toBe('I teach high school English in Reno and I am writing about school counselors.');
  });
  it('keeps a model opening that already carries it', async () => {
    queue.push(out({ body, subject: 'SB 121 and our counselors', opening: 'I teach high school English in Reno and I am writing about school counselors.', standing: 'I teach high school English', ask: 'Please vote yes on SB 121.' }));
    const r = await run(camp, ['I teach high school English and our counselors are stretched too thin.']);
    expect(r.json.opening).toBe('I teach high school English in Reno and I am writing about school counselors.');
    expect(systems[0]).toContain('"standing"');
  });
  it('a local official gets where they live and who they are in one opening', () => {
    const o = { id: 'a', name: 'Casey Lund', lastName: 'Lund', title: 'Council Member', level: 'local', party: 'I', state: 'NV' } as never;
    const env = buildEnvelope('Body here.', o, { intent: 'persuade', committeeName: null, verb: 'support', billRef: null, stageGoal: null, headline: 'Fare capping', senderName: 'Pat', city: 'Reno', stateCode: 'NV', zip: '89501', coreSubject: null, coreOpening: 'I run a childcare center and I am writing about child care.', coreAsk: null, campaignText: '', originalWords: null, signature: true } as never);
    expect(env.body).toContain('I run a childcare center in Reno, NV.');
  });
});

describe('g: the subject goes through the supported-claim check', () => {
  const dad = { supporter: 'My dad served two tours in Iraq and got sick a few years after he came home. I do his VA paperwork now.', allowed: 'S. 1972 Veterans exposed to toxins should not wait years for care' };
  const mom = { supporter: 'My daughter is on her phone all day. A teacher has emailed me twice. Her grades went from Bs to Cs. Last spring there was a lockdown.', allowed: 'SB 444 phones away during class' };
  it('flags the report\'s two invented subjects', () => {
    expect(subjectUnsupported("My dad's VA claims take over a year", dad).length).toBeGreaterThan(1);
    expect(subjectUnsupported('My daughter\'s grades dropped since phones came out in class', mom).length).toBeGreaterThan(1);
  });
  it('passes a subject made of the topic and what they said', () => {
    expect(subjectUnsupported('S. 1972: my dad served two tours in Iraq', dad)).toEqual([]);
    expect(subjectUnsupported('Groceries in our house cost a third more than in 2022', { supporter: 'Groceries in our house cost a third more than in 2022.', allowed: '' })).toEqual([]);
  });
  it('an invented subject is rebuilt in code from the bill reference and one stated fact', async () => {
    const camp = { ...base, bill_level: 'federal', target_level: 'federal', headline: 'Veterans should not wait years for care', description: 'Ask your senators to cosponsor S. 1972.', bill_ref: 'S. 1972', ask: 'Cosponsor S. 1972.', message_template: 'Veterans exposed to burn pits wait an average of 14 months for a decision on their claims.' };
    queue.push(out({ body: 'I support S. 1972. My dad served two tours in Iraq and got sick a few years after he came home. Veterans exposed to burn pits wait an average of 14 months for a decision on their claims.', subject: "My dad's VA claims take over a year", opening: 'I am writing as your constituent about veterans.', ask: 'Please cosponsor S. 1972.' }));
    const r = await run(camp, ['My dad served two tours in Iraq and got sick a few years after he came home.']);
    expect(r.json.subject).toBe('Please support S. 1972');
    expect(r.json.subject).not.toMatch(/over a year/);
  });
});

describe('i: weaving', () => {
  const points = ['Rural ambulance crews in our county are almost all volunteers.', 'The average response time outside town is 28 minutes.', 'Two of the county\'s six rural ambulances are more than 20 years old.', 'The budget item pays for four full-time paramedics.', 'It also replaces the two oldest ambulances.', 'The cost is $1.2 million a year, about 1 percent of the county budget.'];
  const turns = ['We are down to six volunteers from fourteen when I started.', 'Last winter a rollover on Highway 447 took us fifty two minutes to reach because the crew was out.', 'Our ambulance is a 2003 model with 310,000 miles.'];
  it('pairs each point with the sentence of theirs it relates to, or "no match"', () => {
    const plan = weavePlan(points, turns);
    expect(plan[0].sentence).toMatch(/six volunteers/);
    expect(plan[1].sentence).toMatch(/fifty two minutes/);
    expect(plan[2].sentence).toMatch(/2003 model/);
    expect(plan[5].sentence).toBeNull();
  });
  it('the drafting prompt carries the plan', async () => {
    const camp = { ...base, bill_level: 'state', headline: 'Fund rural ambulances', description: 'Ask the County Commission to fund ambulances.', bill_ref: null, ask: 'Fund it.', message_template: points.join('\n') };
    queue.push(out({ body: 'I want the county to fund rural ambulances. We are down to six volunteers from fourteen when I started. Rural ambulance crews in our county are almost all volunteers. Last winter a rollover on Highway 447 took us fifty two minutes to reach, and the average response time outside town is 28 minutes. Our ambulance is a 2003 model with 310,000 miles, and two of the six rural ambulances are over 20 years old. The budget pays for four full-time paramedics and replaces the two oldest ambulances. The cost is $1.2 million a year, about 1 percent of the county budget.', subject: 'Six volunteers where there were fourteen', opening: 'I am a volunteer with the crew and I am writing about ambulances.', ask: 'Please fund it.' }));
    await run(camp, turns);
    expect(systems[0]).toContain('WEAVING PLAN');
    expect(systems[0]).toContain('goes with their sentence: "We are down to six volunteers from fourteen when I started."');
    expect(systems[0]).toContain('no match');
  });
  it('moves whole point sentences next to the sentence they pair with when a block remains, and rewords nothing', () => {
    const ctx: LetterContext = { supporter: turns.join(' '), material: points.join('\n'), points };
    const body = 'I want the county to fund rural ambulances. We are down to six volunteers from fourteen when I started. Last winter a rollover on Highway 447 took us fifty two minutes to reach. Our ambulance is a 2003 model with 310,000 miles.\n\nRural ambulance crews in our county are almost all volunteers. The average response time outside town is 28 minutes. Two of the county\'s six rural ambulances are more than 20 years old.';
    expect(pointBlockRun(body, ctx)).not.toBeNull();
    const next = reorderBlock(body, weavePlan(points, turns), ctx);
    expect(pointBlockRun(next, ctx)).toBeNull();
    expect(next).toMatch(/six volunteers from fourteen when I started\. Rural ambulance crews in our county are almost all volunteers\./);
    expect([...body.matchAll(/[A-Z][^.]*\./g)].map((m) => m[0]).sort()).toEqual([...next.matchAll(/[A-Z][^.]*\./g)].map((m) => m[0]).sort());
  });
  it('when the block cannot be broken the body ships as it was', () => {
    const ctx: LetterContext = { supporter: turns.join(' '), material: points.join('\n'), points };
    const body = 'I want the county to fund ambulances and I have been at this a while now. Thank you for reading.\n\nThe budget item pays for four full-time paramedics. It also replaces the two oldest ambulances. The cost is $1.2 million a year, about 1 percent of the county budget.';
    expect(reorderBlock(body, weavePlan(points, turns), ctx)).toBe(body);
  });
  it('a paraphrase with a connecting clause is not sent back, and the clause is kept unless it brings a specific nobody gave', async () => {
    const vetPoints = ['Veterans exposed to burn pits and other toxins wait an average of 14 months for a decision on their claims.', 'S. 1972 adds conditions to the list the VA presumes are service-connected, so veterans do not have to prove the cause themselves.'];
    const ctx: LetterContext = { supporter: 'My dad served two tours in Iraq and got sick a few years after he came home.', material: vetPoints.join('\n'), billRef: 'S. 1972', points: vetPoints };
    const filler = 'Veterans exposed to burn pits wait an average of 14 months for a decision on their claims, and that long wait is why so many give up.';
    expect(letterProblems(filler, ctx)).toEqual([]);
    expect(stripLetterProblems(filler, ctx)).toBe(filler);
    const s = 'Veterans exposed to burn pits wait an average of 14 months for a decision on their claims, and that long wait is why 3,000 of them gave up last year.';
    const why = letterProblems(s, ctx)[0]?.why;
    expect(why).toBeTruthy();
    expect(cutBackKeepsPoint(s, why!, ctx)).toBe(true);
    expect(stripLetterProblems(s, ctx)).toBe('Veterans exposed to burn pits wait an average of 14 months for a decision on their claims.');
  });
});

describe('j: stance wording follows how firmly the person spoke', () => {
  const camp = { ...base, headline: 'Phones away during class: support SB 444', description: 'Ask your state legislators to support SB 444.', bill_ref: 'SB 444', ask: 'Vote yes on SB 444.', message_template: 'SB 444 keeps exceptions for medical needs and emergencies.' };
  const lines = ["I'm not totally sure about this but my daughter is on her phone all day.", 'A 40 minute lockdown last spring worries me, I want to reach her.'];
  const body = 'I think SB 444 would help my daughter, who is on her phone all day. A 40 minute lockdown last spring worries me because I want to reach her. SB 444 keeps exceptions for medical needs and emergencies.';
  it('tells the model to state a view with the doubt they expressed', async () => {
    queue.push(out({ body, subject: 'SB 444 and my daughter', opening: 'I am writing as your constituent about SB 444.', ask: 'Please vote yes on SB 444.' }));
    await run(camp, lines);
    expect(systems[0]).toContain('not certain');
    expect(systems[0]).toContain('"I think SB 444 would help"');
    expect(systems[0]).toMatch(/Never write that their concern/);
  });
  it('a certain person gets no hedging instruction', async () => {
    queue.push(out({ body, subject: 'SB 444 and my daughter', opening: 'I am writing as your constituent about SB 444.', ask: 'Please vote yes on SB 444.' }));
    await run(camp, ['I want phones put away in class. My daughter is on hers all day.']);
    expect(systems[0]).not.toContain('is not certain');
  });
  it('"so that concern is addressed" is cut unless they said it', () => {
    const ctx: LetterContext = { supporter: lines.join(' '), material: 'SB 444 keeps exceptions for medical needs and emergencies.', points: ['SB 444 keeps exceptions for medical needs and emergencies.'] };
    const s = 'SB 444 keeps exceptions for medical needs and emergencies, so that concern is addressed.';
    expect(stripLetterProblems(s, ctx)).toBe('SB 444 keeps exceptions for medical needs and emergencies.');
    expect(stripLetterProblems(s, { ...ctx, supporter: `${ctx.supporter} That concern is addressed.` })).toBe(s);
  });
});

describe('verdict clauses on an opposing argument', () => {
  const pts = ['Opponents say chickens attract rats.', 'The ordinance requires feed to be kept in sealed containers and coops to be cleaned weekly.', 'A hen is quieter than a barking dog, and the ordinance bans roosters.'];
  const ctx: LetterContext = { supporter: 'I want four hens in my yard. Code enforcement told me in March I would be fined $250.', material: 'Let residents keep a few backyard hens.', points: pts };
  it('trims "which addresses that concern" and keeps the point', () => {
    const s = 'The ordinance requires feed to be kept in sealed containers and coops to be cleaned weekly, which addresses that concern.';
    expect(stripLetterProblems(s, ctx)).toBe('The ordinance requires feed to be kept in sealed containers and coops to be cleaned weekly.');
  });
  it('trims "the rooster ban addresses the loudest concern directly"', () => {
    const s = 'A hen is quieter than a barking dog, and the rooster ban addresses the loudest concern directly.';
    expect(stripLetterProblems(s, ctx)).toBe('A hen is quieter than a barking dog.');
  });
  it('trims "the ordinance answers that too:" and keeps the point after the colon', () => {
    const s = 'Others say hens attract rats, and the ordinance answers that too: feed must be kept in sealed containers and coops cleaned weekly.';
    expect(stripLetterProblems(s, ctx)).toBe('Others say hens attract rats. Feed must be kept in sealed containers and coops cleaned weekly.');
  });
  it('trims "does not hold" and "is unfounded"', () => {
    expect(stripLetterProblems('The ordinance requires feed to be kept in sealed containers every week, so the objection does not hold.', ctx)).toBe('The ordinance requires feed to be kept in sealed containers every week.');
    expect(stripLetterProblems('The ordinance requires feed to be kept in sealed containers every week, so that worry is unfounded.', ctx)).toBe('The ordinance requires feed to be kept in sealed containers every week.');
  });
  it('leaves the verdict alone when the person said it', () => {
    const s = 'The ordinance requires feed to be kept in sealed containers every week, and I think that answers the cost worry.';
    expect(stripLetterProblems(s, { ...ctx, supporter: `${ctx.supporter} I think that answers the cost worry.` })).toBe(s);
  });
  it('leaves a clause that is the only place an opposing point is stated', () => {
    const c2: LetterContext = { ...ctx, points: ['Opponents say the change puts patients at risk.', 'Twenty-seven states already let experienced nurse practitioners practice without a supervising contract.'] };
    const s = 'Twenty-seven states already let experienced nurse practitioners practice without a supervising contract, and the evidence from those states answers the concern that the change puts patients at risk.';
    expect(stripLetterProblems(s, c2)).toBe(s);
  });
  it('never drops a sentence that carries a point when it cannot be trimmed', () => {
    const s = 'The ordinance requires sealed feed containers, which addresses that concern.';
    const r = stripLetterProblems(s, ctx);
    expect(r).toContain('sealed feed containers');
  });
});

describe('k and l', () => {
  it('k: no minimum beyond a stub; ceilings stay', () => {
    expect(checkWordRange(87, 'letter_plain')).toEqual([]);
    expect(checkWordRange(12, 'letter_plain').map((x) => x.code)).toEqual(['too_short']);
    expect(checkWordRange(300, 'letter_personal').map((x) => x.code)).toEqual(['too_long']);
  });
  it('l: on an action with no position, "I support it" is read and used', async () => {
    const action = { ...base, headline: 'Should the city fund the library hours?', description: 'The council will vote on library hours.', direction: null, parent_campaign_id: 'p1', is_official: false, bill_ref: null, ask: null, message_template: null };
    queue.push(out({ side: 'YES', body: 'I support funding the library hours. My two boys use the free tutoring every Saturday and I use the computers to look for work, so weekends matter to us.', subject: 'Library hours and my boys', opening: 'I am writing as a resident about the library.', ask: 'Please vote to fund the library hours.' }));
    const r = await run(action, ['I support it. My two boys use the free tutoring every Saturday.']);
    expect(r.status).toBe(200);
    expect(systems[0]).toContain('answered YES');
  });
});

import { dedupeStanding, letterSentenceProblem } from '@/lib/letter-fidelity';

describe('found in the replay: standing said twice, a date spoken, Spanish frame fields', () => {
  it('"retired in 2019" is not an invented date when they said "twenty nineteen", and "retired" is a standing', () => {
    const ctx: LetterContext = { supporter: 'social security dont keep up im on it. retired in twenty nineteen. rent went up one forty monthly.', material: 'Ask Congress to pass H.R. 4583.', points: [] };
    expect(letterSentenceProblem('I have been on Social Security since I retired in 2019.', ctx)).toBeNull();
    expect(writerStandings(['im on it. retired in twenty nineteen.'])[0]?.phrase).toBe('I retired in twenty nineteen');
  });
  it('the body does not say the standing again when the opening has it', () => {
    const vet = writerStandings(['My dad served two tours in Iraq and got sick a few years after he came home.'])[0];
    expect(dedupeStanding('I support S. 1972. My dad served two tours in Iraq and got sick a few years after he came home, and I now handle his VA paperwork.', vet).body).toBe('I support S. 1972. He got sick a few years after he came home, and I now handle his VA paperwork.');
    const care = writerStandings(['I run a childcare center and I cannot keep teachers.'])[0];
    expect(dedupeStanding('I support AB 399. I run a childcare center and I cannot keep teachers at what I am able to pay.', care).body).toBe('I support AB 399. I cannot keep teachers at what I am able to pay.');
    const ret = writerStandings(['im on it. retired in twenty nineteen.'])[0];
    expect(dedupeStanding('I retired in twenty nineteen and have been on Social Security since then, and the adjustments have not kept up.', ret).body).toBe('I have been on Social Security since then, and the adjustments have not kept up.');
    const emt = writerStandings(['I have been a volunteer EMT out here going on 9 years.'])[0];
    expect(dedupeStanding('I have been a volunteer EMT for going on 9 years, and rural crews are almost all volunteers like me.', emt).body).toBe('Rural crews are almost all volunteers like me.');
  });
  it('a Spanish opening and subject from the model are rebuilt in English', async () => {
    const es = { ...base, headline: 'Agua, sombra y descanso', description: 'Pida a sus legisladores que apoyen el AB 318.', bill_ref: 'AB 318', ask: 'Voten sí al AB 318.', message_template: null, language: 'es' };
    queue.push(out({ body: 'I support AB 318. I work ten hours a day in the row and it is over one hundred degrees. We need water closer to the row and paid breaks.', subject: 'Apoye el AB 318: descansos pagados y agua', opening: 'Soy su constituyente y le escribo sobre el calor en el campo.', ask: 'Por favor, voten sí al AB 318.', body_es: 'Apoyo el AB 318. Trabajo diez horas al día en el surco y hace más de cien grados. Necesitamos agua más cerca y descansos pagados.' }));
    const r = await run(es, ['Trabajo diez horas al día en el surco y hace más de cien grados. Necesitamos agua más cerca y descansos pagados.']);
    expect(r.json.opening).toBe('I am writing as your constituent about AB 318.');
    expect(r.json.subject).not.toMatch(/Apoye/);
    expect(r.json.ask).toMatch(/^Please/);
  });
});
