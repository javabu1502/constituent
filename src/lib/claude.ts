/**
 * Shared Claude API utilities
 *
 * Provides callClaude(), extractJSON(), stripTags(), and cleanText()
 * for use across API routes that interact with the Anthropic API.
 */

import { env } from './env';
import { repairInnerQuotes } from './json-repair';
import { toApiSystem, type SystemPrompt } from './system-blocks';
import { logUsage } from './usage-log';
import { apiErrorSummary } from '@/lib/safe-log';

export function stripTags(text: string): string {
  let cleaned = text.replace(/<[^>]+\/>/g, '');
  cleaned = cleaned.replace(/<search>[\s\S]*?<\/search>/gi, '');
  cleaned = cleaned.replace(/<result>[\s\S]*?<\/result>/gi, '');
  cleaned = cleaned.replace(/<source>[\s\S]*?<\/source>/gi, '');
  cleaned = cleaned.replace(/<sources>[\s\S]*?<\/sources>/gi, '');
  cleaned = cleaned.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
  cleaned = cleaned.replace(/<\/?[a-zA-Z_][a-zA-Z0-9_]*[^>]*>/g, '');
  return cleaned.trim();
}

export function extractJSON(text: string): unknown {
  const cleaned = text
    .replace(/^```json\s*/im, '')
    .replace(/^```\s*/im, '')
    .replace(/\s*```\s*$/im, '')
    .trim();

  // Try direct parse
  try {
    return JSON.parse(cleaned);
  } catch { /* continue */ }

  // Try to find a JSON object or array
  const braceStart = cleaned.indexOf('{');
  const bracketStart = cleaned.indexOf('[');
  const start = (bracketStart >= 0 && (braceStart < 0 || bracketStart < braceStart))
    ? bracketStart : braceStart;

  if (start >= 0) {
    const sub = cleaned.slice(start);
    try {
      return JSON.parse(sub);
    } catch { /* continue */ }

    // Try to find the matching closing bracket/brace
    const opener = sub[0];
    const closer = opener === '[' ? ']' : '}';
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = 0; i < sub.length; i++) {
      const ch = sub[i];
      if (escape) { escape = false; continue; }
      if (ch === '\\') { escape = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (ch === opener) depth++;
      if (ch === closer) { depth--; if (depth === 0) {
        try { return JSON.parse(sub.slice(0, i + 1)); } catch { break; }
      }}
    }
  }

  // Last resort: a reply that is JSON except for unescaped quotes around a person's quoted words.
  const repaired = repairInnerQuotes(cleaned);
  if (repaired) {
    try { return JSON.parse(repaired); } catch { /* ambiguous: fail as before */ }
  }

  return null;
}

export function cleanText(text: string): string {
  return text
    .replace(/\\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Strip the AI-tell em/en dashes from generated prose, converting them into
 * ordinary punctuation so the text reads like a real person wrote it. Use on
 * user-facing AI output (stories, constituent messages) — NOT on data where a
 * dash is meaningful (e.g. numeric ranges).
 */
export function deDash(text: string): string {
  return text
    .replace(/\s*[—–]\s*/g, ', ')    // em/en dash (with any surrounding spaces) -> comma
    .replace(/,\s*,/g, ',')           // collapse accidental double commas
    .replace(/\s+([.,;:!?])/g, '$1')  // no space before punctuation
    .replace(/,(\s*[.;:!?])/g, '$1')  // drop a comma that landed right before end punctuation
    .replace(/[ \t]{2,}/g, ' ');      // collapse double spaces
}

const PRONOUN_SUBJECT = /^(?:i|we|he|she|they|it|you|there|this|that|these|those)\b/i;
const DETERMINER_SUBJECT = /^(?:my|our|his|her|their|the|a|an|no|one|some|most|many|every|each|all|both|nobody|everyone|someone|people|[A-Z][A-Za-z.]*[\s_]+\d[\w-]*)\b/;
const BILL_SUBJECT = /^[A-Z][A-Za-z.]{0,5}[\s_]*\d[\w-]*/;
const AUX = new Set(('is are was were be been am do does did has have had will would can could should may might must shall ' +
  'fell found took got made went came said told gave ran saw knew left kept lost paid sent met felt held stood began wrote drove ate').split(' '));
const SUBORDINATE_START = /^(?:when|if|because|although|though|while|since|once|unless|whenever|where|after|before|as soon as)\b/i;

/** Hides the space in "S. 1904" and "H.R. 5031" so the full stop of a bill reference is not read as the end of a sentence. */
const maskRefs = (t: string) => t.replace(/\b((?:[A-Z][a-z]?\.){1,3})(\s+)(?=\d)/g, (_m, a: string, b: string) => a + '_'.repeat(b.length));

/** True when the text has a verb somewhere: a lead that can end as a sentence. */
function hasVerb(text: string): boolean {
  return text.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z']/g, '')).some((w) => AUX.has(w) || (w.length > 3 && w.endsWith('ed')));
}

/** True when the text opens with a subject and a verb: it can stand as its own sentence. */
function isIndependentClause(text: string): boolean {
  const seg = text.trim().split(/[.!?;](?=\s|$)/)[0].trim();
  if (!seg) return false;
  const words = seg.split(/\s+/).slice(0, 8);
  const lower = words.map((w) => w.toLowerCase().replace(/[^a-z']/g, ''));
  const verbAt = (from: number, to: number, thirdPerson: boolean) =>
    lower.slice(from, to).some((w) => AUX.has(w) || (w.length > 3 && w.endsWith('ed')) || (thirdPerson && w.length > 2 && w.endsWith('s') && !w.endsWith('ss')));
  if (PRONOUN_SUBJECT.test(seg)) return verbAt(1, 4, /^(?:it|he|she|this|that)\b/i.test(seg));
  if (BILL_SUBJECT.test(seg)) return verbAt(1, 7, true) && !/^[A-Z][A-Za-z.]{0,5}[\s_]*\d[\w-]*\s*(?:,|and\b)/.test(seg);
  if (DETERMINER_SUBJECT.test(seg)) return verbAt(1, 7, false);
  return false;
}

/**
 * The substitution for a draft that still has a dash after the model was asked, once, to write it without. A dash that sits
 * between two independent clauses becomes a period and a capital; any other dash becomes a comma, as deDash does. Two dashes in
 * one sentence are a parenthetical and both become commas.
 */
export function deDashBody(text: string): string {
  let out = '';
  let rest = text;
  while (rest.length) {
    const m = /\s*[\u2014\u2013]\s*/.exec(rest);
    if (!m) { out += rest; break; }
    const before = maskRefs(out + rest.slice(0, m.index));
    const after = maskRefs(rest.slice(m.index + m[0].length));
    const rawAfter = rest.slice(m.index + m[0].length);
    const sentStart = Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '), before.lastIndexOf('\n')) + 1;
    const lead = before.slice(sentStart).trim();
    const sentenceEnd = after.search(/[.!?](?:\s|$)/);
    const tail = sentenceEnd === -1 ? after : after.slice(0, sentenceEnd);
    const parenthetical = /[\u2014\u2013]/.test(tail);
    const splits = !parenthetical && lead.split(/\s+/).length >= 4 && !SUBORDINATE_START.test(lead) && hasVerb(lead) && isIndependentClause(after);
    out += rest.slice(0, m.index) + (splits ? '. ' + rawAfter.charAt(0).toUpperCase() : ', ' + rawAfter.charAt(0));
    rest = rawAfter.slice(1);
  }
  return out
    .replace(/,\s*,/g, ',')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/,(\s*[.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ');
}

/** True when the text holds an em or en dash. */
export const hasDash = (text: string): boolean => /[\u2014\u2013]/.test(text);

/**
 * A call with no signal of its own is cut off here, so a hung connection fails like any other failed call. Never under 25 s,
 * and longer for a big reply (about 12 ms a token over a 15 s base) so a legitimately long answer is not cut mid-write.
 */
export const MIN_CALL_TIMEOUT_MS = 25_000;
export function defaultCallTimeoutMs(maxTokens: number): number {
  return Math.min(90_000, Math.max(MIN_CALL_TIMEOUT_MS, 15_000 + maxTokens * 12));
}

/**
 * Call the Anthropic Claude API with a system prompt and user prompt.
 * Returns the raw text response.
 */
export async function callClaude(
  systemPrompt: SystemPrompt,
  userPrompt: string,
  maxTokens = 1200,
  /** Sampling temperature. Omitted means the API default. Pass 0 where the
   *  answer should be the same every time, as the compliance screener needs:
   *  at the default, the same borderline message was held on one run and
   *  refused outright on the next. */
  options: { temperature?: number; model?: string; signal?: AbortSignal; /** Abort after this many ms. Ignored when a signal is passed. */ timeoutMs?: number; /** Name for the usage log line. */ feature?: string } = {}
): Promise<string> {
  const { ANTHROPIC_API_KEY, CLAUDE_MODEL } = env();
  const model = options.model || CLAUDE_MODEL || 'claude-sonnet-4-6';
  const started = Date.now();

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: options.signal ?? AbortSignal.timeout(options.timeoutMs ?? defaultCallTimeoutMs(maxTokens)),
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      system: toApiSystem(systemPrompt, model),
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error('Anthropic API error:', response.status, apiErrorSummary(errText));
    throw new Error(`Claude API error ${response.status}`);
  }

  const data = await response.json();
  logUsage({ feature: options.feature ?? 'unlabeled', model, usage: data.usage, durationMs: Date.now() - started });
  const textParts: string[] = [];
  for (const block of (data.content || [])) {
    if (block.type === 'text' && block.text) {
      textParts.push(block.text);
    }
  }

  return textParts.join('\n');
}
