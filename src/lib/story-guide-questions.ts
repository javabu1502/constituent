/**
 * What the story guide has already asked, decided in code. A piece of the
 * interview is closed once its question was asked and the storyteller replied
 * with something other than a decline, whatever any model check says. The
 * server never sends a guide message that repeats an earlier one, and never
 * sends an interviewer-style opener that presupposes what the teller did not say.
 */
import { classifyAnswer, ASK_QUESTION_RE } from './copy/storyteller';
import { isAskReply, askQuestionCount, tellerGaveAsk } from './story-ask';

type Msgs = ReadonlyArray<{ role: string; content: string }>;

/** True when a guide question is the one that asks what they want a
 *  decision-maker to understand or do. */
export function isAskQuestion(text: string): boolean {
  return /[?？]/.test(text) && ASK_QUESTION_RE.test(text);
}

/** The ask piece is closed: the ask question was asked and the reply is an
 *  ask (a request, or a statement of what they want understood), they gave one
 *  anywhere, or the question was asked twice (the second time in other words).
 *  A reply that is not an ask ("We still have the room, cribs and all") does
 *  not close it the first time. */
export function askAnswered(messages: Msgs): boolean {
  if (askQuestionCount(messages) >= 2 && messages.some((m, i) => i > 0 && m.role === 'user' && classifyAnswer(m.content) !== 'decline')) {
    // Asked twice: the second reply, whatever it was, ends the asking.
    const asks = messages.map((m, i) => ({ m, i })).filter(({ m, i }) => i > 0 && m.role === 'assistant' && isAskQuestion(m.content));
    const second = asks[1];
    if (messages.slice(second.i + 1).some((x) => x.role === 'user')) return true;
  }
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant' || !isAskQuestion(m.content)) continue;
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    if (reply && classifyAnswer(reply.content) !== 'decline' && isAskReply(reply.content)) return true;
  }
  return tellerGaveAsk(messages);
}

const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Guide questions already sent, after the greeting. */
export function earlierGuideQuestions(messages: Msgs): string[] {
  return messages.filter((m, i) => i > 0 && m.role === 'assistant' && /[?？]/.test(m.content)).map((m) => m.content.trim());
}

/** The same question, or close to it: identical once normalised, or the same
 *  intent class (the ask), or nearly the same words. */
export function sameQuestion(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (isAskQuestion(a) && isAskQuestion(b)) return true;
  const sx = new Set(x.split(' '));
  const sy = new Set(y.split(' '));
  let both = 0;
  sx.forEach((w) => sy.has(w) && both++);
  return both / (sx.size + sy.size - both) >= 0.75;
}

/** True when the reply repeats any earlier guide question. */
export function isRepeatQuestion(reply: string, messages: Msgs): boolean {
  if (!/[?？]/.test(reply)) return false;
  return earlierGuideQuestions(messages).some((q) => sameQuestion(reply, q));
}

const BANNED_OPENER_RE =
  /^\W*(walk me through|walk us through|talk me through|take me through|tell me more|can you tell me more|could you tell me more|tell us more|help me understand|what happened that (led|made|got|caused)|what led you to (think|feel|say|consider)|when did you (first )?(realize|realise|notice|decide|know)|what was it like when you|c[oó]mo se sinti[oó] cuando|cu[eé]nteme m[aá]s|d[ií]game m[aá]s|cu[aá]ndo se dio cuenta)/i;
// "What has this meant for you", "what does it mean for", "what would it mean if", in every form.
const MEANT_RE =
  /\bwhat\s+(?:has|have|had|does|do|did|would|will|could|might|is)\s+(?!you\s+mean\b)[^?.!]{0,50}?\bmean(?:t|s|ing)?\b|\bwhat\s+would\s+it\s+mean\b|\bwhat(?:'s| is)\s+(?:it|that|this)\s+(?:meant|mean)\b|\bqu[eé]\s+(?:ha|han|has|hab[ií]a|habr[ií]a)\s+(?:significado|supuesto)\b|\bqu[eé]\s+(?:significa|signific[oó]|significar[ií]a|significan|implica|implicar[ií]a|implic[oó])\b|\bqu[eé]\s+(?:cree|piensa)\s+que\s+significar/i;
const REALIZE_RE = /\bfeel that way\b|\b(become|became|becomes) clear\b|\bdid you (first )?(realize|realise|notice)\b|\bse dio cuenta\b/i;
const STANDS_OUT_RE = /\bis there (a|one) (time|moment|day)\b.{0,40}\b(stands?|stood) out\b|\balg[uú]n (momento|d[ií]a) que (le )?(destaque|recuerde)\b/i;

// Phrasings that presuppose an event and are hard to answer. Banned in the first
// follow-up, which must ask for one countable or nameable thing instead.
const VAGUE_FIRST_RE =
  /\bwhat happened\b|\ba (particular |specific |certain )?(time|moment)\b|\bmade you\b|\bshow(ed|s)? you\b|\brealiz|\brealis|\bqu[eé] pas[oó]\b|\bse dio cuenta\b|\bqu[eé] le hizo\b/i;

/** True when no guide question has been asked yet after the greeting, so the
 *  next reply is the first follow-up. */
export function isFirstFollowup(messages: Msgs): boolean {
  return earlierGuideQuestions(messages).length === 0;
}

/** A first follow-up that asks about an event, a time, or what made them see
 *  something, instead of one concrete thing they just said. */
export function vagueFirstFollowup(reply: string, messages: Msgs): boolean {
  return isFirstFollowup(messages) && VAGUE_FIRST_RE.test(reply);
}

/** An interviewer-style opener or a presupposing clause the guide must not use.
 *  "Is there a time that stands out" is only banned when the teller's first
 *  answer already described their situation (10 or more words). The first
 *  follow-up also may not ask "what happened", "a time", "made you",
 *  "showed you" or "realize". */
export function bannedQuestionShape(reply: string, messages: Msgs): boolean {
  if (BANNED_OPENER_RE.test(reply) || MEANT_RE.test(reply) || REALIZE_RE.test(reply) || vagueFirstFollowup(reply, messages)) return true;
  if (STANDS_OUT_RE.test(reply)) {
    const first = messages.find((m) => m.role === 'user')?.content ?? '';
    return first.split(/\s+/).filter(Boolean).length >= 10;
  }
  return false;
}

/** Appended for one retry when the reply repeated a question or used a banned shape. */
export function questionRetryDirective(messages: Msgs, why: { repeat: boolean; banned: boolean }): string {
  const asked = earlierGuideQuestions(messages).map((q) => `- ${q}`);
  const said = messages.filter((m) => m.role === 'user').map((m) => `- ${m.content.trim().replace(/\s+/g, ' ')}`);
  return `\n\n## CORRECTION\n${why.repeat ? 'Your last attempt repeated a question already asked. Never ask any of these again, or anything close to them:\n' + asked.join('\n') + '\n' : ''}${why.banned ? 'Your last attempt used a banned shape ("Walk me through", "Tell me more about", "When did you realize", "Is there a time that stands out", "What happened", "a time", "made you", "showed you", any form of "what has that meant for", "what does it mean for" or "what would it mean if", or a clause about something they did or felt that they did not say). ' : ''}${why.banned && isFirstFollowup(messages) ? 'This is the first follow-up: ask for one concrete, countable or nameable thing about what they just said, answerable in a few words, in wording of your own. ' : ''}Ask one plain, concrete question, one sentence, answerable in a few words, built on their last answer, that mentions nothing they did not say. What they have said:\n${said.join('\n')}`;
}

const hasAny = (t: string, re: RegExp) => re.test(t);

interface ConcreteDetail {
  key: 'cost' | 'often' | 'long' | 'who' | 'work';
  en: string;
  es: string;
  /** True when the teller has not yet said this. */
  missing: (said: string) => boolean;
  /** True when the question may be asked at all (it names only what they said). */
  eligible?: (said: string) => boolean;
}

// Fixed, plain, open questions. Each names nothing the teller did not say.
const CONCRETE_DETAILS: ConcreteDetail[] = [
  { key: 'cost', en: 'About how much does that cost you each month?', es: '¿Aproximadamente cuánto le cuesta eso cada mes?', missing: (s) => !hasAny(s, /\d|\$|\b(hundred|thousand|dollars?|cientos?|mil|d[oó]lares)\b/i) },
  { key: 'often', en: 'How often does that come up?', es: '¿Con qué frecuencia pasa eso?', missing: (s) => !hasAny(s, /\b(every|each|daily|weekly|monthly|always|often|times? a|days? a|a (day|week|month)|per (day|week|month)|cada|diario|siempre|a la semana|al mes)\b/i) },
  { key: 'long', en: 'How long has this been going on?', es: '¿Cuánto tiempo lleva esto?', missing: (s) => !hasAny(s, /\b(years?|months?|weeks?|since|ago|for a while|a\u00f1os?|meses|semanas?|desde)\b/i) },
  { key: 'who', en: 'Who in your household does this affect?', es: '¿A quién de su hogar afecta esto?', missing: (s) => !hasAny(s, /\b(kids?|child|children|son|daughter|baby|husband|wife|partner|family|mom|dad|mother|father|grand\w+|hij[oa]s?|ni[ñn][oa]s?|esposo|esposa|familia)\b/i) },
  { key: 'work', en: 'What has changed at work because of this?', es: '¿Qué ha cambiado en su trabajo por esto?', missing: () => true, eligible: (s) => hasAny(s, /\b(work|working|job|jobs|shift|shifts|hours|boss|manager|employer|trabajo|trabajar|empleo|turno|horas|jefe)\b/i) },
];

/** The next plain detail question the code can build when the model's first
 *  follow-up is vague: the first of cost, how often, how long, who is
 *  affected, what changed at work that the teller has not said and the guide
 *  has not asked. Null when none is left. */
export function nextConcreteQuestion(messages: Msgs, spanish: boolean): string | null {
  const said = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  const asked = earlierGuideQuestions(messages);
  for (const d of CONCRETE_DETAILS) {
    const q = spanish ? d.es : d.en;
    if (!d.missing(said) || (d.eligible && !d.eligible(said))) continue;
    if (asked.some((a) => sameQuestion(q, a))) continue;
    return q;
  }
  return null;
}
