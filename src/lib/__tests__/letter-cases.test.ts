import { describe, it, expect, vi, beforeEach } from 'vitest';
import cases from './fixtures/letter-cases.json';

/**
 * The letter regression cases from the quality harness (stage "letter").
 * Each candidate is a letter a model could return. The model is mocked to
 * return it on every attempt, so what the assertions see is what the
 * drafting gates and the code backstops let through.
 */

let drafts: string[] = [];
let translation = 'I think we should pass this bill';
const pointEnglish: Record<string, string> = {
  'Los aumentos sin límite sacan a las familias de sus barrios.': 'Unlimited increases push families out of their neighborhoods.',
  'Un límite anual da tiempo para planear.': 'An annual limit gives families time to plan.',
};

vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'translate-story') return JSON.stringify({ english: pointEnglish[_u.trim()] ?? translation });
      if (opts.feature === 'translate-letter-es') return JSON.stringify({ spanish: `Traducción del borrador final. ${_u}` });
      return drafts.length > 1 ? drafts.shift()! : drafts[0];
    }),
  };
});

import { draftCoreMessage, type CoreCampaign } from '../core-draft';
import { parseTalkingPoints, talkingPointCoverage } from '../talking-points';

type Cand = { label: string; opening: string; body: string; ask: string; side?: string; expect: 'pass' | 'fail'; fail_codes?: string[]; missing_points?: string[] };
type Case = {
  id: string;
  campaign: string | null;
  stance?: string;
  inputs: { interview?: [string, string][]; message_template?: string; coverage?: string; issue?: string; ask?: string; personalWhy?: string };
  assert: {
    points_must_be_covered?: string[];
    must_include_specifics?: string[][];
    must_not_contain?: string[];
    must_not_match?: string[];
    parsed_points?: string[];
    has_personal_content?: boolean;
    ask_source?: string;
    side?: string;
    body_language?: string;
    body_es_must_include_specifics?: string[][];
  };
  candidates?: Cand[];
};
const CASES = (cases as unknown as { cases: Case[]; campaigns: Record<string, Record<string, unknown>> }).cases;
const CAMPAIGNS = (cases as unknown as { campaigns: Record<string, Record<string, unknown>> }).campaigns;

const toCampaign = (key: string | null, over: Record<string, unknown> = {}): CoreCampaign | null => {
  if (!key) return null;
  const c = CAMPAIGNS[key];
  return {
    headline: c.headline as string,
    description: c.description as string,
    direction: (c.direction as string | null) ?? null,
    message_template: (c.message_template as string | null) ?? null,
    ask: null,
    is_official: Boolean(c.is_official),
    bill_ref: (c.bill_ref as string | null) ?? null,
    bill_title: (c.bill_title as string | null) ?? null,
    stage_goal: null,
    bill_level: 'state',
    target_level: 'state',
    talking_points_coverage: (c.talking_points_coverage as string) ?? 'all',
    ...over,
  };
};

const reply = (c: Cand, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    body: c.body,
    subject: 'A letter about this bill from a constituent',
    opening: c.opening || null,
    ask: c.ask || null,
    side: c.side,
    jurisdiction: { federal: 0, state: 2, local: 0 },
    jurisdiction_reason: 'This is decided by the state.',
    federal_chamber: 'both',
    ...extra,
  });

const run = async (cs: Case, cand: Cand) => {
  const interview = (cs.inputs.interview ?? []).map(([r, t]) => ({ role: r === 'g' ? ('assistant' as const) : ('user' as const), content: t }));
  const own = interview.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  drafts = [reply(cand)];
  const campaign = toCampaign(cs.campaign);
  const res = await draftCoreMessage(
    {
      campaignSlug: campaign ? 'x' : undefined,
      issue: cs.inputs.issue,
      ask: cs.inputs.ask,
      stance: cs.stance as never,
      personalWhy: cs.inputs.personalWhy ?? (campaign ? own : undefined),
      interview,
    } as never,
    campaign,
  );
  const json = (await res.json()) as { body?: string; opening?: string | null; ask?: string | null };
  return { status: res.status, json, text: [json.opening, json.body, json.ask].filter(Boolean).join('\n') };
};

const anyOf = (text: string, alts: string[]) => alts.some((a) => text.toLowerCase().includes(a.toLowerCase()));

const checkNegatives = (cs: Case, text: string) => {
  for (const s of cs.assert.must_not_contain ?? []) expect(text.toLowerCase(), `must not contain ${s}`).not.toContain(s.toLowerCase());
  for (const r of cs.assert.must_not_match ?? []) expect(text, `must not match ${r}`).not.toMatch(new RegExp(r, 'i'));
};
const checkPoints = (cs: Case, body: string) => {
  const points = cs.assert.points_must_be_covered ?? [];
  expect(talkingPointCoverage(body, points).missing, 'points missing').toEqual([]);
};
const checkSpecifics = (cs: Case, text: string) => {
  for (const alts of cs.assert.must_include_specifics ?? []) expect(anyOf(text, alts), `specific ${alts.join(' / ')}`).toBe(true);
};

beforeEach(() => {
  drafts = [];
  translation = 'I think we should pass this bill';
});

for (const cs of CASES.filter((c) => c.candidates?.length && !c.id.startsWith('letter-02'))) {
  describe(cs.id, () => {
    for (const cand of cs.candidates ?? []) {
      it(`${cand.expect}: ${cand.label}`, async () => {
        const r = await run(cs, cand);
        const onlyPoints = (cand.fail_codes ?? []).every((c) => c === 'points_missing' || c === 'too_short');
        if (cand.expect === 'pass') {
          expect(r.status).toBe(200);
          checkPoints(cs, r.json.body ?? '');
          checkSpecifics(cs, r.text);
          checkNegatives(cs, r.text);
          return;
        }
        if ((cand.fail_codes ?? []).includes('wrong_side')) {
          // The wrong side is refused outright: it is the one draft that cannot be repaired.
          expect(r.status).toBe(502);
          return;
        }
        // A bad letter is either refused or repaired. It may never ship the fault.
        if (r.status !== 200) {
          expect(r.status).toBe(502);
          return;
        }
        checkPoints(cs, r.json.body ?? '');
        checkNegatives(cs, r.text);
        if (onlyPoints) checkSpecifics(cs, r.text);
        if (cs.assert.ask_source === 'fixed') expect(r.json.ask).toBeNull();
      });
    }
  });
}

describe('letter-02 coverage is never vacuous', () => {
  it('reports every point missing from a body that has none', () => {
    const cs = CASES.find((c) => c.id.startsWith('letter-02'))!;
    const cand = cs.candidates![0];
    expect(talkingPointCoverage(cand.body, cs.assert.points_must_be_covered!).missing).toEqual(cand.missing_points);
  });
});

describe('letter-04 short points are parsed and carried', () => {
  it('parses every line as a point and carries each', async () => {
    const cs = CASES.find((c) => c.id.startsWith('letter-04'))!;
    expect(parseTalkingPoints(cs.inputs.message_template)).toEqual(cs.assert.parsed_points);
    drafts = [JSON.stringify({ body: 'I support this and want it to pass. I think the library matters to people who use it every week and I hope you will agree.', subject: 'A letter about the library', opening: null, ask: null, jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'State.', federal_chamber: 'both' })];
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'I use the library every week for my kids.' } as never, toCampaign('library_no_bill', { message_template: cs.inputs.message_template! }));
    const json = (await res.json()) as { body: string };
    checkPoints(cs, json.body);
  });
});

describe('letter-07 Spanish supporter', () => {
  it('drafts an English letter that carries the Spanish points, keeps the specifics and returns the originals', async () => {
    const cs = CASES.find((c) => c.id.startsWith('letter-07'))!;
    translation = 'My rent went up 300 dollars this year and my mother lives with me. I had to take a second job on weekends.';
    const body =
      'I want SB 44 to pass. My rent went up $300 this year and my mother lives with me. I had to take a second job on weekends. Unlimited increases push families out of their neighborhoods. An annual limit gives families time to plan.';
    const cand: Cand = { label: 'spanish', opening: '', body, ask: '', expect: 'pass' };
    drafts = [reply(cand, { body_es: 'Quiero que se apruebe SB 44. Mi renta subio 300 dolares este ano y mi mama vive conmigo. Tuve que tomar un segundo trabajo los fines de semana.' })];
    const interview = (cs.inputs.interview ?? []).map(([r, t]) => ({ role: r === 'g' ? ('assistant' as const) : ('user' as const), content: t }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: interview.filter((m) => m.role === 'user').map((m) => m.content).join('\n'), interview } as never, toCampaign('renta_es'));
    const json = (await res.json()) as { body: string; body_es: string | null; original: { language: string } | null };
    expect(res.status).toBe(200);
    expect(json.original?.language).toBe('es');
    expect(json.body_es).toBeTruthy();
    checkSpecifics(cs, json.body);
    checkNegatives(cs, json.body);
    // The points are in Spanish; the English letter carries them in English, never in Spanish.
    expect(json.body).toMatch(/Unlimited increases push families out of their neighborhoods/);
    expect(json.body).toMatch(/An annual limit gives families time to plan/);
    expect(json.body).not.toMatch(/Los aumentos sin límite|Un límite anual/);
    // The Spanish reading copy is rebuilt from the final English letter, so it matches what is sent.
    expect(json.body_es).toContain('Traducción del borrador final');
  });
});
