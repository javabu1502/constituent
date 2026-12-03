/**
 * System prompts as ordered blocks, so the stable part of a prompt can be
 * cached by Anthropic's prompt caching.
 *
 * Docs (read 2026-12-03): https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 *  - `cache_control: {type: 'ephemeral'}` on a block caches the whole prefix up
 *    to and including that block. Render order is tools, then system, then
 *    messages, and any change in the prefix invalidates everything after it.
 *  - Default TTL is 5 minutes, refreshed on every hit; `ttl: '1h'` costs more
 *    to write. We use the default.
 *  - A prefix shorter than the model's minimum is silently not cached (no
 *    error, no write premium): 512 tokens for the Fable/Mythos/Opus 5.x,
 *    Sonnet 5.5 and Haiku 5.5 models, 1,024 for Sonnet 5, Sonnet 4.6 and Opus
 *    4.8, 2,048 for Opus 4.7, 4,096 for Opus 4.6, Opus 4.5 and Haiku 4.5.
 *  - Usage fields: `cache_creation_input_tokens` (written), `cache_read_input_tokens`
 *    (read), `input_tokens` (the uncached remainder after the last breakpoint).
 *  - Pricing: 5-minute writes 1.25x base input, reads 0.1x (0.05x on Opus 5.5
 *    and Sonnet 5.5, 0.025x on Fable 5.1/5.2).
 *
 * Consequence for the chat guides: the per-turn directive sits LAST in the
 * system prompt and changes every turn, and system renders before messages,
 * so the conversation messages can never be a cache hit while the directive
 * lives in `system`. Only the blocks before the directive are cacheable.
 */

export interface SystemBlock {
  text: string;
  /** Put a cache breakpoint after this block (honoured only when the prefix is long enough). */
  cache?: boolean;
}

export type SystemPrompt = string | SystemBlock[];

export interface ApiSystemBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral' };
}

/** Minimum cacheable prefix in tokens, from the docs table above. Unknown models get the strictest value. */
export function minCacheableTokens(model: string): number {
  const m = model.toLowerCase();
  if (/^claude-(fable|mythos)-5/.test(m)) return 512;
  if (/^claude-opus-5/.test(m)) return 512;
  if (/^claude-sonnet-5-5/.test(m)) return 512;
  if (/^claude-haiku-5-5/.test(m)) return 512;
  if (/^claude-sonnet-5(?!-5)/.test(m)) return 1024;
  if (/^claude-sonnet-4-6/.test(m)) return 1024;
  if (/^claude-opus-4-8/.test(m)) return 1024;
  if (/^claude-opus-4-7/.test(m)) return 2048;
  return 4096; // Opus 4.6, Opus 4.5, Haiku 4.5, and anything unrecognised
}

/** Rough token count: characters / 4. Used only to decide whether a breakpoint can possibly take effect. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** The full text of a system prompt, blocks joined the way a single string would read. */
export function systemText(system: SystemPrompt): string {
  return typeof system === 'string' ? system : system.map((b) => b.text).join('\n\n');
}

/** Append text (a correction directive) to the end of a system prompt, i.e. to the per-turn block. */
export function appendToSystem(system: SystemPrompt, extra: string): SystemPrompt {
  if (typeof system === 'string') return system + extra;
  if (system.length === 0) return extra;
  const last = system[system.length - 1];
  return [...system.slice(0, -1), { ...last, text: last.text + extra }];
}

/**
 * The `system` field to send. A plain string stays a string. Blocks become an
 * array of text blocks, with `cache_control` on a block only if it asked for
 * one AND the prefix up to it is estimated to reach the model's minimum, so a
 * breakpoint is never placed where the docs say it cannot work.
 */
export function toApiSystem(system: SystemPrompt, model: string): string | ApiSystemBlock[] {
  if (typeof system === 'string') return system;
  const min = minCacheableTokens(model);
  let prefix = 0;
  let any = false;
  const out: ApiSystemBlock[] = system.map((b, i) => {
    // The separator travels inside the text so the model reads the same
    // string whether or not the API adds its own joiner between blocks.
    const text = i > 0 ? `\n\n${b.text}` : b.text;
    prefix += estimateTokens(text);
    const block: ApiSystemBlock = { type: 'text', text };
    if (b.cache && prefix >= min) {
      block.cache_control = { type: 'ephemeral' };
      any = true;
    }
    return block;
  });
  // No breakpoint took effect: send the plain string, exactly as before.
  return any ? out : systemText(system);
}
