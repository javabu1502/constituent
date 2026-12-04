/**
 * What a guide question was for, and which pieces the transcript has already
 * closed. A piece is closed once its question was asked and the person
 * replied (answered or declined), whatever any later check says.
 */
import { classifyAnswer } from './answer-kind';
import { hasRequest } from './guide-engine/detectors';
import { contentStems, sentences } from './guide-engine/text';

export type QuestionIntent = 'topic' | 'ask' | 'detail' | 'personal';

const TOPIC = /\b(write (to your officials )?about|which issue|what issue|what about .{0,60}(concerns|worries|bothers) you|what specifically|sobre qu[eé] (tema )?(quiere|desea)|qu[eé] (le )?preocupa|qu[eé] espec[ií]fic)/i;
const ASK = /\b(officials?|representatives?|senators?|funcionarios) .{0,30}\b(to do|do about)\b|\bwhat (do|would) you want .{0,40}\b(done|to do)\b|\bhagan sus funcionarios\b|\bqu[eé] (quiere|desea) que hagan\b/i;
const DETAIL = /\b(how (much|long|many|soon)|since when|when did|for how long|what triggered|an amount|a number)\b|\bcu[aá]nt[oa]s?\b|\bdesde cu[aá]ndo\b|\bdato concreto\b|\bcu[aá]nto tiempo\b/i;
const PERSONAL = /\b(qu[eé] le (ha )?(cost[oó]|cambi[oó])|le ha (costado|cambiado)|cost(s|ing)? (you|your|them)|changed? (for|in|about) (you|your)|has .{0,40} cost|meant? for you|has .{0,40} meant|affect(ed|s)? you|affect you|your (own )?(life|family)|for you or|significado para usted|le afecta|le ha afectado|c[oó]mo (le|lo) afecta|sobre su vida)\b/i;

/** The intent of a guide question, or null when it is none of the four. */
export function questionIntent(text: string): QuestionIntent | null {
  if (!/[?¿]/.test(text)) return null;
  if (TOPIC.test(text)) return 'topic';
  if (ASK.test(text)) return 'ask';
  if (DETAIL.test(text)) return 'detail';
  if (PERSONAL.test(text)) return 'personal';
  return null;
}

/** The person's last message is a question put to the guide, not an answer. */
export function isQuestionToGuide(text: string): boolean {
  const t = text.trim().replace(/^(hi|hello|hey|hola|buenas|buenos d[ií]as)\b[\s,.!¡]*/i, '');
  if (!/[?？]\s*$/.test(t) || t.split(/\s+/).length > 25) return false;
  return /^¿?\s*(who|what|where|when|how|why|will|would|can|could|do|does|did|is|are|am|should|which|qui[eé]n|qu[eé]|d[oó]nde|cu[aá]ndo|c[oó]mo|por qu[eé]|puede|ser[aá]|va|vas|hay|es|son)\b/i.test(t);
}

export interface PieceState {
  asked: Set<QuestionIntent>;
  /** Asked, and the person replied with something other than a decline. */
  answered: Set<QuestionIntent>;
  /** Asked, and the person declined. */
  declined: Set<QuestionIntent>;
  /** Asked and replied to either way: never ask it again. */
  closed: Set<QuestionIntent>;
}

/** Pairs each guide question (after the greeting) with the reply that followed. */
export function pieceState(messages: ReadonlyArray<{ role: string; content: string }>): PieceState {
  const st: PieceState = { asked: new Set(), answered: new Set(), declined: new Set(), closed: new Set() };
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    const intent = questionIntent(m.content);
    if (!intent) continue;
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    // They put a question back ("who will this go to?"): the piece is still open, so it can be asked again.
    if (reply && isQuestionToGuide(reply.content)) continue;
    st.asked.add(intent);
    if (!reply) continue;
    st.closed.add(intent);
    if (classifyAnswer(reply.content) === 'decline') st.declined.add(intent);
    else st.answered.add(intent);
  }
  return st;
}

export { hasRequest };

/** Words that make a request empty when nothing else is in it: "they need to fix this now" asks for nothing a letter can carry. */
const EMPTY_REQUEST = new Set(['need', 'fix', 'now', 'someth', 'anyth', 'everyth', 'help', 'make', 'sure', 'thing', 'stop', 'done', 'pleas', 'want', 'better', 'chang', 'someone', 'anyone', 'work', 'right', 'soon', 'asap', 'urgent']);

/** The sentence asks for something a letter can carry: a request with a noun of its own, not "fix this now". */
export function isConcreteRequest(sentence: string): boolean {
  return (hasRequest(sentence) || /\b(needs?|have|has) to\b/i.test(sentence)) && contentStems(sentence).some((w) => !EMPTY_REQUEST.has(w));
}

/** Some sentence of their words is a concrete request. */
export function hasConcreteRequest(text: string): boolean {
  return sentences(text).some(isConcreteRequest);
}

/**
 * Words that say what a situation has cost or changed for them. Needed alongside the check's own "stake"
 * flag: a fee they paid or a number of calls they made is effort, not a stake, and the cheap check
 * sometimes counts it.
 */
const STAKE_WORDS = /\b(can'?t|cannot|can not|could not|couldn'?t|unable|lost|lose|losing|missed|afford|worr(y|ied|ies|ying)|scared|afraid|fear\w*|hurt\w*|pain\w*|sick|ill|behind on|skip\w*|ration\w*|stress\w*|struggl\w+|forced|had to|have to|no longer|stopped|danger\w*|unsafe|risk\w*|suffer\w*|go without|going without|hungry|evict\w*|homeless|debt|owe|laid off|fired|bottomed|collapsed|turned away|expires?|no puedo|no podemos|no alcanz\w+|perd\w+|me duele|tengo que|tuvimos que|miedo|preocup\w+)\b/i;

/** Their words show a stake: the check says so and a consequence word backs it, or they wrote at length with numbers. */
export function stakeEvident(text: string, stake: boolean | undefined, specific: boolean | undefined, longestMessageWords = 0): boolean {
  if (!stake) return false;
  return STAKE_WORDS.test(text) || (longestMessageWords >= 45 && Boolean(specific));
}

const FIRST_PERSON_SITUATION = /\b(my|mine|our|mi|mis|nuestr[oa]s?)\b|\b(i|we) (am|was|were|have|had|lost|pay|paid|work|worked|live|lived|can'?t|cannot|struggle|got|had to|need to)\b|\b(no puedo|no podemos|pago|pagamos|tengo|tenemos|vivo|trabajo|perd[ií])\b|\bme (preocupa|afecta)\b/i;

/** The person's own words state something about their own situation (not just a wish). */
export function hasFirstPersonSituation(text: string): boolean {
  return FIRST_PERSON_SITUATION.test(text);
}

/** The fixed lines the server sends when nothing but "just write it" has come in. */
export const SAY_LINES = {
  en: {
    topic_question: 'What do you want to write to your officials about?',
    few_words: 'A few words about the topic is all I need.',
    final: 'When you are ready, type what you would like to write about.',
  },
  es: {
    topic_question: '¿Sobre qué quiere escribirles a sus funcionarios?',
    few_words: 'Con unas pocas palabras sobre el tema basta.',
    final: 'Cuando quiera, escriba sobre qué le gustaría escribir.',
  },
} as const;

/** How many times each fixed line has already been sent. */
export function saySent(messages: ReadonlyArray<{ role: string; content: string }>) {
  const count = (k: 'topic_question' | 'few_words' | 'final') =>
    messages.filter((m) => m.role === 'assistant' && (m.content === SAY_LINES.en[k] || m.content === SAY_LINES.es[k])).length;
  return { topic_question: count('topic_question'), few_words: count('few_words'), final: count('final') };
}

/** The next fixed line, or null (send nothing) once the last has been repeated once. */
export function nextSayLine(messages: ReadonlyArray<{ role: string; content: string }>): 'topic_question' | 'few_words' | 'final' | null {
  const s = saySent(messages);
  if (s.topic_question === 0) return 'topic_question';
  if (s.few_words === 0) return 'few_words';
  if (s.final < 2) return 'final';
  return null;
}
