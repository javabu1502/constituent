/**
 * Recipes for the hand-built local rosters, and the check that says which
 * rosters are out of date.
 *
 * A roster (src/data/local/<state>.json) says who holds each seat. Its recipe
 * (src/data/local/recipes/<state>.yaml) says how that list was built: where it
 * lives, how many seats to expect, how seats are elected, where the district
 * map came from, and the body's oddities. The state's calendar says when
 * election winners take office. With both, a refresh starts from notes, not
 * from scratch. Procedure: docs/local-rosters.md.
 *
 * Everything here is pure except loadRecipes, so the check is unit tested
 * against fixed dates.
 */
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';

export type BodyType = 'city' | 'county' | 'school_district';

export interface SeatedDate {
  date: string;
  confidence: 'confirmed' | 'observed' | 'to-verify';
  note?: string;
}

export interface Turnover {
  election: string;
  /** Per body type. A type left out has no known date yet; the election date stands in for it. */
  seated: Partial<Record<BodyType, SeatedDate>>;
}

export interface Recipe {
  name: string;
  type: BodyType;
  geoid: string;
  roster_url: string | null;
  seats_expected: number;
  seat_rule: string | null;
  contact: string;
  district_map?: string;
  map_source?: string;
  quirks?: string[];
  /** This body's own seating date for an election in the state calendar, when it differs from the state's date for its type. */
  seated_overrides?: Record<string, SeatedDate>;
  /** A body-specific election, such as a special election for one seat. */
  extra_turnovers?: Array<{ election: string; seated: string | null; confidence: SeatedDate['confidence']; note?: string }>;
}

export interface StateRecipes {
  state: string;
  calendar: Turnover[];
  bodies: Recipe[];
}

export interface RosterBody {
  name: string;
  type: string;
  seats: Array<{ verifiedAt?: string | null; unverified?: boolean | null }>;
}

export type BodyStatus =
  | { kind: 'stale'; since: string; election: string; confidence: SeatedDate['confidence'] }
  | { kind: 'upcoming'; election: string; seated: string; confidence: SeatedDate['confidence'] }
  | { kind: 'current' };

export interface BodyReport {
  name: string;
  type: string;
  seats: number;
  /** The oldest seat verification date on the body. */
  verifiedAt: string | null;
  unverifiedSeats: number;
  status: BodyStatus;
  problems: string[];
}

/** How far ahead an election counts as upcoming. */
export const UPCOMING_DAYS = 60;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Every turnover that applies to one body: the state's for its type, plus its own. */
export function turnoversFor(recipe: Recipe, calendar: Turnover[]): Array<{ election: string; seated: string; confidence: SeatedDate['confidence'] }> {
  const out = calendar.map((t) => {
    const s = recipe.seated_overrides?.[t.election] ?? t.seated?.[recipe.type];
    // No known seating date: the election date stands in, so a refresh is due as soon as the votes are in.
    return { election: t.election, seated: s?.date ?? t.election, confidence: s?.confidence ?? 'to-verify' };
  });
  for (const x of recipe.extra_turnovers ?? []) {
    out.push({ election: x.election, seated: x.seated ?? x.election, confidence: x.confidence });
  }
  return out.sort((a, b) => a.seated.localeCompare(b.seated));
}

/**
 * Where one body stands on `today` (YYYY-MM-DD). Stale: a turnover has seated
 * new members since the oldest seat was verified. Upcoming: the next election
 * or seating is within UPCOMING_DAYS. Pure.
 */
export function bodyStatus(recipe: Recipe, body: RosterBody, calendar: Turnover[], today: string): BodyReport {
  const dates = body.seats.map((s) => s.verifiedAt ?? '').filter(Boolean).sort();
  const verifiedAt = dates[0] ?? null;
  const problems: string[] = [];
  if (body.seats.length !== recipe.seats_expected) {
    problems.push(`has ${body.seats.length} seats; the recipe expects ${recipe.seats_expected}`);
  }
  if (body.type !== recipe.type) problems.push(`is a ${body.type} in the roster and a ${recipe.type} in the recipe`);

  const turnovers = turnoversFor(recipe, calendar);
  let status: BodyStatus = { kind: 'current' };
  const passed = turnovers.filter((t) => t.seated <= today && (!verifiedAt || verifiedAt < t.seated));
  if (passed.length) {
    const t = passed[passed.length - 1];
    status = { kind: 'stale', since: t.seated, election: t.election, confidence: t.confidence };
  } else {
    const horizon = addDays(today, UPCOMING_DAYS);
    const next = turnovers.find((t) => t.seated > today && (t.election <= horizon || t.seated <= horizon));
    if (next) status = { kind: 'upcoming', election: next.election, seated: next.seated, confidence: next.confidence };
  }
  return {
    name: body.name,
    type: body.type,
    seats: body.seats.length,
    verifiedAt,
    unverifiedSeats: body.seats.filter((s) => s.unverified).length,
    status,
    problems,
  };
}

/** Bodies with no recipe, and recipes with no body. Pure. */
export function unmatched(recipes: Recipe[], bodies: RosterBody[]): { noRecipe: string[]; noBody: string[] } {
  const r = new Set(recipes.map((x) => x.name));
  const b = new Set(bodies.map((x) => x.name));
  return { noRecipe: [...b].filter((n) => !r.has(n)), noBody: [...r].filter((n) => !b.has(n)) };
}

const LOCAL_DIR = path.join(process.cwd(), 'src', 'data', 'local');

/** Every state that has a roster, with its recipes and bodies. */
export function loadRecipes(): Array<{ state: string; recipes: StateRecipes; bodies: RosterBody[] }> {
  const out: Array<{ state: string; recipes: StateRecipes; bodies: RosterBody[] }> = [];
  for (const file of fs.readdirSync(LOCAL_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const roster = JSON.parse(fs.readFileSync(path.join(LOCAL_DIR, file), 'utf8')) as { state: string; bodies: RosterBody[] };
    const recipeFile = path.join(LOCAL_DIR, 'recipes', file.replace(/\.json$/, '.yaml'));
    const recipes = fs.existsSync(recipeFile)
      ? (YAML.parse(fs.readFileSync(recipeFile, 'utf8')) as StateRecipes)
      : { state: roster.state, calendar: [], bodies: [] };
    out.push({ state: roster.state, recipes, bodies: roster.bodies });
  }
  return out;
}
