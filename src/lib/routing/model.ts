/**
 * The routing model call: the cheapest model the product uses, temperature 0,
 * and the stop reason returned so a truncated answer is caught. Server only.
 */
import { env } from '@/lib/env';
import { logUsage } from '@/lib/usage-log';
import type { ModelFn } from './types';

export const ROUTING_MODEL = 'claude-haiku-4-5-20251001';

export const anthropicRoutingModel: ModelFn = async ({ system, user, maxTokens, feature }) => {
  const { ANTHROPIC_API_KEY } = env();
  const started = Date.now();
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: ROUTING_MODEL, max_tokens: maxTokens, temperature: 0, system, messages: [{ role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`Claude API error ${res.status}`);
  const data = await res.json();
  logUsage({ feature, model: ROUTING_MODEL, usage: data.usage, durationMs: Date.now() - started });
  const text = (data.content || []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('\n');
  return { text, stopReason: data.stop_reason ?? null };
};
