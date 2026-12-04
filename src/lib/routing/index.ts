import { classifyAsk, doubleCheck } from './classify';
import { resolveRouting } from './resolve';
import type { ModelFn, RouteInput, RoutingDecision } from './types';

export * from './types';
export { classifyByRules } from './rules';
export { classifyAsk, doubleCheck } from './classify';
export { resolveRouting } from './resolve';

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
