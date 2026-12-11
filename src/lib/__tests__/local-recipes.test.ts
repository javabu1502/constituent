import { describe, it, expect } from 'vitest';
import { bodyStatus, loadRecipes, turnoversFor, unmatched, type Recipe, type Turnover } from '../local-recipes';

const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  name: 'Reno City Council', type: 'city', geoid: '3260600', roster_url: 'https://example.gov', seats_expected: 2,
  seat_rule: 'ward', contact: '2 by contact form only', ...over,
});
const body = (verifiedAt: string, n = 2) => ({ name: 'Reno City Council', type: 'city', seats: Array.from({ length: n }, () => ({ verifiedAt })) });
const calendar: Turnover[] = [
  { election: '2026-11-03', seated: { city: { date: '2026-11-23', confidence: 'observed' }, county: { date: '2027-01-04', confidence: 'to-verify' } } },
  { election: '2028-11-07', seated: {} },
];

describe('bodyStatus', () => {
  it('is stale once winners took office after the last verification', () => {
    const r = bodyStatus(recipe(), body('2026-09-28'), calendar, '2026-12-11');
    expect(r.status).toMatchObject({ kind: 'stale', since: '2026-11-23', election: '2026-11-03' });
  });

  it('is current when verified after the seating', () => {
    expect(bodyStatus(recipe(), body('2026-11-23'), calendar, '2026-12-11').status.kind).toBe('current');
  });

  it('uses the oldest seat, so one stale seat makes the body stale', () => {
    const b = { name: 'Reno City Council', type: 'city', seats: [{ verifiedAt: '2026-12-01' }, { verifiedAt: '2026-09-28' }] };
    expect(bodyStatus(recipe(), b, calendar, '2026-12-11').status.kind).toBe('stale');
  });

  it('flags a county as upcoming before its January seating, then stale after', () => {
    const r = recipe({ type: 'county' });
    const b = { ...body('2026-09-28'), type: 'county' };
    expect(bodyStatus(r, b, calendar, '2026-12-11').status).toMatchObject({ kind: 'upcoming', seated: '2027-01-04' });
    expect(bodyStatus(r, b, calendar, '2027-01-05').status).toMatchObject({ kind: 'stale', since: '2027-01-04' });
  });

  it('uses a body\'s own seating date over the state\'s', () => {
    const r = recipe({ seated_overrides: { '2026-11-03': { date: '2027-01-04', confidence: 'confirmed' } } });
    expect(bodyStatus(r, body('2026-09-28'), calendar, '2026-12-11').status).toMatchObject({ kind: 'upcoming', seated: '2027-01-04' });
  });

  it('uses the election date when no seating date is known', () => {
    const t = turnoversFor(recipe(), calendar).find((x) => x.election === '2028-11-07')!;
    expect(t.seated).toBe('2028-11-07');
    expect(t.confidence).toBe('to-verify');
  });

  it('counts a body-specific special election', () => {
    const r = recipe({ extra_turnovers: [{ election: '2026-12-15', seated: null, confidence: 'to-verify' }] });
    expect(bodyStatus(r, body('2026-12-07'), calendar, '2026-12-16').status).toMatchObject({ kind: 'stale', since: '2026-12-15' });
  });

  it('reports a seat count that no longer matches the recipe', () => {
    expect(bodyStatus(recipe({ seats_expected: 7 }), body('2026-12-01'), calendar, '2026-12-11').problems[0]).toMatch(/expects 7/);
  });
});

/** Every roster body has a recipe and every recipe has a body, with the same type and seat count. */
describe('the recipe files match the rosters', () => {
  for (const { state, recipes, bodies } of loadRecipes()) {
    it(`${state}: one recipe per body`, () => {
      expect(unmatched(recipes.bodies, bodies)).toEqual({ noRecipe: [], noBody: [] });
    });
    it(`${state}: types and seat counts agree`, () => {
      const byName = new Map(recipes.bodies.map((r) => [r.name, r]));
      const off = bodies
        .map((b) => ({ b, r: byName.get(b.name)! }))
        .filter(({ b, r }) => r && (r.type !== b.type || r.seats_expected !== b.seats.length))
        .map(({ b }) => b.name);
      expect(off).toEqual([]);
    });
    it(`${state}: has a calendar with valid dates`, () => {
      expect(recipes.calendar.length).toBeGreaterThan(0);
      for (const t of recipes.calendar) {
        expect(t.election).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        for (const s of Object.values(t.seated ?? {})) {
          expect(s!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          expect(['confirmed', 'observed', 'to-verify']).toContain(s!.confidence);
        }
      }
    });
  }
});
