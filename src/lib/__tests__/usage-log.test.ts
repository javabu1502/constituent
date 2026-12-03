import { describe, it, expect, vi, afterEach } from 'vitest';
import { estimateCostUsd, logUsage, mergeStreamUsage, normalizeUsage, usageRecord } from '../usage-log';

afterEach(() => vi.restoreAllMocks());

describe('usage logging', () => {
  it('treats missing cache fields as zero', () => {
    expect(normalizeUsage({ input_tokens: 10, output_tokens: 5 })).toEqual({
      input_tokens: 10,
      output_tokens: 5,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    });
    expect(normalizeUsage(undefined).input_tokens).toBe(0);
    expect(normalizeUsage({ input_tokens: null, cache_read_input_tokens: undefined }).cache_read_input_tokens).toBe(0);
  });

  it('prices cache writes at 1.25x and reads at the model multiple', () => {
    // Sonnet 4.6: $3 in, $15 out per MTok, reads 0.1x.
    const usd = estimateCostUsd('claude-sonnet-4-6', {
      input_tokens: 1_000_000,
      output_tokens: 1_000_000,
      cache_creation_input_tokens: 1_000_000,
      cache_read_input_tokens: 1_000_000,
    });
    expect(usd).toBeCloseTo(3 + 15 + 3.75 + 0.3, 6);
    // Sonnet 5.5 reads at 0.05x.
    expect(
      estimateCostUsd('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 1_000_000 }),
    ).toBeCloseTo(0.1, 6);
  });

  it('leaves cost null for a model it has no price for', () => {
    expect(estimateCostUsd('claude-mystery-9', normalizeUsage({ input_tokens: 100 }))).toBeNull();
  });

  it('emits one JSON line with no prompt text', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    logUsage({ feature: 'story-interview', model: 'claude-haiku-4-5-20251001', usage: { input_tokens: 7, output_tokens: 3 }, durationMs: 412.6 });
    expect(spy).toHaveBeenCalledTimes(1);
    const rec = JSON.parse(spy.mock.calls[0][0] as string);
    expect(rec).toMatchObject({
      evt: 'claude_usage',
      feature: 'story-interview',
      model: 'claude-haiku-4-5-20251001',
      input_tokens: 7,
      output_tokens: 3,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      duration_ms: 413,
    });
    expect(typeof rec.est_cost_usd).toBe('number');
    expect(Object.keys(rec).sort()).toEqual(
      ['cache_creation_input_tokens', 'cache_read_input_tokens', 'duration_ms', 'est_cost_usd', 'evt', 'feature', 'input_tokens', 'model', 'output_tokens'].sort(),
    );
  });

  it('never throws', () => {
    vi.spyOn(console, 'log').mockImplementation(() => { throw new Error('boom'); });
    expect(() => logUsage({ feature: 'x', model: 'm', usage: null, durationMs: 1 })).not.toThrow();
    expect(usageRecord({ feature: 'x', model: 'm', usage: null, durationMs: 1 }).est_cost_usd).toBeNull();
  });

  it('merges stream usage: start has input and cache, delta has cumulative output', () => {
    let u = mergeStreamUsage({}, { type: 'message_start', message: { usage: { input_tokens: 25, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 1 } } });
    u = mergeStreamUsage(u, { type: 'content_block_delta' });
    u = mergeStreamUsage(u, { type: 'message_delta', usage: { output_tokens: 15 } });
    expect(u).toEqual({ input_tokens: 25, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 15 });
  });
});
