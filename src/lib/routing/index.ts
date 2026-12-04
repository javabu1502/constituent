import { classifyAsk, doubleCheck } from './classify';
import { resolveRouting } from './resolve';
import type { ModelFn, RouteInput, RoutingDecision } from './types';

export * from './types';
export { classifyByRules } from './rules';
export { classifyAsk, doubleCheck } from './classify';
export { resolveRouting, withoutRecipients } from './resolve';

/**
 * The only question the delivery layer should ask: may this letter go to a
 * Senate or House office? True only when the matter is federal on positive
 * evidence (see resolve.ts). The basis to record is `decision.basis`.
 */
export function isFederalMatter(decision: Pick<RoutingDecision, 'federalOk' | 'targets'>): boolean {
  return decision.federalOk === true && decision.targets.levels.includes('federal');
}

/**
 * The whole decision. The double check runs when no deterministic rule fired
 * (the model alone decided) or when the first answer is not high confidence.
 */
export async function decideRouting(input: RouteInput, model: ModelFn): Promise<RoutingDecision> {
  const first = await classifyAsk(input, model);
  const needCheck = first.ok && (first.source === 'model' || first.confidence !== 'high');
  const check = needCheck && first.ok ? await doubleCheck(input, first.bodies, model) : null;
  return resolveRouting(first, check, input);
}
