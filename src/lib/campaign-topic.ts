/**
 * The short phrase that names what a campaign is about ("free school
 * breakfast"), so the letter guide can open with "how does free school
 * breakfast affect you" instead of "this issue".
 *
 * One small-model call per campaign, cached in Next's data cache. The phrase
 * only names the policy. It never says which side to take, and it falls back
 * to null (the generic greeting) on any failure, bad output or slow call.
 */
import { createHash } from 'crypto';
import { unstable_cache } from 'next/cache';
import { callClaude, extractJSON } from './claude';
import { actionBill } from './action-bill';

/** The cheapest model this codebase already uses for small tasks. */
export const CAMPAIGN_TOPIC_MODEL = 'claude-haiku-4-5-20251001';
/** A page render never waits longer than this for the phrase. */
export const CAMPAIGN_TOPIC_TIMEOUT_MS = 2500;
const SUCCESS_REVALIDATE_S = 30 * 24 * 60 * 60;
const FAILURE_REVALIDATE_S = 60 * 60;

export interface CampaignTopicInput {
  id: string;
  headline: string;
  description?: string | null;
  bill_title?: string | null;
  issue_area?: string | null;
  issue_subtopic?: string | null;
  ask?: string | null;
  language?: 'en' | 'es' | null;
  /** Not in the prompt. They tell an action about its own bill from one that takes its campaign's. */
  bill_ref?: string | null;
  bill_level?: string | null;
  bill_state?: string | null;
  /** A step (sub-campaign) names its own subject; the parent adds context. */
  parentHeadline?: string | null;
}

export const TOPIC_SYSTEM_PROMPT = `You name the policy a civic campaign is about, in a short phrase.

The phrase will be dropped into the sentence "When it comes to ___, how does it affect you or people you know?", so it must read naturally there.

Rules:
- 2 to 8 words, lower case except proper nouns, no trailing punctuation.
- Describe what the policy is or does, in everyday words a parent would use. "free school breakfast", not "universal nutrition access".
- No bill number, no verb like "pass", "stop", "support" or "oppose", and no word that takes a side, such as "protecting", "attacking", "fighting", "ending" or "saving". Name the subject, not the position. The phrase must read the same whether the campaign is for it or against it.
- Never use the words "issue", "bill" or "this".
- The phrase will follow "when it comes to", so singular or plural both work: "rent control", "tax credits for child care", "Medicaid home care hours".
- Keep it as short as it can be while still naming the policy. Drop a trailing word such as "funding", "policy", "system" or "program" when the phrase reads fine without it. The phrase must read naturally after "when it comes to". Keep "the" where English needs it and leave it out where it does not. Good: "the child tax credit", "the Washoe County Library summer reading program", "free school breakfast", "open primaries", "rent control". In Spanish always keep the article ("el crédito fiscal por cuidado infantil").
- Do not start with an -ing verb ("banning", "requiring"). Name the thing, not the act.
- Capitalize proper nouns (Nevada, Reno, Medicaid, Washoe County).
- A procedural or administrative title still has a subject. "Revises provisions relating to certain vehicles used by the Department of Corrections" becomes "Department of Corrections vehicles". Name what the bill is about in everyday words and drop the legal verb ("revises", "provides for", "relating to"). Return null only when no subject can be named at all.
- Keep it short and general, not a full title. Leave out "for all students" style qualifiers unless they are the point.
- If the campaign is a yes/no question, name what the question is about, not the question.
- Use the campaign's language. In Spanish, with the article, the phrase follows "en cuanto a", so start with the article where one is needed ("el desayuno escolar gratuito", "los permisos de trabajo").
- If you cannot name the policy confidently from the details, return null. Do not guess.

Reply with JSON only: {"topic": string|null}`;

function clean(s: string | null | undefined, max: number): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function buildTopicPrompt(c: CampaignTopicInput): string {
  const lines = [
    `Language: ${c.language === 'es' ? 'Spanish' : 'English'}`,
    `Headline: ${clean(c.headline, 300)}`,
    c.parentHeadline ? `Part of a larger campaign titled: ${clean(c.parentHeadline, 300)}` : '',
    `Description: ${clean(c.description, 900)}`,
    c.bill_title ? `Bill title: ${clean(c.bill_title.replace(/\([^)]*\)/g, ' '), 300)}` : '',
    c.issue_area ? `Issue area: ${clean(c.issue_area, 80)}` : '',
    c.issue_subtopic ? `Subtopic: ${clean(c.issue_subtopic, 120)}` : '',
    c.ask ? `The ask: ${clean(c.ask, 300)}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

const BANNED = /\b(issues?|this bill|this)\b|\b(protecting|attacking)\b/i;

/** Returns a clean phrase or null. Pure. */
export function validateTopic(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let t = raw.trim();
  if (/[\r\n]/.test(t)) return null;
  t = t.replace(/^["'“”‘’«»\s]+|["'“”‘’«»\s.!,;:]+$/g, '').trim();
  if (!t || /[?¿]/.test(t)) return null;
  if (/^[\d\s\W]+$/.test(t)) return null;
  if (/[—–]/.test(t)) return null;
  if (BANNED.test(t)) return null;
  const words = t.split(/\s+/).length;
  if (words < 2 || words > 8) return null;
  if (t.length > 80) return null;
  return t;
}

export type TopicCaller = (system: string, user: string, signal: AbortSignal) => Promise<string>;

const defaultCaller: TopicCaller = (system, user, signal) =>
  callClaude(system, user, 80, { temperature: 0, model: CAMPAIGN_TOPIC_MODEL, signal, feature: 'campaign-topic' });

/** One model call, validated. Never throws; null on any failure. */
export async function generateCampaignTopic(
  c: CampaignTopicInput,
  call: TopicCaller = defaultCaller,
  timeoutMs: number = CAMPAIGN_TOPIC_TIMEOUT_MS,
): Promise<string | null> {
  try {
    const text = await call(TOPIC_SYSTEM_PROMPT, buildTopicPrompt(c), AbortSignal.timeout(timeoutMs));
    const parsed = extractJSON(text) as { topic?: unknown } | null;
    return validateTopic(parsed?.topic);
  } catch {
    return null;
  }
}

/** Cache key: campaign id plus a hash of every field the prompt reads. */
export function campaignTopicKey(c: CampaignTopicInput): string {
  const hash = createHash('sha256').update(buildTopicPrompt(c)).digest('hex').slice(0, 16);
  return `${c.id}:${hash}`;
}

// Two layers. The short one holds whatever one call produced, including
// null, for an hour, so a failing or undecided campaign is not retried on
// every visit. The long one only keeps a phrase that exists.
const shortCache = unstable_cache(
  async (_key: string, c: CampaignTopicInput) => ({ topic: await generateCampaignTopic(c) }),
  ['campaign-topic-short'],
  { revalidate: FAILURE_REVALIDATE_S },
);

const longCache = unstable_cache(
  async (key: string, c: CampaignTopicInput) => {
    const { topic } = await shortCache(key, c);
    if (!topic) throw new Error('no topic');
    return topic;
  },
  ['campaign-topic-long'],
  { revalidate: SUCCESS_REVALIDATE_S },
);

/** The phrase for a campaign, or null (use the generic greeting). */
export async function getCampaignTopic(c: CampaignTopicInput): Promise<string | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try {
    return await longCache(campaignTopicKey(c), c);
  } catch {
    return null;
  }
}

export type ParentTopicInput = Omit<CampaignTopicInput, 'parentHeadline'>;

/**
 * An action's own phrase, else its parent campaign's. An action often says
 * only "write to the committee", while the campaign above it names the
 * policy. An action about a bill of its own has no such fallback. `get` is injectable for tests.
 */
export async function getCampaignTopicWithParent(
  c: CampaignTopicInput,
  parent: ParentTopicInput | null,
  get: (c: CampaignTopicInput) => Promise<string | null> = getCampaignTopic,
): Promise<string | null> {
  const own = await get(c);
  if (own || !parent) return own;
  // The campaign's phrase names the campaign's bill. An action about a
  // different bill must not borrow it.
  if (actionBill(c, parent).own) return own;
  return get({ ...parent, parentHeadline: null });
}
