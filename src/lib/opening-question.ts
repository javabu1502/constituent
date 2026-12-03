/**
 * The first question the letter guide asks, and how the guide names the
 * policy afterwards.
 *
 * An organization may write the first question for a letter campaign or
 * action. It is stored in campaigns.story_prompt, a column that has always
 * existed and is null for letter campaigns. Only storytelling campaigns use
 * that column for a story prompt, so every reader goes through
 * openingQuestion(), which looks at the campaign type.
 */

export const OPENING_QUESTION_MAX = 240;

/** Adds a question mark when the organization left one off. Pure. */
export function withQuestionMark(s: string): string {
  const t = s.trim().replace(/[.!:;,\s]+$/, '');
  return /[?]$/.test(t) ? t : `${t}?`;
}

/** The trimmed question, with a question mark, or null when blank. Throws nothing. */
export function normalizeOpeningQuestion(raw: string | null | undefined): string | null {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  return withQuestionMark(t);
}

/** True when the value can be stored: one line, 240 characters or fewer once the mark is added. */
export function isValidOpeningQuestion(raw: string): boolean {
  if (/[\r\n]/.test(raw)) return false;
  const n = normalizeOpeningQuestion(raw);
  return n === null || n.length <= OPENING_QUESTION_MAX;
}

interface OpeningCampaign {
  campaign_type?: string | null;
  story_prompt?: string | null;
}

/** The organization's own first question, for a letter campaign or action only. */
export function openingQuestion(campaign: OpeningCampaign | null | undefined): string | null {
  if (!campaign) return null;
  if (campaign.campaign_type === 'storytelling' || campaign.campaign_type === 'topic') return null;
  const t = campaign.story_prompt?.trim();
  return t ? t : null;
}

/**
 * "AB 1" from "AB1", "H.R. 2184" kept as is. Anything in parentheses (a BDR
 * number) is dropped. Null when nothing short and bill-like is left.
 */
export function shortBillRef(ref: string | null | undefined): string | null {
  const t = String(ref ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const m = t.match(/^([A-Za-z][A-Za-z. ]*?)\s*(\d+[A-Za-z]?)$/);
  if (!m) return null;
  const out = `${m[1].trim()} ${m[2]}`;
  return out.length <= 20 ? out : null;
}

/** How the guide names the subject: the topic phrase, else the short bill reference, else null. */
export function guideSubject(opts: { topic?: string | null; billRef?: string | null }): string | null {
  return opts.topic?.trim() || shortBillRef(opts.billRef) || null;
}

/**
 * Patterns a guide line may never contain: a BDR number, and the official bill
 * title (the first 30 characters of it, ignoring case, with any parenthetical removed).
 */
export function titleGuards(billTitle: string | null | undefined): RegExp[] {
  const guards: RegExp[] = [/\bBDR\b/i];
  const t = String(billTitle ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length >= 12) {
    const head = t.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    guards.push(new RegExp(head, 'i'));
  }
  return guards;
}
