import { describe, it, expect } from 'vitest';
import { appendToSystem, estimateTokens, minCacheableTokens, systemText, toApiSystem } from '../system-blocks';
import { orgAssistantModel } from '../org-assistant/model';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i % 50}`).join(' ');

describe('minCacheableTokens (docs table, 2026-12-03)', () => {
  it('matches the documented minimums', () => {
    expect(minCacheableTokens('claude-haiku-4-5-20251001')).toBe(4096);
    expect(minCacheableTokens('claude-sonnet-4-6')).toBe(1024);
    expect(minCacheableTokens('claude-sonnet-5')).toBe(1024);
    expect(minCacheableTokens('claude-sonnet-5-5')).toBe(512);
    expect(minCacheableTokens('claude-haiku-5-5')).toBe(512);
    expect(minCacheableTokens('claude-opus-5')).toBe(512);
    expect(minCacheableTokens('claude-opus-4-7')).toBe(2048);
    expect(minCacheableTokens('claude-opus-4-6')).toBe(4096);
    expect(minCacheableTokens('some-future-model')).toBe(4096);
  });
});

describe('toApiSystem', () => {
  const rules = words(3000); // ~ several thousand tokens
  const campaign = 'The campaign is about school breakfast. '.repeat(40);
  const blocks = [
    { text: rules, cache: true },
    { text: campaign, cache: true },
    { text: '## THIS REPLY\nAsk one question.' },
  ];

  it('leaves a plain string alone', () => {
    expect(toApiSystem('hello', 'claude-haiku-4-5-20251001')).toBe('hello');
  });

  it('puts breakpoints after (a) and (b) and never on the per-turn block, when both prefixes clear the minimum', () => {
    const out = toApiSystem(blocks, 'claude-sonnet-4-6');
    expect(Array.isArray(out)).toBe(true);
    const arr = out as Array<{ text: string; cache_control?: unknown }>;
    expect(arr.map((b) => Boolean(b.cache_control))).toEqual([true, true, false]);
    expect(arr[2].text).toContain('## THIS REPLY');
  });

  it('sends the same text the string form reads', () => {
    const arr = toApiSystem(blocks, 'claude-sonnet-4-6') as Array<{ text: string }>;
    expect(arr.map((b) => b.text).join('')).toBe(systemText(blocks));
  });

  it('adds no breakpoint where the prefix is below the model minimum, and falls back to a string', () => {
    const small = [
      { text: 'short rules', cache: true },
      { text: 'short campaign', cache: true },
      { text: 'turn' },
    ];
    expect(toApiSystem(small, 'claude-haiku-4-5-20251001')).toBe(systemText(small));
  });

  it('keeps (a) uncached but caches (b) when only the combined prefix clears the minimum', () => {
    const a = { text: words(600), cache: true }; // ~ 900 tokens
    const b = { text: words(600), cache: true };
    const arr = toApiSystem([a, b, { text: 'turn' }], 'claude-sonnet-4-6') as Array<{ cache_control?: unknown }>;
    expect(arr.map((x) => Boolean(x.cache_control))).toEqual([false, true, false]);
  });

  it('does not cache a 4096-minimum model until the prefix reaches it', () => {
    const prefix = [{ text: 'x'.repeat(4 * 3000), cache: true }, { text: 'turn' }];
    expect(typeof toApiSystem(prefix, 'claude-haiku-4-5-20251001')).toBe('string');
    const bigger = [{ text: 'x'.repeat(4 * 4200), cache: true }, { text: 'turn' }];
    expect(Array.isArray(toApiSystem(bigger, 'claude-haiku-4-5-20251001'))).toBe(true);
  });

  it('appendToSystem lands on the per-turn block only', () => {
    const out = appendToSystem(blocks, '\n\n## CORRECTION\nfix it');
    expect(Array.isArray(out) && out[0]).toEqual(blocks[0]);
    expect(Array.isArray(out) && out[2].text.endsWith('fix it')).toBe(true);
    expect(appendToSystem('abc', 'd')).toBe('abcd');
  });

  it('estimates tokens as chars / 4', () => {
    expect(estimateTokens('abcdefgh')).toBe(2);
  });
});

describe('org assistant model', () => {
  it('defaults to the app generation model, not the top model', () => {
    expect(orgAssistantModel({})).toBe('claude-sonnet-4-6');
    expect(orgAssistantModel({ CLAUDE_MODEL: 'claude-sonnet-5-5' })).toBe('claude-sonnet-5-5');
  });
  it('keeps the ORG_ASSISTANT_MODEL override', () => {
    expect(orgAssistantModel({ ORG_ASSISTANT_MODEL: 'claude-opus-5', CLAUDE_MODEL: 'claude-sonnet-4-6' })).toBe('claude-opus-5');
  });
});
