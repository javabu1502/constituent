/**
 * What kind of answer a person gave a guide question: a decline, a request to
 * just write the letter, or an answer. Pure, en and es. The classifier lives
 * in the shared engine (src/lib/guide-engine/answer.ts); this file keeps the
 * names the story and contact guides and the letter drafting import.
 */
import { classifyAnswer, wordCount, type AnswerClass } from './guide-engine/answer';

export type AnswerKind = AnswerClass;
export { classifyAnswer, wordCount };
