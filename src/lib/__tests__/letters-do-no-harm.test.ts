/**
 * PR 1, "checks after the draft must do no harm": the report's exact inputs for items a to f. Round 3 graded six of eleven letters
 * as made worse by the code that runs after the model, and one person got an error.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queue: string[] = [];
const features: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, u: string, _m: number, opts: { feature?: string } = {}) => {
      features.push(opts.feature ?? '');
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return u.includes('35 veces') && !/35 times/.test(u.split('LETTER:')[1] ?? '') ? 'NO' : 'YES';
      if (opts.feature === 'translate-story') return JSON.stringify({ english: u.includes('35 veces') ? 'Farmworkers are 35 times more likely to die from heat than other workers.' : 'I work ten hours a day in the row and it is over one hundred degrees. We need water closer and paid breaks.' });
      if (opts.feature === 'translate-letter-es') return JSON.stringify({ spanish: 'Copia en español hecha de la carta final.' });
      return queue.length > 1 ? queue.shift()! : queue[0];
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { detectUnsourcedStats, detectUnsupportedIdentityClaims } from '@/lib/message-quality';
import { letterProblems, stripLetterProblems, missingSupporterFigures, writerStandings, openingHasStanding, type LetterContext } from '@/lib/letter-fidelity';
import { parseTalkingPoints } from '@/lib/talking-points';

const out = (o: Record<string, unknown>) => JSON.stringify({ jurisdiction: { federal: 2, state: 0, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...o });
const baseCamp = { is_official: false, direction: 'support', bill_title: null, stage_goal: null, bill_level: 'federal', target_level: 'federal', talking_points_coverage: 'all' };
const G = { role: 'assistant' as const, content: 'To start: how does it affect you?' };
const run = async (campaign: object, lines: string[]) => {
  const interview = lines.flatMap((l, i) => [i === 0 ? G : { role: 'assistant' as const, content: 'What else?' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: lines.join('\n'), interview } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as Record<string, string | null> };
};
beforeEach(() => { queue.length = 0; features.length = 0; });

describe('b: numbers are compared by value, so true figures are not invented ones', () => {
  it('"1,100 students" is read whole, not as "100 students"', () => {
    expect(detectUnsourcedStats('We have two counselors for about 1,100 students.', 'we have two counselors for about 1,100 students')).toEqual([]);
    expect(detectUnsourcedStats('We have 1,100 students.', 'we have 100 students')).toEqual(['1,100 students']);
  });
  it.each(['rent went up one forty monthly', 'rent went up a hundred forty a month', 'my rent went up 140 a month', 'it went up one hundred forty'])('"$140" is the person\'s "%s"', (said) => {
    expect(detectUnsourcedStats('My rent has gone up $140 a month.', said)).toEqual([]);
  });
  it('still flags a figure nobody gave', () => {
    expect(detectUnsourcedStats('My rent has gone up $500 a month.', 'rent went up one forty monthly')).toEqual(['$500']);
  });
  it('compares "9 years" with "nine years" and spoken forms by value', () => {
    expect(detectUnsourcedStats('I have been a volunteer for 9 years.', 'a volunteer going on nine years')).toEqual([]);
    expect(detectUnsourcedStats('I have been a volunteer for nine years and 310,000 miles.', 'going on 9 years and 310000 miles')).toEqual([]);
    expect(detectUnsourcedStats('Rent is $1,350 a month.', 'rent is thirteen fifty')).toEqual([]);
    expect(detectUnsourcedStats('We owe $10,000.', 'we owe ten k')).toEqual([]);
    expect(detectUnsourcedStats('He retired in 2019.', 'retired in twenty nineteen')).toEqual([]);
  });
  it('leaves a vague amount alone rather than flagging it', () => {
    expect(detectUnsourcedStats('We owe about $2,000.', 'we owe a couple thousand')).toEqual([]);
  });
  it('"rent went up", "my rent", "our landlord" support a renter claim', () => {
    const draft = 'My rent went up $140 a month.';
    expect(detectUnsupportedIdentityClaims(draft, 'social security dont keep up im on it. retired in twenty nineteen. rent went up one forty monthly.')).toEqual([]);
    expect(detectUnsupportedIdentityClaims('My landlord raised it.', 'our landlord sold the building')).toEqual([]);
    expect(detectUnsupportedIdentityClaims(draft, 'my rent is too high')).toEqual([]);
    expect(detectUnsupportedIdentityClaims(draft, 'i worry about the economy')).toEqual(['renter / homeowner']);
  });
});

describe('a: no error to a person because checks disagreed with the draft (letter 2)', () => {
  const camp = { ...baseCamp, headline: 'A cost-of-living adjustment that matches what seniors pay', description: 'Ask Congress to pass H.R. 4583, which bases the yearly Social Security cost-of-living adjustment on a price index for older Americans.', bill_ref: 'H.R. 4583', ask: 'Cosponsor H.R. 4583.', message_template: 'The current formula tracks the spending of working people, not retirees, so it undercounts what seniors pay for health care and housing.' };
  const lines = ['social security dont keep up', 'im on it. retired in twenty nineteen', 'rent went up one forty monthly'];
  const letter = 'I support H.R. 4583. I am on Social Security, and my rent has gone up $140 a month. The adjustment I receive does not keep up with what I actually spend. The current formula tracks the spending of working people and not retirees, so it undercounts what seniors pay for health care and housing.';
  it('the person gets the letter, with his $140, on the first draft', async () => {
    queue.push(out({ body: letter, subject: 'H.R. 4583 and my rent', opening: 'I am writing as your constituent about H.R. 4583.', ask: 'Please cosponsor H.R. 4583.' }));
    const r = await run(camp, lines);
    expect(r.status).toBe(200);
    expect(r.json.body).toContain('$140');
    expect(features.filter((f) => f === 'core-message')).toHaveLength(1);
  });
  it('when every attempt fails a check the best draft ships, repaired, never a 502', async () => {
    const bad = 'I support H.R. 4583. My rent has gone up $140 a month. Social Security has fallen $900 behind what I spend. The current formula tracks the spending of working people and not retirees, so it undercounts what seniors pay for health care and housing.';
    const worse = 'I support H.R. 4583. I served two tours in Iraq and my rent is $500 a month. Social Security fell $900 behind. The current formula tracks the spending of working people and not retirees, so it undercounts what seniors pay for health care and housing.';
    queue.push(out({ body: bad, subject: 'H.R. 4583 and my rent', opening: 'I am writing as your constituent about H.R. 4583.', ask: 'Please cosponsor H.R. 4583.' }), out({ body: worse, subject: 'x', opening: 'x', ask: 'x' }));
    const r = await run(camp, lines);
    expect(r.status).toBe(200);
    expect(r.json.body).toContain('$140');
    expect(r.json.body).not.toContain('$900');
    expect(r.json.body).not.toContain('Iraq');
  });
});

describe('c: a figure of theirs that is missing is asked for once, never pasted in', () => {
  it('"9 years" is "nine years"; "$140" is "one forty"', () => {
    expect(missingSupporterFigures('I have been a volunteer EMT going on nine years.', ['Well I have been a volunteer EMT out here going on 9 years, and I drive the propane truck.'])).toEqual([]);
    expect(missingSupporterFigures('My rent went up one forty a month.', ['My rent went up $140 a month.'])).toEqual([]);
  });
  it('names the sentence whose figure is really gone', () => {
    expect(missingSupporterFigures('I am a volunteer EMT.', ['I have been a volunteer EMT for 9 years.'])).toEqual(['I have been a volunteer EMT for 9 years.']);
  });
  it('letter 9: the raw opening sentence is not appended after the model writes "nine years"', async () => {
    const camp = { ...baseCamp, bill_level: 'state', target_level: 'state', headline: 'Fund rural ambulance service', description: 'Ask the County Commission to fund rural ambulances.', bill_ref: null, ask: 'Fund the rural ambulance service.', message_template: 'Rural ambulance crews in our county are almost all volunteers.' };
    const body = 'I want the county to fund the rural ambulance service. I have been a volunteer EMT going on nine years, and we are down to six volunteers from fourteen. Rural ambulance crews in our county are almost all volunteers, so every call out here leans on the same few of us.';
    queue.push(out({ body, subject: 'Six volunteers where there were fourteen', opening: 'I am writing as your constituent about rural ambulances.', ask: 'Please fund the rural ambulance service.' }));
    const r = await run(camp, ['Well I have been a volunteer EMT out here going on 9 years, and I drive the propane truck days, which is how I know every washboard road in this end of the county.', 'We are down to six volunteers from 14.']);
    expect(r.status).toBe(200);
    expect(r.json.body).not.toContain('propane truck');
    expect(r.json.body).toBe(body);
  });
  it('standing already in the opening as "nine years" is found from "9 years"', () => {
    const st = writerStandings(['I have been a volunteer EMT going on 9 years.'])[0];
    expect(openingHasStanding('I have been a volunteer EMT for nine years.', st)).toBe(true);
  });
});

describe('d: the causal check and the trailing cut keep what the organization or the person said', () => {
  const vetPoints = ['Veterans exposed to burn pits and other toxins wait an average of 14 months for a decision on their claims.', 'S. 1972 adds conditions to the list the VA presumes are service-connected, so veterans do not have to prove the cause themselves.'];
  const vet: LetterContext = { supporter: 'My dad served two tours in Iraq and got sick a few years after he came home. I do his VA paperwork now.', material: ['Veterans exposed to toxins should not wait years for care', 'Ask your senators to cosponsor S. 1972, which expands the list of conditions the VA presumes are connected to toxic exposure during service.', ...vetPoints].join('\n'), billRef: 'S. 1972', points: vetPoints };
  it('letter 7: "..., which means veterans would not have to prove the cause of their illness on their own" stays', () => {
    const s = 'S. 1972 would add conditions to the list the VA already presumes are connected to service, which means veterans would not have to prove the cause of their illness on their own.';
    expect(letterProblems(s, vet)).toEqual([]);
    expect(stripLetterProblems(s, vet)).toBe(s);
  });
  const careCtx: LetterContext = { supporter: 'I run a childcare center and I cannot keep teachers at what I am able to pay. Last year I lost five teachers, three of them to a warehouse. I need to compete with warehouses to keep my classrooms staffed.', material: 'Should Nevada set a wage floor of $18 an hour for childcare workers?\nAB 399 would set a wage floor of $18 an hour for childcare workers and pay for it from the state child care fund.', points: ['The median childcare worker in Nevada earns $14.20 an hour.', 'Nearly half of childcare workers leave the job within a year.', 'The wage floor would be paid for by the state child care fund, not by raising what parents pay.'] };
  it('letter 10: "..., so the cost would not fall on parents" stays', () => {
    const s = 'AB 399 would be paid for by the state child care fund, so the cost would not fall on parents.';
    expect(stripLetterProblems(s, careCtx)).toBe(s);
  });
  it('letter 10: her own reason stays', () => {
    const s = 'I support a wage floor because I need to compete with warehouses to keep my classrooms staffed.';
    expect(letterProblems(s, careCtx)).toEqual([]);
  });
  const couns: LetterContext = { supporter: 'I teach high school English and our counselors are stretched too thin. We have two counselors for about 1,100 students. Students could get help the same week they ask for it instead of waiting weeks.', material: 'More counselors in Nevada schools\nSB 121 pays for 300 more school counselors over two years.', billRef: 'SB 121', points: ['SB 121 pays for 300 more school counselors over two years.'] };
  it('letter 1: her own words, in a sentence that joins them to a point, stay', () => {
    const s = 'SB 121 would fund 300 more school counselors across Nevada over two years, which means students could get help the same week they ask for it.';
    expect(letterProblems(s, couns)).toEqual([]);
    const t = 'We have two counselors for about 1,100 students.';
    expect(letterProblems(t, couns)).toEqual([]);
  });
  it('a cause with a specific nobody gave is cut back; plain connecting filler stays', () => {
    const ctx: LetterContext = { supporter: 'I am a nurse and we lost our unit.', material: 'Medicare payments do not cover what care costs.', points: ['Medicare payments do not cover what care costs.'] };
    expect(stripLetterProblems('Medicare payments do not cover what care costs, and that shortfall is why the clinic in Elko closed in 2019.', ctx)).toBe('Medicare payments do not cover what care costs.');
    const filler = 'Medicare payments do not cover what care costs, and that shortfall is why small hospitals struggle to stay open.';
    expect(stripLetterProblems(filler, ctx)).toBe(filler);
  });
});

describe('e: a point is never appended in a language other than the letter\'s', () => {
  const es = { ...baseCamp, bill_level: 'state', target_level: 'state', headline: 'Agua, sombra y descanso', description: 'Pida a sus legisladores que apoyen el AB 318.', bill_ref: 'AB 318', ask: 'Voten sí al AB 318.', message_template: 'Los trabajadores del campo tienen 35 veces más probabilidad de morir por el calor que otros trabajadores.', language: 'es' };
  const draft = 'I want Nevada to pass AB 318. I work ten hours a day in the row and it is over one hundred degrees. We need water closer to the row and paid breaks.';
  it('appends the English rendering and rebuilds the Spanish reading copy from the final English letter', async () => {
    queue.push(out({ body: draft, body_es: 'Quiero que Nevada apruebe el AB 318. Trabajo diez horas.', subject: 'Diez horas en el surco', opening: 'I am writing as your constituent about farmworker heat.', ask: 'Please vote yes on AB 318.' }));
    const interview = [G, { role: 'user' as const, content: 'Trabajo diez horas al día en el surco y hace más de cien grados. Necesitamos agua más cerca y descansos pagados.' }];
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: interview[1].content, interview } as never, es as never);
    const j = (await res.json()) as { body: string; body_es: string };
    expect(res.status).toBe(200);
    expect(j.body).toContain('Farmworkers are 35 times more likely to die from heat than other workers.');
    expect(j.body).not.toMatch(/veces/);
    expect(j.body_es).toBe('Copia en español hecha de la carta final.');
  });
});

describe('f: the parser does not strip "S." or "H." as a list marker', () => {
  it('keeps the report\'s exact points', () => {
    const points = parseTalkingPoints('Veterans exposed to burn pits and other toxins wait an average of 14 months for a decision on their claims.\nS. 1972 adds conditions to the list the VA presumes are service-connected, so veterans do not have to prove the cause themselves.');
    expect(points[1]).toMatch(/^S\. 1972 adds conditions/);
    expect(parseTalkingPoints('A home internet connection is now needed for school, work, telehealth and job applications.\nS. 2238 restores a $30 monthly credit for low-income households.')[1]).toBe('S. 2238 restores a $30 monthly credit for low-income households.');
    expect(parseTalkingPoints('First point here.\nH. Res. 55 honors the day.')[1]).toBe('H. Res. 55 honors the day.');
  });
  it('still strips real list markers', () => {
    expect(parseTalkingPoints('1. First point here.\n2) Second point here.\n- Third point here.\na) Fourth point here.')).toEqual(['First point here.', 'Second point here.', 'Third point here.', 'Fourth point here.']);
  });
});
