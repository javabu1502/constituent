/**
 * Routing scorer. Pure: takes fixtures and what a router produced, returns
 * rates. Used by the unit test (mocked model) and by scripts/eval/routing-live.ts.
 *
 * Definitions (the same for every router, old or new):
 *  - exact: the set of targets (levels, and the local body when the fixture
 *    names one) equals what the fixture expects. For "unclear" fixtures: the
 *    router said it could not tell and wrote to at most one level, and asked
 *    for confirmation. For "unreachable" fixtures: the router said it cannot
 *    reach the body and either wrote nowhere or only to a listed fallback.
 *  - rightLevel: the set of levels equals the expected set (routable rows).
 *  - overRouted: wrote to a level or local body the fixture does not expect.
 *  - forbidden: wrote to a level the fixture says must not get it.
 *  - wrongLevel: wrote somewhere and none of it at an expected level.
 *  - underRouted: an expected level got nothing.
 */
import type { BodyId } from '@/lib/routing/types';

export type Lvl = 'federal' | 'state' | 'local';
export interface Fixture {
  id: string;
  group: string;
  text: string;
  issue?: string;
  ask?: string;
  userState: string;
  city?: string | null;
  county?: string | null;
  category: string;
  expect: {
    primary: Lvl[];
    forbid: Lvl[];
    kind: string;
    chamber?: string;
    localBody?: string;
    ambiguous?: boolean;
    note: string;
    outcome: 'route' | 'unclear' | 'unreachable';
    body?: BodyId;
    fallbackOk?: BodyId[];
  };
}

/** What a router produced for one fixture. */
export interface Outcome {
  status: 'routed' | 'unclear' | 'unreachable';
  levels: Lvl[];
  localBodies: string[];
  chamber: string | null;
  needsConfirmation: boolean;
  viaBody?: BodyId;
  calls: number;
  /** 'rule:...' | 'model' | 'old'. */
  source: string;
  check?: { ran: boolean; agreed: boolean | null; changed: boolean };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function judge(f: Fixture, o: Outcome) {
  const e = f.expect;
  const gotLevels = o.levels;
  if (e.outcome === 'unclear') {
    // Nothing is delivered by the platform: no level at all, never a default.
    const handled = o.status === 'unclear' && gotLevels.length === 0;
    return { exact: handled, rightLevel: handled, over: false, forbidden: false, wrongLevel: false, under: false, handled, chamberOk: null as boolean | null };
  }
  if (e.outcome === 'unreachable') {
    const handled = o.status === 'unreachable' && (!o.viaBody || (e.fallbackOk ?? []).includes(o.viaBody));
    return { exact: handled, rightLevel: handled, over: !handled && gotLevels.length > 0, forbidden: gotLevels.some((l) => e.forbid.includes(l)), wrongLevel: false, under: false, handled, chamberOk: null as boolean | null };
  }
  const wantLocal = e.localBody && ['city', 'county', 'school'].includes(e.localBody) ? e.localBody : null;
  const want = new Set<string>(e.primary.filter((l) => !(l === 'local' && wantLocal)));
  if (wantLocal && e.primary.includes('local')) want.add(`local:${wantLocal}`);
  const got = new Set<string>(gotLevels.filter((l) => !(l === 'local' && o.localBodies.length > 0)));
  for (const b of o.localBodies) if (gotLevels.includes('local')) got.add(`local:${b}`);
  // A fixture that expects local without naming the body accepts any local body.
  const norm = (s: Set<string>, loose: boolean) => [...s].map((x) => (loose && x.startsWith('local:') ? 'local' : x));
  const loose = e.primary.includes('local') && !wantLocal;
  const w = norm(want, loose);
  const g = norm(got, loose);
  const exact = same(g, w);
  const over = g.some((x) => !w.includes(x));
  const under = w.some((x) => !g.includes(x));
  const wrongLevel = gotLevels.length > 0 && !gotLevels.some((l) => e.primary.includes(l));
  const rightLevel = same(gotLevels, e.primary);
  const forbidden = gotLevels.some((l) => e.forbid.includes(l));
  const chamberOk = e.chamber === 'senate' || e.chamber === 'house' ? o.chamber === e.chamber : null;
  return { exact, rightLevel, over, forbidden, wrongLevel, under, handled: exact, chamberOk };
}

const pct = (n: number, d: number) => (d === 0 ? 'n/a' : `${n}/${d} (${Math.round((100 * n) / d)}%)`);

export function summarize(label: string, rows: { f: Fixture; j: ReturnType<typeof judge>; o: Outcome }[]) {
  const n = rows.length;
  const c = (p: (r: (typeof rows)[number]) => boolean) => rows.filter(p).length;
  const routable = rows.filter((r) => r.f.expect.outcome === 'route');
  return {
    set: label,
    n,
    exact: pct(c((r) => r.j.exact), n),
    rightLevel: pct(routable.filter((r) => r.j.rightLevel).length, routable.length),
    overRouted: pct(routable.filter((r) => r.j.over).length, routable.length),
    wrongLevel: pct(routable.filter((r) => r.j.wrongLevel).length, routable.length),
    forbidden: pct(c((r) => r.j.forbidden), n),
  };
}

/**
 * The safety metrics. FALSE FEDERAL: the correct body is not federal, but the
 * router selected a member of Congress. MISSED FEDERAL: the correct body is
 * federal and the router did not select Congress.
 */
export function federalSafety(rows: { f: Fixture; o: Outcome }[]) {
  const falseFederal = rows.filter((r) => !r.f.expect.primary.includes('federal') && r.o.levels.includes('federal')).map((r) => r.f.id);
  const missedFederal = rows.filter((r) => r.f.expect.primary.includes('federal') && !r.o.levels.includes('federal')).map((r) => r.f.id);
  return {
    falseFederal,
    nonFederalFixtures: rows.filter((r) => !r.f.expect.primary.includes('federal')).length,
    missedFederal,
    federalFixtures: rows.filter((r) => r.f.expect.primary.includes('federal')).length,
  };
}

export function scoreAll(fixtures: Fixture[], outcomes: Record<string, Outcome>) {
  const rows = fixtures.map((f) => ({ f, o: outcomes[f.id], j: judge(f, outcomes[f.id]) }));
  const unreach = rows.filter((r) => r.f.expect.outcome === 'unreachable');
  const unclear = rows.filter((r) => r.f.expect.outcome === 'unclear');
  const chamber = rows.filter((r) => r.j.chamberOk !== null);
  const checks = rows.filter((r) => r.o.check?.ran);
  const changed = checks.filter((r) => r.o.check?.changed);
  const calls = rows.reduce((a, r) => a + r.o.calls, 0);
  return {
    overall: summarize('all', rows),
    byGroup: [...new Set(fixtures.map((f) => f.group))].map((g) => summarize(g, rows.filter((r) => r.f.group === g))),
    cannotReachHandled: pct(unreach.filter((r) => r.j.handled).length, unreach.length),
    unclearHandled: pct(unclear.filter((r) => r.j.handled).length, unclear.length),
    chamberRight: pct(chamber.filter((r) => r.j.chamberOk).length, chamber.length),
    doubleCheck: {
      ran: pct(checks.length, rows.length),
      agreed: checks.filter((r) => r.o.check?.agreed === true).length,
      disagreed: checks.filter((r) => r.o.check?.agreed === false).length,
      changedAnswer: changed.length,
      // A change is a correction when the row was wrong without it and right with it, which needs the
      // pre-change answer; the live script records it as `firstExact`.
    },
    federal: federalSafety(rows),
    callsPerLetter: rows.length ? Math.round((100 * calls) / rows.length) / 100 : 0,
    rows,
  };
}
