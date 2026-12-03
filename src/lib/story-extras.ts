/**
 * The summary and pull quote that travel with a story, with the storyteller's
 * attribution applied. Same rules as the body: no name unless credited by
 * name, and an anonymous story's go through the redaction pass.
 */
import { deDash } from './claude';
import { applyAttribution } from './story-attribution';
import type { AttributionLevel } from './types';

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
