/**
 * What a guide question was for, and which pieces the transcript has already
 * closed. A piece is closed once its question was asked and the person
 * replied (answered or declined), whatever any later check says.
 */
import { classifyAnswer } from './answer-kind';

export type QuestionIntent = 'topic' | 'ask' | 'detail' | 'personal';

const TOPIC = /\b(write (to your officials )?about|which issue|what issue|what about .{0,60}(concerns|worries|bothers) you|what specifically|sobre qu[eé] (tema )?(quiere|desea)|qu[eé] (le )?preocupa|qu[eé] espec[ií]fic)/i;
const ASK = /\b(officials?|representatives?|senators?|funcionarios) .{0,30}\b(to do|do about)\b|\bwhat (do|would) you want .{0,40}\b(done|to do)\b|\bhagan sus funcionarios\b|\bqu[eé] (quiere|desea) que hagan\b/i;
const DETAIL = /\b(how (much|long|many|soon)|since when|when did|for how long|what triggered|an amount|a number)\b|\bcu[aá]nt[oa]s?\b|\bdesde cu[aá]ndo\b|\bdato concreto\b|\bcu[aá]nto tiempo\b/i;
const PERSONAL = /\b(meant? for you|has .{0,40} meant|affect(ed|s)? you|affect you|your (own )?(life|family)|for you or|significado para usted|le afecta|le ha afectado|c[oó]mo (le|lo) afecta|sobre su vida)\b/i;

/** The intent of a guide question, or null when it is none of the four. */
export function questionIntent(text: string): QuestionIntent | null {
  if (!/[?¿]/.test(text)) return null;
  if (TOPIC.test(text)) return 'topic';
  if (ASK.test(text)) return 'ask';
  if (DETAIL.test(text)) return 'detail';
  if (PERSONAL.test(text)) return 'personal';
  return null;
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
    st.asked.add(intent);
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    if (!reply) continue;
    st.closed.add(intent);
    if (classifyAnswer(reply.content) === 'decline') st.declined.add(intent);
    else st.answered.add(intent);
  }
  return st;
}

const REQUEST = /\b(i|we) (want|need|would like|wish|ask)\b|\b(want|wants|wanted) (them|you|my|our|the|a|an|officials?|senators?|representatives?|laws?)\b|\bshould\b|\bmust\b|\bplease\b|\b(pass|stop|cap|capp?ing|limit|fund|vote|support|oppose|fix|ban|require|repeal|protect|lower|reduce|expand|end)\b.{0,40}\b(law|laws|bill|rent|price|prices|funding|budget|rules?|it|them|this|that|increase|increases)\b|\b(quiero|queremos|necesito|necesitamos|pido|pedimos|exijo)\b|\b(deben|deber[ií]a|deber[ií]an|apoy(e|en)|aprueb(e|en)|limit(e|en)|detenga|detengan|arregl(e|en)|prohib(a|an))\b/i;

/** The person's own words hold a request (a literal check, not the model's say-so). */
export function hasRequest(text: string): boolean {
  return REQUEST.test(text);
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
