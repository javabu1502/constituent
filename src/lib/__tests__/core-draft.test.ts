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

describe("coverage 'all': the owner's example", () => {
  it('carries all three points even when the model keeps dropping them', async () => {
    drafts = [reply(BAD_LETTER)];
    const { status, json } = await run(campaign());
    expect(status).toBe(200);
    for (const re of POINT_RES) expect(json.body).toMatch(re);
    // One retry naming the missing points, then code adds them.
    const drafting = calls.filter((c) => c.feature === 'core-message');
    expect(drafting.length).toBe(2);
    expect(drafting[1].system).toContain('LEFT OUT');
    expect(drafting[1].system).toContain('Cars are really good');
    // The supporter's own sentences and the connecting sentences stay.
    expect(json.body).toContain('My father works at the Department of Corrections');
    expect(json.body).toContain('AB1 addresses that directly');
    // The points sit in a last paragraph, which comes before the closing ask.
    expect(json.body.split('\n\n').pop()).toMatch(/Cars are good/);
  });

  it('keeps a letter that already makes the points in other words, and makes no extra additions', async () => {
    const good =
      'I support AB1 and want to see it pass. Cars are good, and cars are really good for the people who rely on them. We love cars. My father works at the Department of Corrections, and the people there need new vehicles to be safe.';
    drafts = [reply(good)];
    const { json } = await run(campaign());
    expect(json.body).toBe(good);
    expect(calls.filter((c) => c.feature === 'core-message').length).toBe(1);
    expect(calls.filter((c) => c.feature === 'point-check').length).toBe(0);
  });

  it('a reworded point is not enough: every point ends up in the letter word for word (Jared 2026-12-07)', async () => {
    judgeAnswer = 'YES';
    const reworded =
      'I support AB1 and want to see it pass. In my view cars are great and cars are excellent. Nobody can say they do not love cars. My father works at the Department of Corrections, and the people there need new vehicles to be safe.';
    drafts = [reply(reworded)];
    const { json } = await run(campaign());
    for (const pt of ['Cars are good', 'Cars are really good', 'We love Cars']) expect(json.body.toLowerCase()).toContain(pt.toLowerCase());
    expect(json.body).toContain('Department of Corrections');
    expect(calls.filter((c) => c.feature === 'core-message').length).toBe(2);
  });

  it('puts the points in the prompt without any judgement of them', async () => {
    drafts = [reply(BAD_LETTER)];
    await run(campaign());
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.system).toContain('Carry EVERY one of them (there are 3)');
    expect(first.system).toContain('judge whether it is good, relevant or sensible');
    expect(first.user).toContain('1. Cars are good');
    expect(first.user).toContain('3. We love Cars');
  });

  it('is the default when the row has no coverage set', async () => {
    drafts = [reply(BAD_LETTER)];
    const { json } = await run(campaign({ talking_points_coverage: null }));
    for (const re of POINT_RES) expect(json.body).toMatch(re);
  });

  it('carries more than five points too: all means all', async () => {
    const six = ['Cars are good', 'Cars are really good', 'We love Cars', 'Trucks are fine', 'Vans are great', 'Buses are fun'];
    drafts = [reply(BAD_LETTER)];
    const { json } = await run(campaign({ message_template: six.join('\n') }));
    for (const p of six) expect(json.body.toLowerCase()).toContain(p.toLowerCase());
  });

  it('a one-word-per-line short point is not dropped by the parser', async () => {
    drafts = [reply(BAD_LETTER)];
    const { json } = await run(campaign({ message_template: 'Cars rock\nVans roll' }));
    expect(json.body).toMatch(/Cars rock/);
    expect(json.body).toMatch(/Vans roll/);
  });
});

describe("coverage 'fit'", () => {
  it('lets the model leave points out and adds nothing', async () => {
    drafts = [reply(BAD_LETTER)];
    const { json } = await run(campaign({ talking_points_coverage: 'fit' }));
    expect(json.body).toBe(BAD_LETTER);
    const first = calls.find((c) => c.feature === 'core-message')!;
    expect(first.system).toContain('leave out any that do not fit');
    expect(first.system).not.toContain('Carry EVERY');
    expect(calls.filter((c) => c.feature === 'core-message').length).toBe(1);
  });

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
    expect(await html('all')).toContain('Your letter includes these points as written, along with your own reasons.');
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
  it('still carries every point when the supporter writes in Spanish', async () => {
    drafts = [reply(BAD_LETTER, { body_es: 'Apoyo AB1 y quiero que se apruebe. Mi padre trabaja en el Departamento de Correcciones y necesitan vehiculos nuevos.' })];
    const { status, json } = await run(campaign(), {
      personalWhy: 'Creo que debemos aprobar este proyecto. Mi padre trabaja en el departamento de correcciones y necesitan vehiculos nuevos para estar seguros.',
      interview: [
        { role: 'assistant', content: 'Que le trae aqui?' },
        { role: 'user', content: 'Creo que debemos aprobar este proyecto de ley porque mi padre trabaja en el departamento de correcciones' },
      ],
    });
    expect(status).toBe(200);
    for (const re of POINT_RES) expect(json.body).toMatch(re);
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
