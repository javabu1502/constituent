/**
 * One turn of the story guide, shared by /api/chat/story-interview and the
 * live eval script so they cannot drift. The model is reached through
 * `complete`, so tests and the eval can supply their own.
 */
import { deDash } from './claude';
import { tellerWordCount, storyMinWords, askDeclined } from './copy/storyteller';
import {
  buildStoryInterviewPrompt,
  cleanGuideReply,
  storyClosingAllowed,
  storyGuideServerReply,
  storyRetryDirective,
} from './story-interview-prompt';

type Msgs = ReadonlyArray<{ role: string; content: string }>;
export type Complete = (system: string, messages: { role: 'user' | 'assistant'; content: string }[], maxTokens: number) => Promise<string>;

export const GUIDE_MAX_TOKENS = 300;
const CLOSING_RE = /Turn this into my story|Convertir esto en mi historia/i;
const ASK_EN = 'What do you want decision-makers to understand or do about this?';
const ASK_ES = '¿Qué quiere que entiendan o hagan quienes toman decisiones sobre esto?';
const NEED_MORE_EN = 'There is not enough here yet to draft from. Add a few more sentences in your own words whenever you are ready.';
const NEED_MORE_ES = 'Todavía no hay suficiente para redactar. Agregue unas cuantas frases más con sus propias palabras cuando quiera.';

const askCache = new Map<string, boolean>();

/** Has the storyteller said what they want a decision-maker to understand or
 *  do? A short strict yes/no call to the guide's own model, cached per
 *  transcript so a retry never pays twice. */
export async function tellerHasAsk(messages: Msgs, complete: Complete): Promise<boolean> {
  const theirs = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  if (!theirs.trim()) return false;
  const cached = askCache.get(theirs);
  if (cached !== undefined) return cached;
  const system =
    'You read what one person wrote (English or Spanish) while telling a story to an advocacy organization. Answer YES only if they have said what they want a decision-maker, lawmaker, official or the public to do, change, fund, understand or know about the issue (for example "fund more slots", "it should be treated like roads", "necesitan financiar más cupos"). A description of their own hardship, or of what they did, is NO. Answer with exactly one word: YES or NO.';
  const out = await complete(system, [{ role: 'user', content: theirs }], 5);
  const yes = /^\s*(yes|s[ií])(?![\p{L}])/iu.test(out);
  if (askCache.size > 500) askCache.clear();
  askCache.set(theirs, yes);
  return yes;
}

export interface GuideTurn {
  reply: string;
  source: 'server' | 'model';
  /** What the model first said, when the reply is not that. */
  first: string | null;
  retries: number;
}

const clean = (raw: string) => {
  const c = cleanGuideReply(deDash(raw));
  return c;
};

export async function storyGuideReply(
  campaign: { headline: string; description: string; story_prompt: string | null; usage_statement: string | null; language?: 'en' | 'es' | null },
  messages: Msgs,
  complete: Complete,
): Promise<GuideTurn> {
  const fixed = storyGuideServerReply(campaign, messages);
  if (fixed) return { reply: fixed, source: 'server', first: null, retries: 0 };

  const msgs = messages.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  const userTurns = messages.filter((m) => m.role === 'user').length;
  const words = tellerWordCount(messages);
  const hasAsk = await tellerHasAsk(messages, complete);
  const system = buildStoryInterviewPrompt(campaign, userTurns, words, messages, hasAsk);
  const spanishNow = campaign.language === 'es' || /[¿¡áéíóúñ]/i.test(messages.filter((m) => m.role === 'user').map((m) => m.content).join(' '));

  // A reply is never empty or punctuation only: ask again once, then fall
  // back to the model's own text with just the leaked count sentence removed.
  let rawText = await complete(system, msgs, GUIDE_MAX_TOKENS);
  let text = clean(rawText);
  let retries = 0;
  if (text === null) {
    retries++;
    rawText = await complete(system, msgs, GUIDE_MAX_TOKENS);
    text = clean(rawText);
  }
  if (text === null) text = deDash(rawText).trim() || (spanishNow ? ASK_ES : ASK_EN);
  const first = text;

  // The closing sentence has to be earned. Retry with what was already asked
  // and said, twice at most.
  const maxRetries = words < storyMinWords(messages) ? 3 : 2;
  for (let i = 0; i < maxRetries && CLOSING_RE.test(text) && !storyClosingAllowed(messages, hasAsk); i++) {
    retries++;
    const again = clean(await complete(system + storyRetryDirective(messages, hasAsk), msgs, GUIDE_MAX_TOKENS));
    if (again) text = again;
  }
  if (CLOSING_RE.test(text) && !storyClosingAllowed(messages, hasAsk)) {
    if (storyClosingAllowed(messages, hasAsk, true)) {
      // 40+ words with the ask in hand: the closing stands. The 8-question
      // budget is a ceiling, not a quota.
    } else if (!hasAsk && !askDeclined(messages)) {
      text = spanishNow ? ASK_ES : ASK_EN;
    } else if (words < storyMinWords(messages)) {
      text = spanishNow ? NEED_MORE_ES : NEED_MORE_EN;
    }
  }
  return { reply: text, source: 'model', first: first === text ? null : first, retries };
}
