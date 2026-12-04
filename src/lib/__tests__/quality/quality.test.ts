/**
 * Runs every case in cases.json against the product with the model mocked.
 *
 * - A case not listed in known-failures.json must have no failures.
 * - A case listed there must fail with exactly the listed rule ids. If it
 *   starts passing the test says "remove <id> from known-failures.json"; if it
 *   fails in a different way it says which rules to change.
 * - `selfCheck` problems (the case data and the checkers disagree) are never
 *   allowed and never listed.
 * - Skipped assertions must be exactly the ones in blocked.json.
 */
import { describe, it, expect, vi } from 'vitest';
import knownRaw from './known-failures.json';
import blockedRaw from './blocked.json';
import { CASES, runCase, ruleIds, areaOf } from './harness';
import { regenerate } from './regen';

// The letter driver runs the product's own draftCoreMessage; only the model is mocked.
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  const { letterModel } = await import('./letter-model');
  return { ...actual, callClaude: letterModel };
});

interface Known { rules: string[]; reason: string }
const known = knownRaw as Record<string, Known>;
const blocked = blockedRaw as Record<string, { needs: string; skipped: string[] }>;

const RULE_ID = /^(Q|H|S|L)\d{1,2}$/;

// QUALITY_REGEN=1 rewrites the two JSON files from the current run (see docs/quality-harness.md).
if (process.env.QUALITY_REGEN === '1') {
  it('regenerates known-failures.json and blocked.json', async () => {
    const n = await regenerate();
    expect(n.known).toBeGreaterThanOrEqual(0);
  });
}

describe('case file', () => {
  it('has the 123 cases, by area', () => {
    const by: Record<string, number> = {};
    for (const c of CASES.cases) by[areaOf(c)] = (by[areaOf(c)] ?? 0) + 1;
    expect(CASES.cases).toHaveLength(123);
    expect(by).toEqual({ campaign: 35, story: 37, letter: 13, contact: 24, compose: 11, revise: 2, follow_up_questions: 1 });
  });
  it('has unique ids', () => expect(new Set(CASES.cases.map((c) => c.id)).size).toBe(CASES.cases.length));
});

describe('known-failures.json and blocked.json', () => {
  const ids = new Set(CASES.cases.map((c) => c.id));
  it('list only real cases', () => {
    for (const id of [...Object.keys(known), ...Object.keys(blocked)]) expect(ids.has(id), `${id} is not a case`).toBe(true);
  });
  it('use real rule ids and carry a one-line reason', () => {
    for (const [id, k] of Object.entries(known)) {
      expect(k.rules.length, id).toBeGreaterThan(0);
      for (const r of k.rules) expect(RULE_ID.test(r), `${id}: ${r}`).toBe(true);
      expect(k.reason.length, id).toBeGreaterThan(10);
      expect(k.reason.includes('\n'), id).toBe(false);
    }
  });
});

describe('quality bar', () => {
  for (const c of CASES.cases) {
    it(c.id, async () => {
      const r = await runCase(c);
      expect(r.selfCheck, 'the case data and the checkers disagree (a harness bug, never a known failure)').toEqual([]);

      const actual = ruleIds(r);
      const listed = known[c.id];
      if (listed) {
        if (actual.length === 0) throw new Error(`${c.id} now passes: remove ${c.id} from known-failures.json`);
        const want = [...listed.rules].sort();
        if (JSON.stringify(actual) !== JSON.stringify(want)) {
          throw new Error(`${c.id} fails differently. Listed: ${want.join(', ')}. Now: ${actual.join(', ')}. Update known-failures.json.\n${r.failures.map((f) => `  ${f.rule} ${f.detail}`).join('\n')}`);
        }
      } else if (actual.length) {
        throw new Error(`${c.id} fails ${actual.join(', ')} and is not in known-failures.json:\n${r.failures.map((f) => `  ${f.rule} ${f.detail}`).join('\n')}`);
      }

      const skipped = blocked[c.id]?.skipped ?? [];
      expect([...r.skipped].sort(), `skipped assertions differ from blocked.json for ${c.id}`).toEqual([...skipped].sort());
    });
  }
});
