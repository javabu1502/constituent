import { describe, it, expect, vi } from 'vitest';

let reply = '';
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return { ...actual, callClaude: vi.fn(async () => reply) };
});

import { judgeClaims, CLAIM_JUDGE_SYSTEM } from '../claim-judge';

const POINT = 'One in five veterans in Nevada waits more than a month for care.';
const base = { personTurns: ['I support the bill.'], position: 'the campaign supports AB 1', letter: `I support the bill. ${POINT} Please vote yes.` };

describe('claim judge and campaign material', () => {
  it('the prompt scopes the argument rule to a letter with no talking points and treats campaign material as support', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('THE CAMPAIGN MATERIAL in the input is support. A campaign talking point, or a sentence that restates one, is never listed.');
    expect(CLAIM_JUDGE_SYSTEM).toContain('applies ONLY when the input says NO CAMPAIGN TALKING POINTS WERE GIVEN');
  });
  it('drops a flagged sentence that is a campaign talking point', async () => {
    reply = JSON.stringify({ unsupported: [{ sentence: POINT, part: 'the statistic about veterans' }], stance_ok: true });
    const v = await judgeClaims({ ...base, material: `TALKING POINTS:\n${POINT}\nVeterans deserve timely care.` });
    expect(v?.flagged).toEqual([]);
  });
  it('still keeps a flagged sentence that is not in the points block', async () => {
    reply = JSON.stringify({ unsupported: [{ sentence: POINT, part: 'invented' }], stance_ok: true });
    const v = await judgeClaims({ ...base, material: 'TALKING POINTS:\nVeterans deserve timely care.' });
    expect(v?.flagged.length).toBe(1);
  });
  it('with no points block, nothing is dropped by the backstop', async () => {
    reply = JSON.stringify({ unsupported: [{ sentence: POINT, part: 'invented' }], stance_ok: true });
    const v = await judgeClaims({ ...base, material: '' });
    expect(v?.flagged.length).toBe(1);
  });
});
