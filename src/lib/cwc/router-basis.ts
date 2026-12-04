import { decideRouting, isFederalMatter } from '@/lib/routing';
import { anthropicRoutingModel } from '@/lib/routing/model';
import type { FederalBasis } from './federal-gate';

/**
 * The /contact federal basis, from the routing module (PR #61): the same
 * decision the constituent's screen used, asked again on the server because a
 * deep link that preselects a representative, a restored draft and a direct
 * API caller reach the send step with Congress selected and no decision.
 *
 * Federal only when `isFederalMatter(decision)` is true; the basis recorded is
 * `decision.basis`. Any failure returns null, which the gate treats as not
 * deliverable. It may call the routing model when no rule decides (the
 * cheapest model the app uses); the delivery worker never does.
 */
export async function routerFederalBasis(
  input: { issue: string; ask?: string; state?: string; city?: string },
  model = anthropicRoutingModel,
  decide = decideRouting,
): Promise<FederalBasis | null> {
  try {
    const decision = await decide({ issue: input.issue, ask: input.ask, state: input.state, city: input.city }, model);
    if (!isFederalMatter(decision)) return null;
    return { source: 'router', evidence: decision.basis.slice(0, 100) };
  } catch {
    return null;
  }
}
