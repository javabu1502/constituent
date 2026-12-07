/**
 * The claim judge plus one redraft: an empty list ships the first draft, a flagged cause or a muddled stance triggers exactly one
 * redraft, a redraft that loses something of the person's loses to the first draft, and a judge failure ships the first draft.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

let bodies: string[] = [];
let verdict: unknown = { unsupported: [], stance_ok: true };
let judgeThrows = false;
let calls: { system: string; feature?: string }[] = [];
let judgeCalls = 0;
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') {
        judgeCalls++;
        if (judgeThrows) throw new Error('timeout');
        return JSON.stringify(verdict);
      }
      calls.push({ system, feature: opts.feature });
      const body = bodies[Math.min(calls.length - 1, bodies.length - 1)];
      return JSON.stringify({ body, subject: '', opening: 'I am writing as your constituent about meals.', ask: 'Please support the county meal program.', jurisdiction: { federal: 0, state: 0, local: 2 }, jurisdiction_reason: 'The county funds it.', federal_chamber: 'both' });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';

const campaign = { headline: 'Keep senior meals', description: 'Keep meals five days a week.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: 'Measure 5', bill_title: null, stage_goal: null, bill_level: null, target_level: 'local' };
const said = ['My dad is 88 and gets these meals.', 'Last winter he fell and the meal driver found him in February.'];
const FIRST = 'I support Measure 5 to keep home-delivered meals at five days a week. My dad is 88 and receives these meals. Last winter he fell, and the meal driver found him in February. The county is cutting the program because it ran out of money.';
const FIRST_FLAG = { sentence: 'The county is cutting the program because it ran out of money.', part: 'a cause nobody stated' };
const GOOD = 'I support Measure 5 to keep home-delivered meals at five days a week. My dad is 88 and receives these meals. Last winter he fell, and the meal driver found him in February. Homebound seniors rely on that delivery.';
const LOSSY = 'I support Measure 5 to keep home-delivered meals at five days a week. Homebound seniors rely on that delivery, and the county should keep it.';

async function run() {
  const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said.join(' '), interview } as never, campaign as never);
  return (await res.json()) as { body: string };
}

describe('claim judge', () => {
  beforeEach(() => { bodies = []; calls = []; judgeCalls = 0; judgeThrows = false; verdict = { unsupported: [], stance_ok: true }; });

  it('an empty list ships the first draft with one judge call and no redraft', async () => {
    bodies = [FIRST];
    const out = await run();
    expect(calls).toHaveLength(1);
    expect(judgeCalls).toBe(1);
    expect(out.body).toContain('ran out of money');
  });

  it('a flagged cause triggers exactly one redraft naming the sentence, and the redraft ships', async () => {
    bodies = [FIRST, GOOD];
    verdict = { unsupported: [FIRST_FLAG], stance_ok: true };
    const out = await run();
    expect(calls).toHaveLength(2);
    expect(judgeCalls).toBe(1);
    expect(calls[1].system).toContain('The county is cutting the program because it ran out of money.');
    expect(calls[1].system).toMatch(/without that claim/);
    expect(out.body).not.toContain('ran out of money');
    expect(out.body).toContain('found him in February');
  });

  it('a flag naming text that is not in the letter is ignored', async () => {
    bodies = [FIRST];
    verdict = { unsupported: [{ sentence: 'Something the letter never said at all.', part: 'x' }], stance_ok: true };
    await run();
    expect(calls).toHaveLength(1);
  });

  it('a redraft that drops the person\'s facts loses to the first draft', async () => {
    bodies = [FIRST, LOSSY];
    verdict = { unsupported: [FIRST_FLAG], stance_ok: true };
    const out = await run();
    expect(calls).toHaveLength(2);
    expect(out.body).toContain('found him in February');
    expect(out.body).toContain('ran out of money');
  });

  it('a judge failure ships the first draft', async () => {
    bodies = [FIRST];
    judgeThrows = true;
    const out = await run();
    expect(calls).toHaveLength(1);
    expect(out.body).toContain('ran out of money');
  });

  it('a muddled stance sentence triggers the redraft', async () => {
    bodies = [FIRST.replace('I support Measure 5', 'I support voting no on Measure 5').replace(' The county is cutting the program because it ran out of money.', ''), GOOD];
    verdict = { unsupported: [], stance_ok: false };
    const out = await run();
    expect(calls).toHaveLength(2);
    expect(calls[1].system).toMatch(/muddled/);
    expect(calls[1].system).toMatch(/supports Measure 5/);
    expect(out.body).toMatch(/^I support Measure 5/);
  });

  it('is folded into a retry the draft needed anyway: still two drafts in total', async () => {
    const DASHED = FIRST.replace('Last winter he fell, and the meal driver found him in February.', 'Last winter he fell, and the meal driver found him — in February.');
    bodies = [DASHED, GOOD];
    verdict = { unsupported: [FIRST_FLAG], stance_ok: true };
    const out = await run();
    expect(calls).toHaveLength(2);
    expect(calls[1].system).toMatch(/USED A DASH/);
    expect(calls[1].system).toContain('ran out of money');
    expect(out.body).not.toContain('ran out of money');
  });
});
