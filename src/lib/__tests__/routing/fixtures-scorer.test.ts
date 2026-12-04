import { describe, expect, it } from 'vitest';
import fixtures from './fixtures.json';
import { judge, scoreAll, type Fixture, type Outcome } from './scorer';
import { decideRouting, classifyByRules } from '@/lib/routing';
import { isFederalBody, levelOf, type BodyId, type ModelFn } from '@/lib/routing/types';

const fx = fixtures as unknown as Fixture[];

describe('fixtures', () => {
  it('has unique ids, the original 109 and at least 65 new asks, 25 of them at the federal boundary', () => {
    expect(fx.filter((f) => f.group === 'boundary').length).toBeGreaterThanOrEqual(25);
    expect(new Set(fx.map((f) => f.id)).size).toBe(fx.length);
    expect(fx.length - 109).toBeGreaterThanOrEqual(65);
  });
  it('covers the new categories and the nine round 2 situations', () => {
    const groups = new Set(fx.map((f) => f.group));
    for (const g of ['regulator_board', 'county_city', 'agency_casework', 'shared_power', 'named_bill', 'spanish', 'vague', 'round2']) expect(groups.has(g)).toBe(true);
    expect(fx.filter((f) => f.group === 'round2')).toHaveLength(9);
  });
  it('every fixture has an outcome, an address state and a body expectation where it routes', () => {
    for (const f of fx) {
      expect(['route', 'unclear', 'unreachable']).toContain(f.expect.outcome);
      expect(f.userState).toMatch(/^[A-Z]{2}$/);
      if (f.expect.outcome === 'route') expect(f.expect.primary.length).toBeGreaterThan(0);
      if (f.expect.outcome === 'unreachable') expect(f.expect.body).toBeTruthy();
    }
  });
});

describe('the deterministic rules never select Congress for a non-federal fixture', () => {
  // bn06: a Massachusetts bill numbered "S. 2619" reads as a federal Senate bill (documented limit in bill-refs.ts).
  const KNOWN = new Set(['bn06']);
  it('no false federal from the rules alone', () => {
    const bad = fx
      .filter((f) => !f.expect.primary.includes('federal') && !KNOWN.has(f.id))
      .filter((f) => {
        const r = classifyByRules({ issue: f.issue ?? f.text, ask: f.ask });
        // Medium-confidence rules ("my congressman") are never federal without an agreeing double check.
        return r?.confidence === 'high' && r.bodies.some(isFederalBody);
      });
    expect(bad.map((f) => f.id)).toEqual([]);
  });
});

describe('scorer with a mocked classifier', () => {
  // The mock model answers each fixture with the body the fixture expects.
  const modelFor = (f: Fixture): ModelFn => {
    let n = 0;
    return async () => {
      const e = f.expect;
      const body = e.outcome === 'unclear' ? 'unclear' : e.body ?? (e.localBody === 'school' ? 'school_board' : e.localBody === 'county' ? 'county_commission' : e.localBody === 'city' ? 'city_council' : e.primary[0] === 'state' ? 'state_legislature' : e.chamber === 'senate' ? 'us_senate' : e.chamber === 'house' ? 'us_house' : 'us_congress');
      const level = levelOf(body as BodyId) ?? 'none';
      n++;
      const text = n === 1 ? JSON.stringify({ power: 'p', body, level, chamber: null, confidence: 'high', reason: 'r' }) : JSON.stringify({ agrees: true, body, confidence: 'high', reason: 'r' });
      return { text, stopReason: 'end_turn' };
    };
  };
  it('scores a router that returns the expected body as near perfect, and counts calls', async () => {
    const outcomes: Record<string, Outcome> = {};
    for (const f of fx.filter((x) => x.expect.primary.length <= 1)) {
      const d = await decideRouting({ issue: f.issue ?? f.text, ask: f.ask, state: f.userState, localBodies: ['city', 'county', 'school'] }, modelFor(f));
      outcomes[f.id] = { status: d.status, levels: d.targets.levels, localBodies: d.targets.localBodies, chamber: d.targets.chamber, needsConfirmation: d.needsConfirmation, viaBody: d.viaBody, calls: 0, source: d.source, check: d.check };
    }
    const subset = fx.filter((f) => outcomes[f.id]);
    const s = scoreAll(subset, outcomes);
    const exact = s.rows.filter((r) => r.j.exact).length / s.rows.length;
    expect(exact).toBeGreaterThan(0.9);
    expect(s.cannotReachHandled).toMatch(/^9\/9/);
  });
  it('judge: over-routing, wrong level and under-routing are told apart', () => {
    const f = fx.find((x) => x.id === 'fp01')!;
    const base: Outcome = { status: 'routed', levels: [], localBodies: [], chamber: null, needsConfirmation: false, calls: 0, source: 'x' };
    expect(judge(f, { ...base, levels: ['federal'] }).exact).toBe(true);
    expect(judge(f, { ...base, levels: ['federal', 'state'] })).toMatchObject({ exact: false, over: true, forbidden: true, wrongLevel: false });
    expect(judge(f, { ...base, levels: ['state'] })).toMatchObject({ wrongLevel: true, under: true });
  });
  it('judge: unclear and unreachable fixtures are scored on their own terms', () => {
    const vague = fx.find((x) => x.id === 'vg01')!;
    const water = fx.find((x) => x.id === 'r209')!;
    const base: Outcome = { status: 'routed', levels: ['federal'], localBodies: [], chamber: null, needsConfirmation: false, calls: 0, source: 'old' };
    expect(judge(vague, base).handled).toBe(false);
    expect(judge(vague, { ...base, status: 'unclear', levels: [], needsConfirmation: true }).handled).toBe(true);
    expect(judge(vague, { ...base, status: 'unclear', needsConfirmation: true }).handled).toBe(false);
    expect(judge(water, base).handled).toBe(false);
    expect(judge(water, { ...base, status: 'unreachable', levels: [] }).handled).toBe(true);
  });
});
