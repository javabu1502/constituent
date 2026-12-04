/**
 * One turn of the story guide, shared by /api/chat/story-interview and the
 * live eval script so they cannot drift. The model is reached through
 * `complete`, so tests and the eval can supply their own.
 */
import { deDash } from './claude';
import { appendToSystem, systemText, type SystemBlock, type SystemPrompt } from './system-blocks';
import { tellerWordCount, storyMinWords, askDeclined, declinedQuestions } from './copy/storyteller';
import {
  buildStoryInterviewBlocks,
  cleanGuideReply,
  askedMoreThanOne,
  firstQuestionOnly,
  STORY_ONE_QUESTION_DIRECTIVE,
  storyClosingAllowed,
  storyGuideServerReply,
  storyRetryDirective,
  CLOSING_EN,
  CLOSING_ES,
} from './story-interview-prompt';
import { askQuestionCount, askReplyWasNotAsk, tellerGaveAsk } from './story-ask';
import { storyQuestionBudget } from './copy/storyteller';
import { askAnswered, bannedQuestionShape, vagueFirstFollowup, nextConcreteQuestion, isRepeatQuestion, questionRetryDirective, earlierGuideQuestions, sameQuestion } from './story-guide-questions';

type Msgs = ReadonlyArray<{ role: string; content: string }>;
/** `system` is the whole prompt as one string. `blocks` is the same prompt as cache-ordered blocks, for a completer that talks to the API. */
export type Complete = (
  system: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
  maxTokens: number,
  feature?: string,
  blocks?: SystemBlock[],
) => Promise<string>;

/** Replies are one question under 60 words (or the 35-word closing): about 100 tokens, so 200 leaves room for Spanish. Was 300. */
export const GUIDE_MAX_TOKENS = 200;
const CLOSING_RE = /Turn this into my story|Convertir esto en mi historia/i;
const ASK_EN = 'What do you want decision-makers to understand or do about this?';
const ASK_ES = '¿Qué quiere que entiendan o hagan quienes toman decisiones sobre esto?';
const NEED_MORE_EN = 'There is not enough here yet to draft from. Add a few more sentences in your own words whenever you are ready.';
const ASK_AGAIN_EN = 'What would you want a legislator to do about this?';
const ASK_AGAIN_ES = '¿Qué le gustaría que hiciera un legislador al respecto?';
const ELSE_EN = 'Is there anything else about this that you would like to add, in your own words?';
const ELSE_ES = '¿Hay algo más sobre esto que le gustaría agregar, con sus propias palabras?';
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
    'You read what one person wrote (English or Spanish) while telling a story to an advocacy organization. Answer YES only if they have said what they want a decision-maker, lawmaker, official or the public to do, change, fund, understand or know about the issue, including a plain statement of what they want understood (for example "I want to work but it does not make financial sense",  "fund more slots", "it should be treated like roads", "necesitan financiar más cupos"). A description of their own hardship, or of what they did, is NO. Answer with exactly one word: YES or NO.';
  const out = await complete(system, [{ role: 'user', content: theirs }], 5, 'story-ask-check');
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
  // The ask piece is closed once its question was asked and answered, whatever
  // the cheap model check says (it answers "understand", not only "do").
  // Decided in code first: a reply to the ask question that is a request, or a
  // want volunteered anywhere. The model check only runs while the ask has not
  // been asked at all, and never overrules a reply that was not an ask.
  const askQs = askQuestionCount(messages);
  const hasAsk = askAnswered(messages) || tellerGaveAsk(messages) || (askQs === 0 && (await tellerHasAsk(messages, complete)));
  const spanishEarly = campaign.language === 'es' || /[¿¡áéíóúñ]/i.test(messages.filter((m) => m.role === 'user').map((m) => m.content).join(' '));
  // The reply to the ask question was not an ask: ask once more, in other
  // words, if the question budget allows. Then close with no ask.
  if (askQs === 1 && askReplyWasNotAsk(messages) && userTurns <= storyQuestionBudget(messages)) {
    return { reply: spanishEarly ? ASK_AGAIN_ES : ASK_AGAIN_EN, source: 'server', first: null, retries: 0 };
  }
  const system: SystemPrompt = buildStoryInterviewBlocks(campaign, userTurns, words, messages, hasAsk);
  const ask = (sys: SystemPrompt, m: { role: 'user' | 'assistant'; content: string }[]) =>
    complete(systemText(sys), m, GUIDE_MAX_TOKENS, 'story-interview', typeof sys === 'string' ? undefined : sys);
  const spanishNow = campaign.language === 'es' || /[¿¡áéíóúñ]/i.test(messages.filter((m) => m.role === 'user').map((m) => m.content).join(' '));

  // A reply is never empty or punctuation only: ask again once, then fall
  // back to the model's own text with just the leaked count sentence removed.
  let rawText = await ask(system, msgs);
  let text = clean(rawText);
  let retries = 0;
  if (text === null) {
    retries++;
    rawText = await ask(system, msgs);
    text = clean(rawText);
  }
  if (text === null) text = deDash(rawText).trim() || (spanishNow ? ASK_ES : ASK_EN);
  const first = text;

  // The closing sentence has to be earned. Retry with what was already asked
  // and said, twice at most.
  const maxRetries = words < storyMinWords(messages) ? 3 : 2;
  for (let i = 0; i < maxRetries && CLOSING_RE.test(text) && !storyClosingAllowed(messages, hasAsk); i++) {
    retries++;
    const again = clean(await ask(appendToSystem(system, storyRetryDirective(messages, hasAsk)), msgs));
    if (again) text = again;
  }
  if (CLOSING_RE.test(text) && !storyClosingAllowed(messages, hasAsk)) {
    if (storyClosingAllowed(messages, hasAsk, true)) {
      // 40+ words with the ask in hand: the closing stands. The 8-question
      // budget is a ceiling, not a quota.
    } else {
      // Under the minimum and the model still wants to close: the reply is a
      // question, never "not enough yet" while questions are left. The ask if
      // it is missing, else an open one the guide has not asked, and never a
      // question they declined.
      const asked = new Set([...messages.filter((m) => m.role === 'assistant').map((m) => m.content.trim()), ...declinedQuestions(messages)]);
      const options = [...(!hasAsk && !askDeclined(messages) ? [spanishNow ? ASK_ES : ASK_EN] : []), spanishNow ? ELSE_ES : ELSE_EN];
      const pick = options.find((q) => !asked.has(q));
      text = pick ?? (spanishNow ? NEED_MORE_ES : NEED_MORE_EN);
    }
  }

  // One question, exactly. Two questions or two joined in a sentence: ask the
  // model again once, then keep only the first.
  if (!CLOSING_RE.test(text) && askedMoreThanOne(text)) {
    retries++;
    const again = clean(await ask(appendToSystem(system, STORY_ONE_QUESTION_DIRECTIVE), msgs));
    text = again && !askedMoreThanOne(again) ? again : firstQuestionOnly(again ?? text);
  }

  // Never a repeat of an earlier guide message, never an interviewer-style or
  // presupposing opener. One retry listing what was already asked; if it is
  // still wrong, the closing sentence when there is enough to draft from and
  // the ask is in hand, otherwise a question for a piece not yet asked.
  if (!CLOSING_RE.test(text)) {
    const repeat = isRepeatQuestion(text, messages);
    const banned = bannedQuestionShape(text, messages);
    if (repeat || banned) {
      retries++;
      const again = clean(await ask(appendToSystem(system, questionRetryDirective(messages, { repeat, banned })), msgs));
      const againOne = again && !CLOSING_RE.test(again) && askedMoreThanOne(again) ? firstQuestionOnly(again) : again;
      if (againOne) text = againOne;
      // The first follow-up still asks about an event after the retry: use a
      // plain countable question the code builds from what is missing.
      if (!CLOSING_RE.test(text) && vagueFirstFollowup(text, messages)) {
        const concrete = nextConcreteQuestion(messages, spanishNow);
        if (concrete) text = concrete;
      }
      if (!CLOSING_RE.test(text) && isRepeatQuestion(text, messages)) {
        const enough = tellerWordCount(messages) >= storyMinWords(messages);
        if (enough && (hasAsk || askDeclined(messages))) {
          text = spanishNow ? CLOSING_ES : CLOSING_EN;
        } else {
          const asked = earlierGuideQuestions(messages);
          const options = [...(!hasAsk && !askDeclined(messages) ? [spanishNow ? ASK_ES : ASK_EN] : []), spanishNow ? ELSE_ES : ELSE_EN];
          const pick = options.find((q) => !asked.some((a) => sameQuestion(q, a)));
          text = pick ?? (enough ? (spanishNow ? CLOSING_ES : CLOSING_EN) : spanishNow ? NEED_MORE_ES : NEED_MORE_EN);
        }
      }
    }
  }
  return { reply: text, source: 'model', first: first === text ? null : first, retries };
}
