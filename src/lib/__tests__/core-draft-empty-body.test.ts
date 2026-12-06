import { describe, it, expect, vi } from 'vitest';

let coreCalls = 0;
let shape: 'empty' | 'same' = 'empty';
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') return JSON.stringify({ unsupported: [], stance_ok: true });
      if (opts.feature === 'core-message') {
        coreCalls++;
        return JSON.stringify({ body: shape === 'same' ? 'I support the ban on fireworks sales in Washoe County.' : '', subject: '', opening: 'I support the ban on fireworks sales in Washoe County.', ask: 'Please pass the ban on fireworks sales in Washoe County.' });
      }
      return '{}';
    }),
  };
});

import { draftCoreMessage } from '../core-draft';

const interview = [
  { role: 'assistant' as const, content: 'Hi.' },
  { role: 'user' as const, content: 'I support the ban on fireworks sales in Washoe County. I want the county commission to pass it. That is just my position.' },
];
const input = { issue: 'the fireworks sales ban', ask: 'pass the ban on fireworks sales in Washoe County', personalWhy: '', interview } as never;

describe('position-only freeform draft with the position in the opening and an empty body', () => {
  it('is accepted: the opening moves into the body, the ask stays, one model call', async () => {
    const interview = [
      { role: 'assistant' as const, content: 'Hi.' },
      { role: 'user' as const, content: 'I support the ban on fireworks sales in Washoe County. I want the county commission to pass it. That is just my position.' },
    ];
    const res = await draftCoreMessage({ issue: 'the fireworks sales ban', ask: 'pass the ban on fireworks sales in Washoe County', personalWhy: '', interview } as never, null);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { body: string; ask: string | null; opening: string | null };
    expect(out.body).toBe('I support the ban on fireworks sales in Washoe County.');
    expect(out.ask).toContain('Please pass the ban on fireworks sales');
    expect(out.opening).toBeNull();
    expect(coreCalls).toBe(1);
  });

  it('an opening equal to the body is fixed in code with no redraft: one call, opening null, body once, ask present', async () => {
    shape = 'same'; coreCalls = 0;
    const res = await draftCoreMessage(input, null);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { body: string; ask: string | null; opening: string | null };
    expect(coreCalls).toBe(1);
    expect(out.opening).toBeNull();
    expect(out.body).toBe('I support the ban on fireworks sales in Washoe County.');
    expect(out.ask).toContain('Please pass the ban');
    shape = 'empty';
  });
});
