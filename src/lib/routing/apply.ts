/**
 * Turn a decision into the officials who get the letter. The officials lookup
 * itself is untouched: this only filters what it returned.
 */
import type { Official } from '@/lib/types';
import { localBodyKind } from '@/lib/local-routing';
import type { RoutingTargets } from './types';

const KIND = { city: 'city', county: 'county', school: 'school_district' } as const;

export function officialsForTargets(officials: Official[], t: RoutingTargets): Official[] {
  return officials.filter((o) => {
    const level = (o.level as string) ?? 'federal';
    if (!t.levels.includes(level as 'federal' | 'state' | 'local')) return false;
    if (level === 'local') return t.localBodies.some((b) => localBodyKind(o) === KIND[b]);
    if (level === 'federal' && t.chamber) return (o.chamber === 'senate') === (t.chamber === 'senate');
    return true;
  });
}
