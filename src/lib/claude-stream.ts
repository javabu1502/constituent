/**
 * Streaming Claude API helper
 *
 * Uses the same raw-fetch pattern as claude.ts but with streaming enabled.
 * Returns a ReadableStream of plain text chunks.
 */

import { env } from './env';
import { toApiSystem, type SystemPrompt } from './system-blocks';
import { logUsage, mergeStreamUsage, type RawUsage } from './usage-log';
import { apiErrorSummary } from '@/lib/safe-log';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Fast variant using Haiku — for chat/interview where speed matters more than depth.
 * ~5x faster and ~10x cheaper than Sonnet.
 */
export function callClaudeStreamFast(
  systemPrompt: SystemPrompt,
  messages: Message[],
  maxTokens = 800,
  /** Text the reply is made to begin with. It is sent to the model as the
   *  start of its own turn and emitted first, so the caller's stream is the
   *  whole reply. Used to force a structured reply on a turn that must be one. */
  prefill?: string,
  /** Name for the usage log line. */
  feature?: string,
): ReadableStream<Uint8Array> {
  return callClaudeStreamWithModel(systemPrompt, messages, maxTokens, 'claude-haiku-4-5-20251001', prefill, feature);
}

/**
 * Reads a short reply to the end, then emits what `fn` makes of it. For the
 * rare reply that has to be checked before the person sees any of it.
 */
export function mapWholeStream(source: ReadableStream<Uint8Array>, fn: (text: string) => string | Promise<string>): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async start(controller) {
      try {
        const reader = source.getReader();
        const decoder = new TextDecoder();
        let text = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
        }
        controller.enqueue(new TextEncoder().encode(await fn(text)));
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

/** The whole text of a short stream. */
export async function readWhole(source: ReadableStream<Uint8Array>): Promise<string> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

/** A stream that carries one fixed piece of text, for replies that need no model. */
export function fixedTextStream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

export function callClaudeStream(
  systemPrompt: SystemPrompt,
  messages: Message[],
  maxTokens = 800,
  feature?: string,
): ReadableStream<Uint8Array> {
  const { CLAUDE_MODEL } = env();
  return callClaudeStreamWithModel(systemPrompt, messages, maxTokens, CLAUDE_MODEL || 'claude-sonnet-4-6', undefined, feature);
}

/**
 * Streaming variant with Anthropic's server-side web search tool enabled.
 * Claude decides when to search (current/time-sensitive questions only); each
 * search is billed at $10/1k. `max_uses` hard-caps searches per turn. Streams
 * the answer text, then appends a "Sources" footer of the cited URLs (citations
 * must be shown to end users). Defaults to Haiku for speed.
 */
export function callClaudeStreamWithSearch(
  systemPrompt: SystemPrompt,
  messages: Message[],
  maxTokens = 1024,
  model = 'claude-haiku-4-5-20251001',
  feature = 'chat-search',
): ReadableStream<Uint8Array> {
  const { ANTHROPIC_API_KEY } = env();
  const encoder = new TextEncoder();
  const started = Date.now();
  let usage: RawUsage = {};

  return new ReadableStream({
    async start(controller) {
      const cited = new Map<string, string>();   // url -> title (sources Claude cited)
      const found = new Map<string, string>();    // url -> title (all search results, fallback)
      try {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: maxTokens,
            system: toApiSystem(systemPrompt, model),
            messages,
            stream: true,
            tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
          }),
        });

        if (!response.ok) {
          const errText = await response.text();
          console.error('Anthropic search-stream API error:', response.status, apiErrorSummary(errText));
          controller.error(new Error(`Claude API error ${response.status}`));
          return;
        }

        const reader = response.body?.getReader();
        if (!reader) {
          controller.error(new Error('No response body'));
          return;
        }

        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const data = line.slice(6).trim();
            if (data === '[DONE]') continue;

            try {
              const event = JSON.parse(data);
              usage = mergeStreamUsage(usage, event);
              if (event.type === 'content_block_delta') {
                if (event.delta?.type === 'text_delta' && event.delta.text) {
                  controller.enqueue(encoder.encode(event.delta.text));
                } else if (event.delta?.type === 'citations_delta' && event.delta.citation?.url) {
                  const c = event.delta.citation;
                  cited.set(c.url, c.title || c.url);
                }
              } else if (
                event.type === 'content_block_start' &&
                event.content_block?.type === 'web_search_tool_result' &&
                Array.isArray(event.content_block.content)
              ) {
                for (const r of event.content_block.content) {
                  if (r?.type === 'web_search_result' && r.url && !found.has(r.url)) {
                    found.set(r.url, r.title || r.url);
                  }
                }
              }
            } catch {
              // Skip malformed JSON lines
            }
          }
        }

        // Append a Sources footer — prefer the sources Claude actually cited,
        // else the top search results. Required when showing search output to users.
        const sources = cited.size > 0 ? cited : found;
        if (sources.size > 0) {
          let footer = '\n\nSources:';
          let n = 0;
          for (const [url, title] of sources) {
            footer += `\n• ${title}: ${url}`;
            if (++n >= 5) break;
          }
          controller.enqueue(encoder.encode(footer));
        }

        logUsage({ feature, model, usage, durationMs: Date.now() - started });
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

/** Longest wait for the first text from the model, and longest the whole reply may take. */
export const STREAM_FIRST_BYTE_TIMEOUT_MS = 20_000;
export const STREAM_TOTAL_TIMEOUT_MS = 60_000;

function callClaudeStreamWithModel(
  systemPrompt: SystemPrompt,
  messages: Message[],
  maxTokens: number,
  model: string,
  prefill?: string,
  feature = 'unlabeled-stream',
): ReadableStream<Uint8Array> {
  const { ANTHROPIC_API_KEY } = env();
  const started = Date.now();
  let usage: RawUsage = {};

  const encoder = new TextEncoder();
  // A prefill may not end in whitespace, so any trailing space is held back
  // from the model and still emitted to the caller.
  const seed = prefill?.trimEnd();
  const sent: Message[] = seed ? [...messages, { role: 'assistant', content: seed }] : messages;

  return new ReadableStream({
    async start(controller) {
      // One abort covers both limits: the first-byte timer is cleared once text arrives, the total timer runs to the end.
      const abort = new AbortController();
      let firstByteTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => abort.abort(new Error('Claude stream timed out waiting for first byte')), STREAM_FIRST_BYTE_TIMEOUT_MS);
      const totalTimer = setTimeout(() => abort.abort(new Error('Claude stream timed out')), STREAM_TOTAL_TIMEOUT_MS);
      const clearFirstByte = () => { if (firstByteTimer) { clearTimeout(firstByteTimer); firstByteTimer = undefined; } };
      try {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          signal: abort.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: maxTokens,
            system: toApiSystem(systemPrompt, model),
            messages: sent,
            stream: true,
          }),
        });

        if (!response.ok) {
          const errText = await response.text();
          console.error('Anthropic streaming API error:', response.status, apiErrorSummary(errText));
          controller.error(new Error(`Claude API error ${response.status}`));
          return;
        }
        if (seed) controller.enqueue(encoder.encode(seed));

        const reader = response.body?.getReader();
        if (!reader) {
          controller.error(new Error('No response body'));
          return;
        }

        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          // Keep the last partial line in the buffer
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const data = line.slice(6).trim();
            if (data === '[DONE]') continue;

            try {
              const event = JSON.parse(data);
              usage = mergeStreamUsage(usage, event);
              if (
                event.type === 'content_block_delta' &&
                event.delta?.type === 'text_delta' &&
                event.delta.text
              ) {
                clearFirstByte();
                controller.enqueue(encoder.encode(event.delta.text));
              } else if (event.type === 'message_stop') {
                break;
              }
            } catch {
              // Skip malformed JSON lines
            }
          }
        }

        logUsage({ feature, model, usage, durationMs: Date.now() - started });
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        clearFirstByte();
        clearTimeout(totalTimer);
      }
    },
  });
}
