/**
 * Browser side of routing: ask /api/route-ask, and if that cannot be reached
 * decide from the deterministic rules alone. A failure never widens the
 * audience: with no rule the result is "unclear", one narrow default, flagged.
 */
import { classifyByRules } from './rules';
import { resolveRouting } from './resolve';
import type { RouteInput, RoutingDecision } from './types';

export async function requestRouting(input: RouteInput, fetchImpl: typeof fetch = fetch): Promise<RoutingDecision> {
  try {
    const res = await fetchImpl('/api/route-ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.decision && typeof data.decision.status === 'string' && Array.isArray(data.decision.targets?.levels)) return data.decision as RoutingDecision;
    }
  } catch {
    // fall through to the local decision
  }
  const byRule = classifyByRules(input);
  return resolveRouting(byRule ?? { ok: false, error: 'api' }, null, input);
}
