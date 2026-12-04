/**
 * One storytelling-guide turn, as one exported function. The route calls it;
 * the quality harness and the live eval call it too, so they cannot drift. It
 * builds the engine context from the campaign, lets the engine plan and
 * validate the turn, and supplies the one thing the engine cannot: the model
 * call that words a planned question.
 *
 * Model calls per turn: 0 when code sends a fixed line or the closing
 * sentence, one judge call once the person has answered a question (or a long
 * first message), one for the wording, one more only when the first wording
 * fails a validator, and never more (a second failure falls to the generator).
 */
import { ackAllowed, guideLanguage, runTurn, type Failure, type Plan, type Source, type State, type TurnResult } from './guide-engine';
import { buildStoryInterviewBlocks, STORY_GUIDE_MAX_TOKENS } from './story-interview-prompt';
import { storyGuideCtx, storyGuideDef } from './story-guide-state';
import type { SystemBlock } from './system-blocks';

export { STORY_GUIDE_MAX_TOKENS as GUIDE_MAX_TOKENS };

type Turn = { role: 'user' | 'assistant'; content: string };
/** What the caller supplies: put these blocks and messages to the model, return its text. */
export type Complete = (system: SystemBlock[], messages: Turn[], maxTokens: number, feature: string) => Promise<string>;
/** The sufficiency judge's call: the default generation model, JSON back as text. */
export type StoryJudge = (system: string, user: string) => Promise<string>;

export interface StoryCampaign {
  headline: string;
  description: string;
  story_prompt: string | null;
  usage_statement: string | null;
  language?: 'en' | 'es' | null;
}

const SPANISH_TEXT = /[áéíóúñ¿¡]|\b(el|la|los|las|de|del|en|su|sus|para|con|una?|sobre|nuestr[oa]s?|cuidado|historia)\b/i;
const ENGLISH_TEXT = /\b(the|and|your|our|for|of|child|care|story|with|about)\b/i;
/** A phrase in the campaign's language is safe to put in a question; an English headline on a Spanish campaign (or the reverse) is not. */
const inLanguage = (phrase: string, lang: 'en' | 'es'): boolean => (lang === 'es' ? SPANISH_TEXT.test(phrase) && !/\b(the|and|child|care|story)\b/i.test(phrase) : !SPANISH_TEXT.test(phrase) || ENGLISH_TEXT.test(phrase));

const IMPERATIVE_HEAD = /^(?:share|tell|add|submit|send|give|help|join|stand|speak|urge|ask|call|demand|save|end|ban|pass|support|vote|write|stop|fund|protect|oppose|sign|take|make|describe|comparta|cuente|cu[eé]ntenos|d[ií]ganos)\b\s*(?:with\s+us\s+)?(?:about\s+)?(?:us\s+)?(?:your|our|the|a|an|my|su|sus)?\s*/i;
const plainPhrase = (raw: string): string | null => {
  const h = raw
    .replace(IMPERATIVE_HEAD, '')
    .replace(/^(?:historias?|experiencias?)\s+(?:de|sobre|acerca de)\s+/i, '')
    .replace(/\b(?:stories|story|experiences?|testimony|voices?|historias?|experiencias?)\b\s*$/i, '')
    .replace(/[.!?:\s]+$/, '')
    .trim();
  return h && h.split(/\s+/).length <= 6 && /\p{L}{3}/u.test(h) ? h : null;
};
/** "Tell us about a time finding or paying for child care affected your family": the subject is what sits between "about (a time)" and the verb. */
const fromPrompt = (prompt: string): string | null => {
  const m = /\b(?:about|sobre)\s+(?:a time (?:when |that )?|una vez que )?(.{3,60}?)\s+(?:affected|changed|impacted|has|have|is|are|afect[oó]|cambi[oó])\b/i.exec(prompt);
  const p = m ? m[1].replace(/^(?:you|your|us)\s+/i, '').trim() : null;
  return p && p.split(/\s+/).length <= 6 && /\p{L}{3}/u.test(p) ? p : null;
};

/**
 * How a question names the campaign's subject: its topic phrase (cached per campaign), else the headline with its instruction and
 * "story" taken off ("Share your child care story" becomes "child care"), else a phrase from the story prompt, else null (the
 * question says "this"). The topic call is built for policy campaigns and answers null for a storytelling headline that names no
 * policy, so the headline fallback is the common path. A fallback in the other language than the teller's is never used: a Spanish
 * question does not name "child care".
 */
export function storySubject(campaign: Pick<StoryCampaign, 'headline'> & { story_prompt?: string | null }, topic: string | null | undefined, lang: 'en' | 'es' = 'en'): string | null {
  const t = topic?.trim();
  if (t) return t;
  const found = plainPhrase(campaign.headline ?? '') ?? (campaign.story_prompt ? fromPrompt(campaign.story_prompt) : null);
  return found && inLanguage(found, lang) ? found : null;
}

export interface StoryTurn {
  reply: string;
  kind: TurnResult['kind'];
  source: Source;
  plan: Plan;
  state: State;
  failures: Failure[];
  modelCalls: number;
  judgeCalls: number;
}

export async function storyGuideTurn(opts: {
  campaign: StoryCampaign;
  topic?: string | null;
  messages: ReadonlyArray<Turn>;
  complete: Complete;
  /** Omit to decide by the code rule alone. */
  judge?: StoryJudge;
}): Promise<StoryTurn> {
  const { campaign, messages, complete, judge } = opts;
  const own = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const campaignLang = campaign.language === 'es' ? 'es' : 'en';
  const lang = guideLanguage(own, campaignLang);
  // The topic phrase is in the campaign's language: a teller who switches language gets questions built from their own nouns instead.
  const ctx = storyGuideCtx({ lang, subject: lang === campaignLang ? storySubject(campaign, opts.topic, lang) : null });
  const judgeContext = `## CAMPAIGN\nTitle: ${campaign.headline}. About: ${campaign.description}\nWhat the organization asked storytellers: ${campaign.story_prompt ?? campaign.headline}\nSubject: ${ctx.subject ?? 'unnamed'}.`;
  const turn = await runTurn({
    def: storyGuideDef,
    ctx,
    messages,
    judgeContext,
    judge: judge ? (req) => judge(req.system, req.user) : undefined,
    complete: (req) =>
      complete(
        buildStoryInterviewBlocks(campaign, { plan: req.plan, state: req.state, subject: ctx.subject, correction: req.correction, ack: ackAllowed(storyGuideDef, req.state, messages), lang }),
        [...messages],
        STORY_GUIDE_MAX_TOKENS,
        'story-interview',
      ),
  });
  return { reply: turn.reply, kind: turn.kind, source: turn.source, plan: turn.plan, state: turn.state, failures: turn.failures, modelCalls: turn.modelCalls, judgeCalls: turn.judgeCalls };
}
