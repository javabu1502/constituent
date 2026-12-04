/**
 * The optional acknowledgement: at most once per conversation, only after a
 * personal disclosure, a short plain clause before the question that repeats
 * the person's own fact back ("Two years, on Social Security."). The model may
 * write it; code validates it, and anything that fails is dropped so the reply
 * is just the question. The clause may hold only words from their last answer
 * plus function words, no evaluation or sympathy word, and the reply still has
 * exactly one question.
 */
import { lastQuestionPrefix } from './state';
import { discloses, hasFirstPersonSituation, hasRelation, hasSpecifics } from './detectors';
import { numbersIn } from './specifics';
import { contentStems, sentences, wordCount } from './text';
import type { GuideDef, Msg, State } from './types';

export const ACK_MAX_WORDS = 8;

const EVALUATIVE =
  /\b(sorry|sad|terrible|awful|hard|tough|difficult|brave|great|good|wonderful|amazing|powerful|important|heartbreaking|unfortunate|devastating|incredible|strong|hear|understand|appreciate|thank|thanks|glad|happy|lovely|wow|really|so much|lo siento|triste|terrible|dif[ií]cil|valiente|gracias|entiendo|importante|incre[ií]ble)\b/i;

/** Whether this conversation may carry an acknowledgement on this turn. */
export function ackAllowed(def: GuideDef, state: State, messages: ReadonlyArray<Msg>): boolean {
  if (!def.ack) return false;
  const last = state.lastAnswer;
  if (!last) return false;
  const disclosure = discloses(last) || (hasFirstPersonSituation(last) && (hasSpecifics(last) || hasRelation(last)));
  if (!disclosure) return false;
  // Once: no earlier guide line already had a statement before its question.
  const lastRe = lastQuestionPrefix(def);
  const used = messages.some((m, i) => m.role === 'assistant' && i > 0 && sentences(lastRe ? m.content.replace(lastRe, '') : m.content).length > 1 && /[?¿]/.test(m.content) && !def.handoffPattern.test(m.content) && !def.redirectPattern.test(m.content));
  return !used;
}

/** The clause in front of a question, when the reply is exactly one statement then one question. */
export function splitClause(text: string): { clause: string; question: string } | null {
  const parts = sentences(text);
  if (parts.length !== 2 || /[?¿]/.test(parts[0]) || !/[?¿]/.test(parts[1])) return null;
  return { clause: parts[0], question: parts[1] };
}

/** Code validation of the clause against their last answer. */
export function validAck(clause: string, lastAnswer: string): boolean {
  const c = clause.trim();
  if (!c || wordCount(c) > ACK_MAX_WORDS || /[?!¿¡:;—–]/.test(c) || EVALUATIVE.test(c)) return false;
  const theirs = new Set(contentStems(lastAnswer));
  if (contentStems(c).some((w) => !theirs.has(w))) return false;
  const said = numbersIn(lastAnswer);
  for (const n of numbersIn(c)) if (!said.has(n)) return false;
  return contentStems(c).length > 0 || numbersIn(c).size > 0;
}
