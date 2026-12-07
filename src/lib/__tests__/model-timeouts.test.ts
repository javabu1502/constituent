import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../env', () => ({ env: () => ({ ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: undefined }) }));

import { callClaude, defaultCallTimeoutMs } from '../claude';
import { callClaudeStreamFast, readWhole, STREAM_FIRST_BYTE_TIMEOUT_MS, STREAM_TOTAL_TIMEOUT_MS } from '../claude-stream';
import { campaignGuideTurn } from '../campaign-guide-turn';
import { crisisIsDanger } from '../crisis-check';
import { contactGuideTurn } from '../contact-guide-turn';
import { missingPoints } from '../talking-points';
import { readDraftReply } from '../draft-response';
import { INTERVIEW_GREETING } from '../interview-system-prompt';

/** A fetch that never answers until its signal aborts, then rejects the way fetch does. */
function hangingFetch() {
  return vi.fn((_u: string, init: { signal?: AbortSignal }) => new Promise((_res, rej) => {
    init.signal?.addEventListener('abort', () => rej(init.signal?.reason ?? new Error('aborted')));
  }));
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('callClaude default timeout', () => {
  it('a hung call rejects when the default timeout fires, and the default is 25 s for a short reply', async () => {
    // AbortSignal.timeout runs on an internal timer that fake timers do not move, so it is stood in for.
    const ms: number[] = [];
    const ctl = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((n: number) => { ms.push(n); return ctl.signal; });
    vi.stubGlobal('fetch', hangingFetch());
    const p = callClaude('sys', 'hi', 400, { feature: 't' }).then(() => 'resolved', (e) => (e as Error).name);
    expect(ms).toEqual([25_000]);
    ctl.abort(new DOMException('timed out', 'TimeoutError'));
    expect(await p).toBe('TimeoutError');
  });

  it('scales the default with the reply size, within 25 s to 90 s', () => {
    expect(defaultCallTimeoutMs(5)).toBe(25_000);
    expect(defaultCallTimeoutMs(1400)).toBe(31_800);
    expect(defaultCallTimeoutMs(100_000)).toBe(90_000);
  });

  it('leaves an explicit signal untouched and honors timeoutMs', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { signal?: AbortSignal }) => {
      seen.push(init.signal);
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: {} }), { status: 200 });
    }));
    const mine = new AbortController();
    await callClaude('s', 'u', 100, { signal: mine.signal, timeoutMs: 1 });
    expect(seen[0]).toBe(mine.signal);
    const ms: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((n: number) => { ms.push(n); return new AbortController().signal; });
    await callClaude('s', 'u', 100, { timeoutMs: 500 });
    expect(ms).toEqual([500]);
  });
});

describe('stream timeouts', () => {
  it('errors the stream when no text arrives in time', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());
    const p = readWhole(callClaudeStreamFast('sys', [{ role: 'user', content: 'hi' }], 100)).then(() => 'resolved', (e) => (e as Error).message);
    await vi.advanceTimersByTimeAsync(STREAM_FIRST_BYTE_TIMEOUT_MS + 100);
    expect(await p).toMatch(/first byte/);
  });

  it('cuts a reply that starts and then stalls at the overall cap', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { signal?: AbortSignal }) => {
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } })}\n\n`));
          init.signal?.addEventListener('abort', () => c.error(init.signal?.reason));
        },
      });
      return new Response(body, { status: 200 });
    }));
    const p = readWhole(callClaudeStreamFast('sys', [{ role: 'user', content: 'hi' }], 100)).then(() => 'resolved', (e) => (e as Error).message);
    await vi.advanceTimersByTimeAsync(STREAM_FIRST_BYTE_TIMEOUT_MS + 100);
    // text arrived, so the first-byte limit no longer applies
    await vi.advanceTimersByTimeAsync(STREAM_TOTAL_TIMEOUT_MS);
    expect(await p).toBe('Claude stream timed out');
  });
});

describe('existing fallbacks fire on a timed-out call', () => {
  const timedOut = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));

  it('crisis check counts a failed call as danger', async () => {
    expect(await crisisIsDanger([{ role: 'user', content: 'I want to die' }], timedOut)).toBe(true);
  });

  it('the point judge counts a failed call as missing', async () => {
    const out = await missingPoints('A letter about nothing here.', ['Fund the quantum widget program'], timedOut);
    expect(out).toEqual(['Fund the quantum widget program']);
  });

  it('a campaign turn whose judge timed out still returns a turn', async () => {
    const t = await campaignGuideTurn({
      campaign: { title: 'T', description: 'd', is_official: false } as never,
      stance: null,
      messages: [{ role: 'assistant', content: 'What brings you here?' }, { role: 'user', content: 'My rent went up forty percent and I cannot cover it.' }],
      judge: timedOut,
      complete: async () => 'What has that cost you so far?',
    } as never);
    expect(t.judgeNote).toBeTruthy();
    expect(t.reply).toBeTruthy();
  });
});

describe('parallel checks keep the same calls', () => {
  const G = { role: 'assistant' as const, content: INTERVIEW_GREETING };
  const needsJson = JSON.stringify({ issue: true, ask: false, personal: false, specific: false, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' } });

  async function run(text: string) {
    const calls = { needs: 0, crisis: 0, order: [] as string[] };
    await contactGuideTurn([G, { role: 'user', content: text }], {
      complete: async () => 'What do you want your officials to do about this?',
      needsCall: async () => { calls.needs++; calls.order.push('needs'); await Promise.resolve(); return needsJson; },
      crisisCall: async () => { calls.crisis++; calls.order.push('crisis'); return '{"danger": false}'; },
      answeredCall: async () => JSON.stringify({ already_answered: false }),
    });
    return calls;
  }

  it('contact turn: needs and crisis are both called once and start together when a crisis word is present', async () => {
    const c = await run('My landlord is evicting us and I want to kill myself over the stress of it all');
    expect(c.needs).toBe(1);
    expect(c.crisis).toBe(1);
    // Both start before either is awaited; which starts first does not matter.
    expect([...c.order].sort()).toEqual(['crisis', 'needs']);
  });

  it('contact turn: an ordinary message still gets one needs call and one crisis check (the judge reads every message)', async () => {
    const c = await run('The city has had my sign permit since June and I have called eleven times.');
    expect(c.needs).toBe(1);
    expect(c.crisis).toBe(1);
  });

  it('point judges: one call per unconfirmed point, same inputs, result order kept', async () => {
    const seen: string[] = [];
    const points = ['alpha zebra quartz', 'bravo walrus nectar', 'charlie ostrich lemon'];
    const out = await missingPoints('Nothing relevant.', points, async (p, letter) => {
      seen.push(`${p}|${letter}`);
      await new Promise((r) => setTimeout(r, p.startsWith('alpha') ? 10 : 0));
      return p.startsWith('bravo');
    });
    expect(seen.sort()).toEqual(points.map((p) => `${p}|Nothing relevant.`).sort());
    expect(out).toEqual(['alpha zebra quartz', 'charlie ostrich lemon']);
  });
});

describe('client reading of a drafting reply', () => {
  it('a 504 with an HTML body is a failed draft, not a parse error', async () => {
    const res = new Response('<html><body>An error occurred</body></html>', { status: 504 });
    const r = await readDraftReply(res);
    expect(r.ok).toBe(false);
    expect(r.error).toBeNull();
  });
  it('a 200 that is not JSON is a failed draft too', async () => {
    expect((await readDraftReply(new Response('oops', { status: 200 }))).ok).toBe(false);
  });
  it('carries the server error text and a good body through', async () => {
    const bad = await readDraftReply(new Response(JSON.stringify({ error: 'Daily limit' }), { status: 429 }));
    expect(bad).toMatchObject({ ok: false, error: 'Daily limit' });
    const good = await readDraftReply(new Response(JSON.stringify({ body: 'Dear', subject: 's' }), { status: 200 }));
    expect(good.ok).toBe(true);
    expect(good.data.subject).toBe('s');
  });
});
