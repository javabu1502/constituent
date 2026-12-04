import { describe, expect, it } from 'vitest';
import { requestRouting } from '@/lib/routing/client';

const down = (async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

describe('requestRouting when the server cannot be reached', () => {
  it('still uses a deterministic rule', async () => {
    const d = await requestRouting({ issue: 'x', ask: 'vote yes on AB 88' }, down);
    expect(d).toMatchObject({ status: 'routed', targets: { levels: ['state'] } });
  });
  it('with no rule it is unclear and narrow, never everyone', async () => {
    const d = await requestRouting({ issue: 'the economy is bad' }, down);
    expect(d).toMatchObject({ status: 'unclear', needsConfirmation: true, targets: { levels: ['federal'], chamber: 'house' } });
  });
  it('uses the server decision when it answers', async () => {
    const decision = { status: 'routed', needsConfirmation: false, bodies: ['city_council'], targets: { levels: ['local'], localBodies: ['city'], chamber: null }, confidence: 'high', source: 'model', reason: 'r', check: { ran: true, agreed: true, changed: false } };
    const ok = (async () => new Response(JSON.stringify({ decision }), { status: 200 })) as unknown as typeof fetch;
    expect((await requestRouting({ issue: 'x' }, ok)).bodies).toEqual(['city_council']);
  });
  it('ignores a malformed server answer', async () => {
    const bad = (async () => new Response(JSON.stringify({ decision: { status: 1 } }), { status: 200 })) as unknown as typeof fetch;
    expect((await requestRouting({ issue: 'the economy is bad' }, bad)).status).toBe('unclear');
  });
});
