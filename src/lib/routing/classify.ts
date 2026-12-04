/**
 * Step one (classifyAsk) and step two (doubleCheck) of routing. The model is
 * called through an injected function so every branch can be tested without
 * the network. A truncated or unparseable answer is a failure, never a level.
 */
import { deDash, extractJSON } from '@/lib/claude';
import { classifyByRules } from './rules';
import {
  ALL_BODIES,
  levelOf,
  type BodyId,
  type CheckResult,
  type ClassifyResult,
  type Confidence,
  type ModelFn,
  type RouteInput,
} from './types';

/** The JSON is four short fields and a one-line reason; 600 tokens cannot cut it off. */
export const CLASSIFY_MAX_TOKENS = 600;

const GLOSSARY = `Bodies you can name (use the id exactly):
- us_congress: Congress as a whole. Federal laws, federal budget and taxes, Medicare, Social Security, tariffs, immigration law, federal student loans, national programs.
- us_senate: the U.S. Senate alone. Confirmations, treaties, impeachment trials, filibuster rules, Senate holds.
- us_house: the U.S. House alone. Starting an impeachment, bills that must start in the House.
- state_legislature: state laws and the state budget. K-12 funding formulas, Medicaid decisions, criminal law and bail law, state taxes, insurance and professional licensing law, state minimum wage and leave laws, state university funding, state programs.
- city_council: city ordinances, zoning and land use inside a city, city streets and parks, city police, trash, city business licenses and short-term rental rules inside a city.
- county_commission: county budget, sheriff and jail, assessor and property valuation, county roads and unincorporated areas, county health and social services, county crisis response funding, animal control.
- school_board: one K-12 school district: boundaries, bus routes, district budget, curriculum, books, superintendent, school staffing, district policy.
- utility_regulator: a state public utilities commission or similar regulator that decides utility rate cases.
- transit_board: a regional transit authority board.
- special_district: a water authority, hospital district, library district, airport authority, or other special-purpose district.
- planning_commission: a city or county planning or zoning commission, or a board of adjustment.
- state_agency: a state agency making an administrative decision (DMV, state health department, state licensing board).
- federal_agency: a federal agency making an administrative or rulemaking decision (FDA, EPA, Department of Education).
- court: a court.
- governor: the governor acting alone.
- unclear: no body can be named from the words, or the words are not a request to any government.`;

export const CLASSIFY_SYSTEM = `You decide which government body has the power to do what a person is asking for. Only name a body that can actually act. Do not name several to be safe: choose the one body that holds the power. If the words are too vague to name one, answer unclear.

${GLOSSARY}

Return ONLY JSON with exactly these fields:
{"power":"what action is being asked, at most 15 words","body":"<one id from the list>","level":"federal"|"state"|"local"|"none","chamber":"senate"|"house"|"both"|null,"confidence":"high"|"medium"|"low","reason":"one short clause naming what the body decides, written so it can follow the word 'because', with no leading 'because'"}
Level is federal for us_*, state for state_*, local for city, county, school and local boards, none for unclear. Chamber is only for federal bodies. Write the reason in the language named in the request. Use high only when you are sure.`;

export const CHECK_SYSTEM = `A person wrote a request to their government. Someone proposes which body should receive it. Decide for yourself whether that body has the power to do what is asked. If it does, agree. If it does not, give the body that does. If the words are too vague to say, answer unclear.

${GLOSSARY}

Return ONLY JSON: {"agrees":true|false,"body":"<one id from the list: the proposed body if you agree, otherwise the right one>","confidence":"high"|"medium"|"low","reason":"one short clause, no leading 'because', in the language named in the request"}`;

function context(input: RouteInput): string {
  const lines = [
    `Language for the reason: ${input.lang === 'es' ? 'Spanish' : 'English'}`,
    input.state ? `State of residence: ${input.state}` : '',
    input.city ? `City: ${input.city}` : '',
    input.county ? `County: ${input.county}` : '',
    input.localBodies ? `Local bodies the person can write to: ${input.localBodies.join(', ') || 'none'}` : '',
    input.category ? `Topic label: ${input.category}` : '',
    `Their words about the issue: ${input.issue}`,
    input.ask ? `What they ask for: ${input.ask}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

const CONF = new Set<Confidence>(['high', 'medium', 'low']);
const asConfidence = (v: unknown): Confidence | null => (typeof v === 'string' && CONF.has(v as Confidence) ? (v as Confidence) : null);
const asBody = (v: unknown): BodyId | null => (typeof v === 'string' && (ALL_BODIES as readonly string[]).includes(v) ? (v as BodyId) : null);
const clean = (v: unknown, max: number): string => deDash(String(v ?? '').trim()).slice(0, max);

/** Pure parse and validation of the first-step reply. Exported for tests. */
export function parseClassification(text: string, stopReason: string | null): ClassifyResult {
  if (stopReason === 'max_tokens') return { ok: false, error: 'truncated' };
  const raw = extractJSON(text) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid', detail: 'not an object' };
  const body = asBody(raw.body);
  const confidence = asConfidence(raw.confidence);
  if (!body || !confidence) return { ok: false, error: 'invalid', detail: 'body or confidence' };
  const level = raw.level === 'none' ? null : raw.level;
  // Courts and similar have no level of their own; every other body must agree with the level given.
  if (body !== 'court' && (level ?? null) !== levelOf(body)) return { ok: false, error: 'invalid', detail: 'level does not match body' };
  const reason = clean(raw.reason, 240);
  if (!reason && body !== 'unclear') return { ok: false, error: 'invalid', detail: 'no reason' };
  return { ok: true, source: 'model', bodies: [body], confidence, power: clean(raw.power, 160), reason };
}

export function parseCheck(text: string, stopReason: string | null): CheckResult {
  if (stopReason === 'max_tokens') return { ok: false, error: 'truncated' };
  const raw = extractJSON(text) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid', detail: 'not an object' };
  const body = asBody(raw.body);
  const confidence = asConfidence(raw.confidence);
  if (!body || !confidence || typeof raw.agrees !== 'boolean') return { ok: false, error: 'invalid', detail: 'fields' };
  return { ok: true, agrees: raw.agrees, body, confidence, reason: clean(raw.reason, 240) };
}

/** Rules first, then one model call. */
export async function classifyAsk(input: RouteInput, model: ModelFn): Promise<ClassifyResult> {
  const byRule = classifyByRules(input);
  if (byRule) return byRule;
  try {
    const r = await model({ system: CLASSIFY_SYSTEM, user: context(input), maxTokens: CLASSIFY_MAX_TOKENS, feature: 'routing' });
    return parseClassification(r.text, r.stopReason);
  } catch (e) {
    return { ok: false, error: 'api', detail: e instanceof Error ? e.message : 'model call failed' };
  }
}

/**
 * Independent second opinion. It sees the person's words and the proposed
 * body, and nothing of the first answer's reasoning or confidence.
 */
export async function doubleCheck(input: RouteInput, proposed: BodyId[], model: ModelFn): Promise<CheckResult> {
  try {
    const hint = input.draftReason ? `\nThe drafted letter's own note on who can act: ${input.draftReason.slice(0, 240)}` : '';
    const user = `${context(input)}${hint}\nProposed recipient: ${proposed.join(' and ')}`;
    const r = await model({ system: CHECK_SYSTEM, user, maxTokens: CLASSIFY_MAX_TOKENS, feature: 'routing_check' });
    return parseCheck(r.text, r.stopReason);
  } catch (e) {
    return { ok: false, error: 'api', detail: e instanceof Error ? e.message : 'model call failed' };
  }
}
