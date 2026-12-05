/**
 * The summary and pull quote that travel with a story, with the storyteller's
 * attribution applied. Same rules as the body: no name unless credited by
 * name, and an anonymous story's go through the redaction pass.
 */
import { deDash, callClaude, extractJSON } from './claude';
import { applyAttribution } from './story-attribution';
import type { AttributionLevel } from './types';
import { splitSentencesRaw } from './sentences';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace any name the storyteller typed with a neutral phrase. */
export function stripName(text: string, name: string | null | undefined): string {
  const nm = (name || '').trim();
  let out = text.trim();
  if (!nm) return out;
  for (const part of [nm, ...nm.split(/\s+/)].filter((p) => p.length >= 2)) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(part)}(?:['\u2019]s)?\\b`, 'gi'), 'a community member');
  }
  return out;
}

/** Clean a short free-text field: no dashes, collapsed whitespace, a hard cap. */
export function shortText(t: string | null | undefined, cap: number): string | null {
  const v = deDash((t || '').replace(/\s+/g, ' ').trim()).slice(0, cap).trim();
  return v || null;
}

export const SUMMARY_CAP = 400;
export const QUOTE_CAP = 300;

/** A field the redaction pass cannot run on is dropped, never stored raw. */
export async function attributedExtras(
  summary: string | null | undefined,
  quote: string | null | undefined,
  level: AttributionLevel,
  name: string | null | undefined,
): Promise<{ summary: string | null; pull_quote: string | null }> {
  const one = async (text: string | null, cap: number): Promise<string | null> => {
    if (!text) return null;
    if (level === 'named') return text;
    const r = await applyAttribution(text, level, name);
    if (r.failed) return null;
    // Only a story credited by name carries the name; first name only is not that.
    const out = stripName(r.final_body, name);
    return shortText(out, cap);
  };
  const [s, q] = await Promise.all([one(shortText(summary, SUMMARY_CAP), SUMMARY_CAP), one(shortText(quote, QUOTE_CAP), QUOTE_CAP)]);
  return { summary: s, pull_quote: q };
}

const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
const sentencesOf = (t: string): string[] => splitSentencesRaw(squash(t), { loose: true });
const nWords = (t: string) => t.split(' ').filter(Boolean).length;
const ASK_WORDS = /\b(i want|we want|want (them|decision|lawmakers?|officials?)|understand|should|must|need|fund|cap|please|quiero|necesit\w*|deber\w*|financ\w*|entiendan)\b/i;

/** The best quote in code, from the approved body only: the sentence that
 *  states what they want understood or done, else the first sentence with a
 *  number, else null. 6 to 40 words, an exact sentence of the body. */
export function pickQuoteFromBody(body: string, nameOk: (s: string) => boolean = () => true): string | null {
  const ok = sentencesOf(body).filter((s) => nWords(s) >= 6 && nWords(s) <= 40 && nameOk(s));
  const ask = ok.slice().reverse().find((s) => ASK_WORDS.test(s));
  return ask ?? ok.find((s) => /\d/.test(s)) ?? null;
}

/** A quote is stored only if it is, character for character, in the approved body. */
export function quoteInBody(quote: unknown, body: string): string | null {
  if (typeof quote !== 'string') return null;
  const q = squash(quote).replace(/^["\u201c\u201d']+|["\u201c\u201d']+$/g, '').trim();
  const n = nWords(q);
  if (n < 6 || n > 40) return null;
  return squash(body).includes(q) ? q : null;
}

/** The limit on the summary call. The redaction pass that follows it for an anonymous story has its own limit
 *  (EXTRAS_REDACT_TIMEOUT_MS): in round 9 one 4 second limit covered both calls in a row (about 1.5 s then about 3 s), so 8 of 12
 *  anonymous stories came back with no summary and no pull quote. */
export const EXTRAS_TIMEOUT_MS = 4000;
export const EXTRAS_REDACT_TIMEOUT_MS = 8000;
export const EXTRAS_MODEL = 'claude-haiku-4-5-20251001';
export type ExtrasComplete = (system: string, user: string, signal: AbortSignal) => Promise<string>;
const defaultComplete: ExtrasComplete = (system, user, signal) => callClaude(system, user, 500, { model: EXTRAS_MODEL, signal, temperature: 0, feature: 'story-extras' });

const EXTRAS_SYSTEM = `You read a personal story that someone approved, for an advocacy organization. Return ONLY JSON: {"pull_quote": "...", "summary": "..."}.
"pull_quote": ONE sentence copied EXACTLY, character for character, from the story, 6 to 40 words. Prefer the sentence that says what they want understood or done, else the hardest fact. Never edit it.
"summary": one or two neutral third-person sentences, at most 350 characters, using only facts stated in the story. No name. No slogans, no feelings or outcomes the story does not state. Same language as the story.`;

/**
 * The summary and pull quote the organization sees, derived at submission
 * from the FINAL approved body only (never the interview or an earlier
 * draft). The storyteller does not see or approve them separately. Never
 * blocks the save: any error or a timeout gives nulls.
 */
export async function deriveStoryExtras(
  finalBody: string,
  level: AttributionLevel,
  name: string | null | undefined,
  opts: { complete?: ExtrasComplete; timeoutMs?: number; redactTimeoutMs?: number } = {},
): Promise<{ summary: string | null; pull_quote: string | null }> {
  const nothing = { summary: null, pull_quote: null };
  const ms = opts.timeoutMs ?? EXTRAS_TIMEOUT_MS;
  const redactMs = opts.redactTimeoutMs ?? Math.max(ms, EXTRAS_REDACT_TIMEOUT_MS);
  try {
    // Step 1: the model call, with its own limit.
    const ctl = new AbortController();
    const out = await within((opts.complete ?? defaultComplete)(EXTRAS_SYSTEM, finalBody, ctl.signal), ms, null, () => ctl.abort());
    if (out === null) return nothing;
    const json = extractJSON(out) as { pull_quote?: unknown; summary?: unknown } | null;
    // The body already has the attribution applied. A quote that carries a
    // name the story is not credited with is never used.
    const nameOk = (s: string) => level === 'named' || stripName(s, name) === s.trim();
    let quote = quoteInBody(json?.pull_quote, finalBody);
    if (quote && !nameOk(quote)) quote = null;
    if (!quote && json) quote = pickQuoteFromBody(finalBody, nameOk);
    const rawSummary = typeof json?.summary === 'string' ? json.summary : null;
    // Step 2: the redaction pass on the summary (anonymous only), with its own limit. A summary it cannot finish in time is
    // dropped, never stored raw; the quote is an exact sentence of the approved body and does not wait on it.
    const { summary } = await within(attributedExtras(rawSummary, null, level, name), redactMs, nothing);
    return { summary: summary ? summary.slice(0, SUMMARY_CAP) : null, pull_quote: quote };
  } catch (err) {
    console.error('[stories] summary/quote derivation failed:', err instanceof Error ? err.message : err);
    return nothing;
  }
}

/** A promise with its own limit: the fallback when it is late or fails. */
function within<T>(p: Promise<T>, ms: number, fallback: T, onLate?: () => void): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      onLate?.();
      resolve(fallback);
    }, ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (err) => { clearTimeout(timer); console.error('[stories] summary/quote step failed:', err instanceof Error ? err.message : err); resolve(fallback); },
    );
  });
}
