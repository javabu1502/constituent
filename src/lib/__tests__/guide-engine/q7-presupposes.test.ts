/**
 * Q7 (no presupposition) against real wordings. Every row is a wording the
 * model wrote in the saved live runs (engine-topics run1 to run3) that the old,
 * broad Q7 rejected, labelled keep or reject by hand with a reason; the last
 * three are the graded report's own bad examples. The validator must agree
 * with every label: a wording is rejected only when it asserts something about
 * the person's life or the policy's effect that they did not say.
 */
import { describe, expect, it } from 'vitest';
import rows from './q7-wordings.json';
import { presupposes } from '@/lib/guide-engine';
import { campaignGuideDef } from '@/lib/campaign-guide-state';

interface Row { id: string; topic: string; wording: string; their: string; label: 'keep' | 'reject'; reason: string; real: boolean }

describe('Q7 precise presupposition', () => {
  it('has at least 20 real labelled wordings', () => {
    expect((rows as Row[]).filter((r) => r.real).length).toBeGreaterThanOrEqual(20);
  });
  for (const r of rows as Row[]) {
    it(`${r.label}: ${r.wording} (${r.reason})`, () => {
      const lang = /[¿¡]|\b(usted|cuántas|su|trabajo)\b/i.test(r.wording) ? 'es' : 'en';
      const out = presupposes(r.wording, r.their, r.topic, campaignGuideDef.lexicon, lang);
      expect(out !== null, JSON.stringify(out)).toBe(r.label === 'reject');
    });
  }
});
