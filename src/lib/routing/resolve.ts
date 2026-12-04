/**
 * Combine the first answer and the double check into one decision.
 *
 * COMPLIANCE: a Senate or House office may only receive a letter about a
 * federal matter (src/lib/cwc/COMPLIANCE.md, "Topic jurisdiction ENFORCED").
 * Congress is therefore selected only on positive evidence: a rule (bill,
 * named federal body or program, federal casework), or the model answering
 * federal with high confidence and the double check agreeing. Uncertainty, a
 * disagreement or a failure never ends at Congress; it ends at a state or
 * local body that has a role, or at no platform delivery at all.
 *
 * Otherwise primary only: one body, never extra levels "to be safe". The
 * double check never changes the answer; it only sets "needs confirmation",
 * which is for our log, not for the person.
 */
import {
  chamberOf,
  isFederalBody,
  isReachable,
  levelOf,
  localBodyOf,
  type BodyId,
  type CheckResult,
  type ClassifyResult,
  type Confidence,
  type LocalBody,
  type RouteInput,
  type RoutingDecision,
  type RoutingTargets,
} from './types';

const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const lower = (a: Confidence, b: Confidence): Confidence => (RANK[a] <= RANK[b] ? a : b);

/**
 * A body the product has no officials for may still be influenced by one it
 * has, but only where that is true: a city council appoints and hears appeals
 * from its planning commission; the legislature funds and oversees state
 * agencies; Congress funds and oversees federal agencies (only when the matter
 * is federal on positive evidence). A utility regulator, a transit board, a
 * special district, a court or the governor has no such body in the product, so
 * there is no fallback, and never Congress.
 */
export const INFLUENCE_FALLBACK: Partial<Record<BodyId, BodyId>> = {
  planning_commission: 'city_council',
  state_agency: 'state_legislature',
  federal_agency: 'us_congress',
};

export function targetsFor(bodies: BodyId[]): RoutingTargets {
  const levels = [...new Set(bodies.map((b) => levelOf(b)).filter((l): l is NonNullable<typeof l> => !!l))];
  const localBodies = [...new Set(bodies.map((b) => localBodyOf(b)).filter((l): l is LocalBody => !!l))];
  const chambers = bodies.map(chamberOf).filter((c): c is NonNullable<typeof c> => !!c);
  const chamber = chambers.length === 1 && bodies.filter((b) => levelOf(b) === 'federal').length === 1 ? chambers[0] : null;
  return { levels, localBodies, chamber: chamber === 'both' ? null : chamber };
}

const NONE: RoutingTargets = { levels: [], localBodies: [], chamber: null };

const localOk = (b: BodyId, input: RouteInput) => localBodyOf(b) === null || !input.localBodies || input.localBodies.includes(localBodyOf(b)!);

export function resolveRouting(first: ClassifyResult, check: CheckResult | null, input: RouteInput): RoutingDecision {
  if (!first.ok) {
    // A failed classification never widens the audience, and never reaches Congress.
    return noDelivery('failed', 'low', '', { ran: false, agreed: null, changed: false });
  }
  const source = first.source === 'rule' ? `rule:${first.rule}` : 'model';
  let bodies = first.bodies;
  let confidence = first.confidence;
  let reason = first.reason;
  let needs = false;
  let basis = source;
  const log = { ran: check !== null, agreed: null as boolean | null, changed: false };
  let agreed = false;

  if (check) {
    if (!check.ok) {
      needs = true;
    } else {
      agreed = bodies.length === 1 && check.body === bodies[0];
      log.agreed = agreed;
      confidence = lower(confidence, check.confidence);
      needs = !agreed || check.confidence === 'low' || confidence === 'low';
    }
  }

  let federalOk = false;
  if (bodies.some(isFederalBody)) {
    const checkAgrees = !!check && check.ok && agreed;
    if (first.source === 'rule' && first.confidence === 'high') {
      federalOk = true;
    } else if (first.source === 'rule' && checkAgrees && check.ok && check.confidence === 'high') {
      federalOk = true;
      basis = 'rule+double_check';
    } else if (first.source === 'model' && first.confidence === 'high' && checkAgrees && check.ok && check.confidence !== 'low') {
      federalOk = true;
      basis = 'model+double_check';
    }
    if (!federalOk) {
      // Not federal on positive evidence. Fall to a state or local body only when the
      // independent check named one that has a role; otherwise nothing is delivered.
      const alt = check && check.ok ? check.body : null;
      if (alt && isReachable(alt) && !isFederalBody(alt) && localOk(alt, input)) {
        bodies = [alt];
        reason = check && check.ok ? check.reason || reason : reason;
        basis = 'demoted:not_federal';
        needs = true;
      } else {
        return noDelivery(`demoted:${source}`, confidence, reason, log, bodies);
      }
    }
  }

  const body = bodies[0];
  if (body === 'unclear' && bodies.length === 1) return noDelivery(source, confidence, '', log);

  const reachable = bodies.every((b) => isReachable(b) && localOk(b, input));
  if (reachable) {
    return { status: 'routed', bodies, targets: targetsFor(bodies), confidence, source, basis, federalOk, reason, needsConfirmation: needs || confidence === 'low', check: log };
  }

  // The body that holds the power is one the product has no officials for.
  const via = INFLUENCE_FALLBACK[body];
  const viaOk = via && isReachable(via) && localOk(via, input) && (!isFederalBody(via) || federalOk);
  if (viaOk) {
    return { status: 'unreachable', bodies, viaBody: via, targets: targetsFor([via]), confidence, source, basis, federalOk, reason, needsConfirmation: true, check: log };
  }
  return { status: 'unreachable', bodies, targets: NONE, confidence, source, basis, federalOk: false, reason, needsConfirmation: false, check: log };
}

/** No body could be named with support: nothing is delivered by the platform. */
function noDelivery(source: string, confidence: Confidence, reason: string, check: RoutingDecision['check'], bodies: BodyId[] = ['unclear']): RoutingDecision {
  return { status: 'unclear', needsConfirmation: true, bodies: bodies.length ? [bodies[0]] : ['unclear'], targets: NONE, confidence, source, basis: 'none', federalOk: false, reason, check };
}

/** The officials for the chosen body are not in the lookup: nothing is delivered by the platform. */
export function withoutRecipients(d: RoutingDecision): RoutingDecision {
  return { ...d, status: 'unclear', targets: NONE, viaBody: undefined, basis: 'none', federalOk: false, needsConfirmation: true };
}
