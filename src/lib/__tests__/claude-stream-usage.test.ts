import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../env', () => ({ env: () => ({ ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: undefined }) }));

import { callClaudeStreamFast, readWhole } from '../claude-stream';

const sse = (events: unknown[]) =>
  new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });

afterEach(() => vi.restoreAllMocks());

describe('streaming usage log and system blocks', () => {
  it('logs usage read from the stream and sends cache_control only where the prefix is long enough', async () => {
    let sent: { system: unknown } | null = null;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { body: string }) => {
      sent = JSON.parse(init.body);
      return sse([
        { type: 'message_start', message: { usage: { input_tokens: 40, cache_creation_input_tokens: 5000, cache_read_input_tokens: 0, output_tokens: 1 } } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } },
        { type: 'message_delta', usage: { output_tokens: 9 } },
        { type: 'message_stop' },
      ]);
    }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const long = 'x'.repeat(4 * 4300);
    const text = await readWhole(
      callClaudeStreamFast([{ text: long, cache: true }, { text: 'turn directive' }], [{ role: 'user', content: 'hello' }], 100, undefined, 'unit-test'),
    );
    expect(text).toBe('Hi');
    const system = (sent as unknown as { system: Array<{ cache_control?: unknown; text: string }> }).system;
    expect(system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(system[1].cache_control).toBeUndefined();

    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('claude_usage'))!;
    const rec = JSON.parse(line);
    expect(rec).toMatchObject({ feature: 'unit-test', input_tokens: 40, output_tokens: 9, cache_creation_input_tokens: 5000, cache_read_input_tokens: 0 });
  });

  it('sends a plain string system when no breakpoint can take effect, and logs zero cache fields', async () => {
    let sent: { system: unknown } | null = null;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { body: string }) => {
      sent = JSON.parse(init.body);
      return sse([
        { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 1 } } },
        { type: 'message_delta', usage: { output_tokens: 4 } },
      ]);
    }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await readWhole(callClaudeStreamFast([{ text: 'short', cache: true }, { text: 'turn' }], [{ role: 'user', content: 'hi' }], 50, undefined, 'unit-test'));
    expect(typeof (sent as unknown as { system: unknown }).system).toBe('string');
    const rec = JSON.parse(log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('claude_usage'))!);
    expect(rec).toMatchObject({ cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 12, output_tokens: 4 });
  });
});
