import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * The organization's talking points must reach every letter when coverage is
 * 'all' (the model is mocked; the gates and the point enforcement are real),
 * and the page must say what coverage the letter really has.
 */

const calls: { feature?: string; system: string; user: string }[] = [];
let drafts: string[] = [];
let judgeAnswer = 'NO';

vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _max: number, opts: { feature?: string } = {}) => {
      calls.push({ feature: opts.feature, system: String(system), user });
      if (opts.feature === 'point-check') return judgeAnswer;
      if (opts.feature === 'translate-story') return JSON.stringify({ english: 'I think we should pass this bill' });
      const next = drafts.length > 1 ? drafts.shift()! : drafts[0];
      return next;
    }),
  };
});

import { draftCoreMessage, type CoreCampaign } from '../core-draft';

const POINTS = 'Cars are good\nCars are really good\nWe love Cars';

const campaign = (over: Partial<CoreCampaign> = {}): CoreCampaign => ({
  headline: 'Support AB1',
  description: 'AB1 is a state bill about vehicles for the Department of Corrections.',
  direction: 'support',
  message_template: POINTS,
  ask: 'Cosponsor AB1',
  is_official: false,
  bill_ref: 'AB1',
  bill_title: 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)',
  stage_goal: null,
  bill_level: 'state',
  target_level: 'state',
  talking_points_coverage: 'all',
  ...over,
});

const INTERVIEW = [
  { role: 'assistant' as const, content: 'What brings you to this?' },
  { role: 'user' as const, content: 'I think we should pass this bill' },
  { role: 'assistant' as const, content: 'Tell me more.' },
  { role: 'user' as const, content: 'my father works at the department of corrections.' },
  { role: 'user' as const, content: 'they need new vehicles to be safe' },
];

const reply = (body: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    body,
    subject: 'Please pass AB1 for corrections vehicles',
    opening: 'I live in Reno and I am writing as your constituent about corrections vehicles.',
    ask: 'Please cosponsor AB1.',
    jurisdiction: { federal: 0, state: 2, local: 0 },
    jurisdiction_reason: 'AB1 is a state bill.',
    federal_chamber: 'both',
    ...extra,
  });

// The letter the owner received: no points, plus the two connecting sentences.
const BAD_LETTER =
  'I support AB1 and want to see it pass. My father works at the Department of Corrections, and the people there need new vehicles to be safe. The current situation puts staff at risk when the equipment they depend on is not up to the job. AB1 addresses that directly by revising the vehicle provisions for the department.';

const run = async (c: CoreCampaign, input: Record<string, unknown> = {}) => {
  const res = await draftCoreMessage(
    { campaignSlug: 'ab1', personalWhy: 'I think we should pass this bill my father works at the department of corrections. they need new vehicles to be safe', interview: INTERVIEW, ...input } as never,
    c,
  );
  return { status: res.status, json: (await res.json()) as { body: string } };
};

const POINT_RES = [/cars are good/i, /cars are really good/i, /love cars/i];

beforeEach(() => {
  calls.length = 0;
  drafts = [];
  judgeAnswer = 'NO';
});

describe('campaign points: all are given, a letter uses at most one, none is required', () => {
  it('a letter that carries no point is shipped as it is, with one drafting call and no appended point', async () => {
    drafts = [reply(BAD_LETTER)];
    const { status, json } = await run(campaign());
    expect(status).toBe(200);
    expect(json.body).toBe(BAD_LETTER);
    for (const re of POINT_RES) expect(json.body).not.toMatch(re);
    expect(calls.filter((c) => c.feature === 'core-message').length).toBe(1);
    expect(calls.filter((c) => c.feature === 'point-check').length).toBe(0);
  });

  it('the same holds when the campaign says coverage is all, fit, or nothing at all', async () => {
    for (const coverage of ['all', 'fit', null]) {
      calls.length = 0;
      drafts = [reply(BAD_LETTER)];
      const { json } = await run(campaign({ talking_points_coverage: coverage }));
      expect(json.body).toBe(BAD_LETTER);
      expect(calls.filter((c) => c.feature === 'core-message').length).toBe(1);
    }
  });

  it('keeps a letter that uses one point in its own words', async () => {
    const one = 'I support AB1 and want to see it pass. My father works at the Department of Corrections, and the people there need new vehicles to be safe. The vehicles they depend on are not up to the job, and AB1 revises the vehicle provisions for the department.';
    drafts = [reply(one)];
    const { json } = await run(campaign());
    expect(json.body).toBe(one);
    expect(calls.filter((c) => c.feature === 'core-message').length).toBe(1);
  });

  it('lists every point for the drafter and tells it to use at most one, or none', async () => {
    drafts = [reply(BAD_LETTER)];
    await run(campaign());
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.system).toContain('A letter uses AT MOST ONE of them');
    expect(first.system).toContain('the one that connects most directly to something this constituent said');
    expect(first.system).toContain('use none');
    expect(first.system).toContain('about 80 words or more of their own material');
    expect(first.system).toContain('every number, date, bill provision and named program');
    expect(first.system).toContain('in the letter\'s own voice');
    expect(first.system).toContain('Never list points, never open the letter with one');
    expect(first.system).toContain('The constituent\'s own words come first and take most of the letter');
    expect(first.system).not.toContain('Carry EVERY');
    expect(first.system).not.toContain('WEAVING PLAN');
    expect(first.user).toContain('use at most one, or none');
    expect(first.user).toContain('1. Cars are good');
    expect(first.user).toContain('3. We love Cars');
  });

  it('gives no extra room for many points: the length rule is the same with eight points as with three', async () => {
    const eight = Array.from({ length: 8 }, (_, i) => `Point number ${i + 1} about vehicles`).join('\n');
    drafts = [reply(BAD_LETTER)];
    await run(campaign({ message_template: eight }));
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.system).not.toMatch(/may run to \d+ words/);
    expect(first.user).toContain('8. Point number 8 about vehicles');
  });

  it('a short point per line is still parsed and listed', async () => {
    drafts = [reply(BAD_LETTER)];
    await run(campaign({ message_template: 'Cars rock\nVans roll' }));
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.user).toContain('1. Cars rock');
    expect(first.user).toContain('2. Vans roll');
  });

  it('a draft that pastes the one point whole is sent back once, asked for at most one in the letter\'s voice', async () => {
    const p1 = 'Corrections vehicles wear out after ten years of daily use, and the state has no schedule for replacing them before they fail on the road with staff aboard.';
    const p2 = 'Every year the department spends more on repairs to its oldest vehicles than it would spend on a planned replacement schedule for the whole fleet.';
    const pasted = `I support AB1. My father works at the Department of Corrections and the people there need new vehicles to be safe. ${p1} ${p2}`;
    // The mock hands out replies in call order: the stance read, the first draft, the claim judge, then the second draft.
    drafts = [reply(BAD_LETTER), reply(pasted), reply(BAD_LETTER), reply(BAD_LETTER)];
    await run(campaign({ message_template: `${p1}\n${p2}` }));
    const drafting = calls.filter((c) => c.feature === 'core-message');
    expect(drafting.length).toBe(2);
    expect(drafting[1].system).toContain('COPIED the campaign talking points word for word');
    expect(drafting[1].system).toContain('Use at most one point');
    expect(drafting[1].system).not.toContain('EVERY talking point');
  });

  it('the cosponsor ask comes from the campaign ask and not from any point', async () => {
    drafts = [reply(BAD_LETTER, { ask: 'Please cosponsor AB1.' })];
    const withPoints = await (await draftCoreMessage({ campaignSlug: 'ab1', personalWhy: 'I think we should pass this bill my father works at the department of corrections. they need new vehicles to be safe', interview: INTERVIEW } as never, campaign())).json() as { ask: string };
    drafts = [reply(BAD_LETTER, { ask: 'Please cosponsor AB1.' })];
    const noPoints = await (await draftCoreMessage({ campaignSlug: 'ab1', personalWhy: 'I think we should pass this bill my father works at the department of corrections. they need new vehicles to be safe', interview: INTERVIEW } as never, campaign({ message_template: '' }))).json() as { ask: string };
    expect(withPoints.ask).toBe('Please cosponsor AB1.');
    expect(noPoints.ask).toBe(withPoints.ask);
  });
});

describe("coverage settings still resolve as before (the page reads them)", () => {
  it('thank-you steps and official weigh-ins behave as fit', async () => {
    const { effectiveCoverage } = await import('../talking-points');
    expect(effectiveCoverage({ talking_points_coverage: 'all', stage_goal: 'thank_you' })).toBe('fit');
    expect(effectiveCoverage({ talking_points_coverage: 'all', is_official: true })).toBe('fit');
    expect(effectiveCoverage({ talking_points_coverage: 'all' })).toBe('all');
    expect(effectiveCoverage({})).toBe('all');
  });
});

describe('the sentence on the page', () => {
  const html = async (coverage: 'all' | 'fit', language?: string) => {
    const { CampaignTalkingPoints } = await import('@/components/campaign/CampaignTalkingPoints');
    return renderToStaticMarkup(createElement(CampaignTalkingPoints, { template: POINTS, orgName: 'Silver State Families Alliance', coverage, language }));
  };
  it("'all' says the letter includes the points", async () => {
    expect(await html('all')).toContain('Your letter includes these points and your own reasons.');
  });
  it("'fit' says the points are used where they fit", async () => {
    const out = await html('fit');
    expect(out).toContain('Your letter draws on these points where they fit, along with your own reasons.');
    expect(out).not.toContain('includes these points');
  });
  it('has Spanish for both', async () => {
    expect(await html('all', 'es')).toContain('Su carta incluye estos puntos');
    expect(await html('fit', 'es')).toContain('Su carta se basa en estos puntos cuando encajan');
  });
  it('the sentences contain no em dash', async () => {
    for (const l of [undefined, 'es']) for (const c of ['all', 'fit'] as const) expect(await html(c, l)).not.toContain('—');
  });
});

describe('Spanish campaign path', () => {
  it('adds no point to an English letter when the supporter writes in Spanish', async () => {
    drafts = [reply(BAD_LETTER, { body_es: 'Apoyo AB1 y quiero que se apruebe. Mi padre trabaja en el Departamento de Correcciones y necesitan vehiculos nuevos.' })];
    const { status, json } = await run(campaign(), {
      personalWhy: 'Creo que debemos aprobar este proyecto. Mi padre trabaja en el departamento de correcciones y necesitan vehiculos nuevos para estar seguros.',
      interview: [
        { role: 'assistant', content: 'Que le trae aqui?' },
        { role: 'user', content: 'Creo que debemos aprobar este proyecto de ley porque mi padre trabaja en el departamento de correcciones' },
      ],
    });
    expect(status).toBe(200);
    for (const re of POINT_RES) expect(json.body).not.toMatch(re);
    expect(json.body).not.toMatch(/veces|Cars/);
  });
});

describe('the boundary on elaboration: connecting sentences pass, invented specifics fail', () => {
  const said = 'I think we should pass this bill. my father works at the department of corrections. they need new vehicles to be safe';
  it('the two connecting sentences from the owner example are kept', async () => {
    drafts = [reply(`${BAD_LETTER} Cars are good. Cars are really good. We love cars.`)];
    const { json } = await run(campaign());
    expect(json.body).toContain('The current situation puts staff at risk when the equipment they depend on is not up to the job.');
    expect(json.body).toContain('AB1 addresses that directly by revising the vehicle provisions for the department.');
  });
  it('an invented number about officers is not kept', async () => {
    const withStat = `${BAD_LETTER} Last year 40 officers were injured. Cars are good. Cars are really good. We love cars.`;
    drafts = [reply(withStat)];
    const { json } = await run(campaign(), { personalWhy: said });
    expect(json.body).not.toContain('40 officers');
  });
  it('an invented duration about the supporter\'s father is not kept', async () => {
    const withStat = `${BAD_LETTER} My father has worked there for 20 years. Cars are good. Cars are really good. We love cars.`;
    drafts = [reply(withStat)];
    const { json } = await run(campaign(), { personalWhy: said });
    expect(json.body).not.toContain('20 years');
  });
  it('the same numbers are fine when the supporter or the organization said them', async () => {
    const withStat = `${BAD_LETTER} My father has worked there for 20 years. Cars are good. Cars are really good. We love cars.`;
    drafts = [reply(withStat)];
    const { json } = await run(campaign(), { personalWhy: `${said}. my father has worked there for 20 years` });
    expect(json.body).toContain('20 years');
  });
});

describe('non-answers are not the supporter\'s words', () => {
  it('removes declines and "just write it" before drafting and tells the model there is no story', async () => {
    drafts = [reply(BAD_LETTER)];
    await run(campaign(), {
      personalWhy: 'just write it. I would rather not say',
      interview: [
        { role: 'assistant', content: 'What brings you to this?' },
        { role: 'user', content: 'just write it' },
        { role: 'assistant', content: 'Anything personal?' },
        { role: 'user', content: "I'd rather not say" },
      ],
    });
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.user).not.toContain('just write it');
    expect(first.user).not.toMatch(/rather not say/i);
    expect(first.user).toContain('did not share a personal story');
    expect(first.system).toContain('invent no story for them');
  });
  it('keeps real answers next to a decline', async () => {
    drafts = [reply(BAD_LETTER)];
    await run(campaign(), {
      personalWhy: 'my father works at the department of corrections. skip',
      interview: [
        { role: 'user', content: 'my father works at the department of corrections.' },
        { role: 'user', content: 'skip' },
      ],
    });
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.user).toContain('my father works at the department of corrections');
    expect(first.user).not.toMatch(/Constituent: skip/);
  });
});
