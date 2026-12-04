/** The model's subject is handed on as the person's own only when it is true to what they said; main's `subject` field is unchanged. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

let subjectOut = '';
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      return JSON.stringify({
        body: 'I support SB 121 and want to see it pass. Our high school has two counselors for 1100 students and kids wait weeks to see one. SB 121 would help our schools fix that.',
        subject: subjectOut,
        opening: 'I am writing as your constituent about school counselors.',
        ask: 'Please support SB 121.',
        jurisdiction: { federal: 0, state: 2, local: 0 },
        jurisdiction_reason: 'The state funds it.',
        federal_chamber: 'both',
      });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';

const campaign = { headline: 'School counselors', description: 'Fund counselors.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: 'SB 121', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'fit' } as never;
const said = ['Our high school has two counselors for 1100 students.', 'Kids wait weeks to see one.'];

async function run() {
  const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said.join(' '), interview } as never, campaign);
  return (await res.json()) as Record<string, unknown>;
}

describe('drafted subject truth', () => {
  beforeEach(() => { subjectOut = ''; });
  it('keeps a subject made of her own words', async () => {
    subjectOut = 'Our high school has 2 counselors for 1,100 students';
    const out = await run();
    expect(out.subject_personal).toBe(subjectOut);
    expect(out.subject_drafted).toBe(true);
  });
  it('does not keep one with an invented fact', async () => {
    subjectOut = 'Our high school lost its counselors after the budget cut';
    const out = await run();
    expect(out.subject_personal).toBeNull();
    expect(String(out.subject_reason)).toContain('not theirs');
  });
  it('does not keep a question or a death', async () => {
    for (const s of ['Why do kids wait weeks to see a counselor', 'Our counselors and a death at our high school']) {
      subjectOut = s;
      expect((await run()).subject_personal).toBeNull();
    }
  });
});
