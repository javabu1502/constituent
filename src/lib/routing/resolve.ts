/**
 * Combine the first answer and the double check into one decision. Primary
 * only: one body, never extra levels "to be safe". When the two disagree or
 * confidence is low the narrower, better supported body is chosen and the
 * decision is marked for confirmation.
 */
import {
  chamberOf,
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
 * agencies; Congress funds and oversees federal agencies. A utility regulator,
 * a transit board, a special district, a court or the governor has no such
 * body in the product, so there is no fallback.
 */
export const INFLUENCE_FALLBACK: Partial<Record<BodyId, BodyId>> = {
  planning_commission: 'city_council',
  state_agency: 'state_legislature',
  federal_agency: 'us_congress',
};

const SCOPE: Record<string, number> = { local: 1, state: 2, federal: 3 };
function narrowness(bodies: BodyId[]): number {
  const b = bodies[0];
  if (b === 'us_house' || b === 'us_senate') return 2.5;
  return SCOPE[levelOf(b) ?? 'federal'] ?? 4;
}

export function targetsFor(bodies: BodyId[]): RoutingTargets {
  const levels = [...new Set(bodies.map((b) => levelOf(b)).filter((l): l is NonNullable<typeof l> => !!l))];
  const localBodies = [...new Set(bodies.map((b) => localBodyOf(b)).filter((l): l is LocalBody => !!l))];
  const chambers = bodies.map(chamberOf).filter((c): c is NonNullable<typeof c> => !!c);
  const chamber = chambers.length === 1 && bodies.filter((b) => levelOf(b) === 'federal').length === 1 ? chambers[0] : null;
  return { levels, localBodies, chamber: chamber === 'both' ? null : chamber };
}

const NONE: RoutingTargets = { levels: [], localBodies: [], chamber: null };

function make(
  partial: Pick<RoutingDecision, 'status' | 'bodies' | 'targets' | 'confidence' | 'source' | 'reason'> & Partial<RoutingDecision>,
  needsConfirmation: boolean,
  check: RoutingDecision['check'],
): RoutingDecision {
  return { needsConfirmation, check, ...partial };
}

export function resolveRouting(first: ClassifyResult, check: CheckResult | null, input: RouteInput): RoutingDecision {
  if (!first.ok) {
    // A failed classification is never a reason to write to more bodies.
    return unclear('failed', 'low', '', { ran: false, agreed: null, changed: false });
  }
  const source = first.source === 'rule' ? `rule:${first.rule}` : 'model';
  let bodies = first.bodies;
  let confidence = first.confidence;
  let reason = first.reason;
  let needs = false;
  const log = { ran: check !== null, agreed: null as boolean | null, changed: false };

  if (check) {
    if (!check.ok) {
      needs = true;
    } else {
      const same = bodies.length === 1 && check.body === bodies[0];
      log.agreed = same;
      if (same) {
        confidence = lower(confidence, check.confidence);
        needs = confidence === 'low';
      } else {
        needs = true;
        const mine = bodies[0];
        let useCheck: boolean;
        if (check.body === 'unclear') useCheck = false;
        else if (mine === 'unclear' || bodies.length !== 1) useCheck = true;
        else if (RANK[check.confidence] !== RANK[confidence]) useCheck = RANK[check.confidence] > RANK[confidence];
        else useCheck = narrowness([check.body]) < narrowness(bodies);
        if (useCheck) {
          bodies = [check.body];
          confidence = lower(confidence, check.confidence);
          reason = check.reason || reason;
          log.changed = true;
        } else {
          confidence = lower(confidence, check.confidence);
        }
      }
    }
  }

  const body = bodies[0];
  if (body === 'unclear' && bodies.length === 1) return unclear(source, confidence, '', log);

  // Several explicitly named bodies are only possible from the rules and each must be reachable.
  const reachable = bodies.every((b) => isReachable(b) && (localBodyOf(b) === null || !input.localBodies || input.localBodies.includes(localBodyOf(b)!)));
  if (reachable) {
    return make({ status: 'routed', bodies, targets: targetsFor(bodies), confidence, source, reason }, needs || confidence === 'low', log);
  }

  // The body that holds the power is one the product has no officials for.
  const via = INFLUENCE_FALLBACK[body];
  const viaOk = via && isReachable(via) && (localBodyOf(via) === null || !input.localBodies || input.localBodies.includes(localBodyOf(via)!));
  if (viaOk) {
    return make({ status: 'unreachable', bodies, viaBody: via, targets: targetsFor([via]), confidence, source, reason }, true, log);
  }
  return make({ status: 'unreachable', bodies, targets: NONE, confidence, source, reason }, false, log);
}

/** No body could be named: default narrowly to the person's own U.S. representative and ask. */
function unclear(source: string, confidence: Confidence, reason: string, check: RoutingDecision['check']): RoutingDecision {
  return {
    status: 'unclear',
    needsConfirmation: true,
    bodies: ['unclear'],
    targets: targetsFor(['us_house']),
    confidence,
    source,
    reason,
    check,
  };
}
