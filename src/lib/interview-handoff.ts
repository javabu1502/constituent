/**
 * The hand-off from the /contact interview: parsing it, and keeping it out of
 * the chat bubble.
 *
 * The guide ends by emitting a JSON block. It is meant to be fenced, but a
 * model sometimes drops the fence, and then the old parser saw nothing: the
 * person was shown raw JSON and no way forward. So the parser falls back to
 * the last {...} block that carries "ready": true, and the display hides that
 * block too, including while it is still streaming in.
 *
 * Pure functions, no React, so the tests and the eval script use the same
 * code the page does.
 */

export interface InterviewResult {
  ready: boolean;
  issue: string;
  /** The label in English, only when the person wrote in another language and the letter will be in English. Validated as a short noun phrase. */
  issueEnglish?: string;
  issueCategory: string;
  /** Retired 2026-12-02: the platform routes from the ask, not from a
   *  question put to the person. Older payloads may still carry it. */
  level?: 'federal' | 'state' | 'local' | 'both';
  ask: string;
  personalWhy: string;
  suggestedTone: 'personal' | 'professional' | 'passionate';
}

const TONES = new Set(['personal', 'professional', 'passionate']);

/** Dashes become commas, markdown marks go, whitespace collapses. */
function cleanField(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s+-\s+/g, ', ')
    .replace(/\*+/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The English label for a label that is not English: a short noun phrase (at most 8 words, no sentence, no verb-led clause, no name),
 * and only when the label it stands for is in Spanish. Anything else is dropped, and the label is used as it is.
 */
export function validIssueEnglish(raw: unknown, issue: string): string {
  const t = cleanField(raw);
  if (!t || !looksSpanish(issue) && !/[¿¡ñáéíóú]/i.test(issue)) return '';
  const words = t.split(/\s+/);
  if (words.length > 8 || words.length < 1 || t.length > 80) return '';
  if (/[.!?;:]/.test(t) || (t.match(/,/g) ?? []).length >= 1) return '';
  if (/[¿¡ñáéíóú]/i.test(t) || looksSpanish(t)) return '';
  if (/^(?:i|we|you|they|he|she|it|my|our|please|do|does|did|is|are|was|were|can|could|should|would|will)\b/i.test(t)) return '';
  if (/\b(?:is|are|was|were|has|have|had|does|did|will|would|should|must|cannot|can't|don't|won't)\b/i.test(t)) return '';
  return t;
}

function toResult(raw: unknown): InterviewResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.ready !== true) return null;
  const issue = cleanField(o.issue);
  const ask = cleanField(o.ask);
  // An empty ask is a real hand-off: the person never said what they want
  // done, and the letter then asks the official to look into the concern.
  if (!issue) return null;
  const personalWhy = cleanField(o.personalWhy);
  const tone = typeof o.suggestedTone === 'string' && TONES.has(o.suggestedTone) ? o.suggestedTone : personalWhy ? 'personal' : 'professional';
  const issueEnglish = validIssueEnglish(o.issueEnglish, issue);
  return {
    ready: true,
    issue,
    ...(issueEnglish ? { issueEnglish } : {}),
    issueCategory: cleanField(o.issueCategory),
    ask,
    personalWhy,
    suggestedTone: tone as InterviewResult['suggestedTone'],
  };
}

/**
 * The last balanced {...} block that contains "ready": true, or null. Braces
 * inside JSON strings are skipped, so a brace in someone's story does not
 * end the block early.
 */
function lastReadyBlock(content: string): { start: number; end: number } | null {
  let found: { start: number; end: number } | null = null;
  for (let i = 0; i < content.length; i++) {
    if (content[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    for (let j = i; j < content.length; j++) {
      const c = content[j];
      if (inString) {
        if (c === '\\') j++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          if (/"ready"\s*:\s*true/.test(content.slice(i, j + 1))) found = { start: i, end: j + 1 };
          i = j;
          break;
        }
      }
    }
  }
  return found;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function tryParseInterviewResult(content: string): InterviewResult | null {
  const fenced = content.match(/```json\s*([\s\S]*?)\s*```/);
  if (fenced) {
    const r = toResult(parseJson(fenced[1]));
    if (r) return r;
  }
  const block = lastReadyBlock(content);
  if (block) return toResult(parseJson(content.slice(block.start, block.end)));
  return null;
}

/**
 * What the chat bubble shows for a guide reply: no hand-off JSON (finished or
 * still arriving), no markdown marks, no dashes, link text instead of links.
 */
export function interviewDisplayText(content: string): string {
  return cleanChatText(hideHandoff(content));
}

/** The reply with the hand-off block removed and nothing else changed. */
export function hideHandoff(content: string): string {
  let out = content.replace(/```(?:json)?[\s\S]*?```/g, '');
  // A fence that has opened and not closed yet: hide everything after it.
  out = out.replace(/```[\s\S]*$/, '').replace(/`{1,2}$/, '');
  // An unfenced hand-off, finished.
  const block = lastReadyBlock(out);
  if (block) out = out.slice(0, block.start) + out.slice(block.end);
  // An unfenced hand-off still arriving: an opening brace, then nothing or
  // a quoted key, and no closing brace yet.
  const partial = out.match(/\{\s*(?:"[^}]*)?$/);
  if (partial && partial.index !== undefined) out = out.slice(0, partial.index);
  return out.trim();
}

/** Shared by the three guided chats: plain text only in a bubble. */
export function cleanChatText(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\*+/g, '')
    .trim();
}

/**
 * Whether the person is writing in Spanish, from their own turns. Cheap and
 * client-safe; the server has its own detector for drafting.
 */
export function looksSpanish(text: string): boolean {
  const t = ` ${text.toLowerCase()} `;
  if (/[¿¡ñ]/.test(t)) return true;
  const es = (t.match(/\s(que|de|la|el|en|los|las|por|para|mi|es|con|una|un|quiero|no|se|me|muy|pero|porque|está|renta|ayuda)(?=[\s.,;!?])/g) ?? []).length;
  const en = (t.match(/\s(the|and|you|my|to|of|is|in|for|that|this|with|it|want|i|not|are|they)(?=[\s.,;!?])/g) ?? []).length;
  return es >= 2 && es > en;
}
