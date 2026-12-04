/**
 * One structured log line per model call, so Vercel logs answer "where is the
 * Claude money going". No prompt text, no user data: feature name, model,
 * token counts, duration and an estimated cost.
 *
 * Usage fields: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 * (input_tokens, cache_creation_input_tokens, cache_read_input_tokens,
 * output_tokens). For streams the counts arrive in `message_start` (input and
 * cache fields) and `message_delta` (cumulative output_tokens):
 * https://platform.claude.com/docs/en/build-with-claude/streaming
 *
 * Grep Vercel logs for `"evt":"claude_usage"`.
 */

export interface RawUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export interface NormalizedUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Missing fields (models and paths that report no cache numbers) count as 0. */
export function normalizeUsage(raw: RawUsage | null | undefined): NormalizedUsage {
  return {
    input_tokens: num(raw?.input_tokens),
    output_tokens: num(raw?.output_tokens),
    cache_creation_input_tokens: num(raw?.cache_creation_input_tokens),
    cache_read_input_tokens: num(raw?.cache_read_input_tokens),
  };
}

interface Price {
  /** USD per million input tokens. */
  input: number;
  /** USD per million output tokens. */
  output: number;
  /** Cache reads as a multiple of the input price. */
  readMultiple: number;
}

/**
 * USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
 * as shown on the prompt-caching page on 2026-12-03. Cache writes are priced as
 * 5-minute writes (1.25x input), the only TTL this app uses. A model that is
 * not listed gets a null cost rather than a guess. Matched by id prefix, most
 * specific first. Haiku 5.5 is the up-to-100K-prompt rate.
 */
const PRICES: Array<[prefix: string, price: Price]> = [
  ['claude-fable-5-2', { input: 8, output: 40, readMultiple: 0.025 }],
  ['claude-opus-5-5', { input: 4, output: 20, readMultiple: 0.05 }],
  ['claude-opus-5', { input: 5, output: 25, readMultiple: 0.1 }],
  ['claude-opus-4-8', { input: 5, output: 25, readMultiple: 0.1 }],
  ['claude-opus-4-7', { input: 5, output: 25, readMultiple: 0.1 }],
  ['claude-opus-4-6', { input: 5, output: 25, readMultiple: 0.1 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, readMultiple: 0.05 }],
  ['claude-sonnet-5', { input: 2, output: 10, readMultiple: 0.1 }],
  ['claude-sonnet-4-6', { input: 3, output: 15, readMultiple: 0.1 }],
  ['claude-haiku-5-5', { input: 0.1, output: 0.5, readMultiple: 0.1 }],
  ['claude-haiku-4-5', { input: 1, output: 5, readMultiple: 0.1 }],
];

export const CACHE_WRITE_MULTIPLE = 1.25;

export function priceFor(model: string): Price | null {
  const m = model.toLowerCase();
  return PRICES.find(([p]) => m.startsWith(p))?.[1] ?? null;
}

/** Estimated USD for one call, or null when the model's price is not in the table. */
export function estimateCostUsd(model: string, usage: NormalizedUsage): number | null {
  const p = priceFor(model);
  if (!p) return null;
  const usd =
    (usage.input_tokens * p.input +
      usage.cache_creation_input_tokens * p.input * CACHE_WRITE_MULTIPLE +
      usage.cache_read_input_tokens * p.input * p.readMultiple +
      usage.output_tokens * p.output) /
    1_000_000;
  return Math.round(usd * 1e8) / 1e8;
}

export interface UsageLogInput {
  feature: string;
  model: string;
  usage: RawUsage | null | undefined;
  durationMs: number;
}

/** The record that gets logged. Pure, so it can be tested. */
export function usageRecord({ feature, model, usage, durationMs }: UsageLogInput) {
  const u = normalizeUsage(usage);
  return {
    evt: 'claude_usage',
    feature,
    model,
    ...u,
    duration_ms: Math.max(0, Math.round(durationMs)),
    est_cost_usd: estimateCostUsd(model, u),
  };
}

/** One JSON line. Never throws: logging must not break a model call. */
export function logUsage(input: UsageLogInput): void {
  try {
    console.log(JSON.stringify(usageRecord(input)));
  } catch {
    // ignore
  }
}

export interface RoutingLogInput {
  /** 'rule:<name>' | 'model' | 'failed' */
  source: string;
  level: string | null;
  body: string;
  confidence: string;
  status: string;
  needsConfirmation: boolean;
  checkRan: boolean;
  checkAgreed: boolean | null;
  checkChanged: boolean;
}

/**
 * One line per routing decision (feature "routing"). No words from the person
 * and no letter text: only which rule or model decided, and what it decided.
 */
export function routingRecord(i: RoutingLogInput) {
  return {
    evt: 'routing_decision',
    feature: 'routing',
    source: i.source,
    level: i.level,
    body: i.body,
    confidence: i.confidence,
    status: i.status,
    needs_confirmation: i.needsConfirmation,
    check_ran: i.checkRan,
    check_agreed: i.checkAgreed,
    check_changed: i.checkChanged,
  };
}

export function logRoutingDecision(input: RoutingLogInput): void {
  try {
    console.log(JSON.stringify(routingRecord(input)));
  } catch {
    // ignore
  }
}

/**
 * Merge streamed usage events into one usage object. `message_start` carries
 * the input and cache counts, `message_delta` carries cumulative output_tokens
 * (and, on some responses, the input fields again); later values win.
 */
export function mergeStreamUsage(into: RawUsage, event: unknown): RawUsage {
  const e = event as {
    type?: string;
    message?: { usage?: RawUsage };
    usage?: RawUsage;
  } | null;
  const u = e?.type === 'message_start' ? e.message?.usage : e?.type === 'message_delta' ? e.usage : undefined;
  if (!u) return into;
  const out: RawUsage = { ...into };
  for (const k of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const) {
    if (typeof u[k] === 'number') out[k] = u[k];
  }
  return out;
}
