/**
 * A dash in the model's body is asked away once, with the whole text and nothing else changed. Only a draft that still has one
 * after that is repaired in code, and the repair makes a new sentence where two full statements were joined.
 * Also: the prompt carries the round-five lines (conditional answers, the worked objection example).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

let bodies: string[] = [];
let calls: { system: string; feature?: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') return '{"unsupported":[],"stance_ok":true}';
      calls.push({ system, feature: opts.feature });
      const body = bodies[Math.min(calls.length - 1, bodies.length - 1)];
      return JSON.stringify({ body, subject: '', opening: 'I am writing as your constituent about meals.', ask: 'Please support the county meal program.', jurisdiction: { federal: 0, state: 0, local: 2 }, jurisdiction_reason: 'The county funds it.', federal_chamber: 'both' });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';

const campaign = { headline: 'Keep senior meals', description: 'Keep meals five days a week.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: null, bill_title: null, stage_goal: null, bill_level: null, target_level: 'local' };
const said = ['My dad is 88 and gets these meals.', 'Last winter he fell and the meal driver found him, I think it was February or March.'];
const DASHED = 'I want the county to keep home-delivered meals at five days a week. My dad is 88 and receives these meals. Last winter he fell, and the meal driver was the one who found him — it was February or March. Many homebound seniors in the county rely on that delivery.';
const CLEAN = DASHED.replace(' — it was', '. It was');

async function run() {
  const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said.join(' '), interview } as never, campaign as never);
  return (await res.json()) as { body: string };
}

describe('dash retry', () => {
  beforeEach(() => { bodies = []; calls = []; });
  it('asks once for the same text without a dash and uses the clean one', async () => {
    bodies = [DASHED, CLEAN];
    const out = await run();
    expect(calls).toHaveLength(2);
    expect(calls[1].system).toMatch(/USED A DASH/);
    expect(calls[1].system).toMatch(/each statement its own sentence/);
    expect(out.body).toContain('found him. It was February or March.');
    expect(out.body).not.toMatch(/[—–]/);
  });
  it('a second dashed draft is repaired as a new sentence, not a comma splice, and is not retried again', async () => {
    bodies = [DASHED, DASHED];
    const out = await run();
    expect(calls).toHaveLength(2);
    expect(out.body).toContain('found him. It was February or March.');
    expect(out.body).not.toContain('found him, it was');
  });
  it('a draft with no dash costs no extra call', async () => {
    bodies = [CLEAN];
    await run();
    expect(calls).toHaveLength(1);
  });
});

describe('the draft prompt', () => {
  it('keeps what they said would happen conditional, and shows the objection form', async () => {
    bodies = [CLEAN]; calls = [];
    await run();
    const sys = calls[0].system;
    expect(sys).toMatch(/WHAT THEY SAID WOULD OR COULD HAPPEN STAYS THAT WAY/);
    expect(sys).toMatch(/I could keep my dental plan/);
    expect(sys).toMatch(/state a trade-off or a loss they did not state/);
    expect(sys).toMatch(/Worked example/);
    expect(sys).toMatch(/Opponents say the change would cost too much/);
  });
});
