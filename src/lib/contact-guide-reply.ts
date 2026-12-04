/**
 * Checks a /contact guide reply that is meant to be a question, before the
 * person sees it: no hand-off JSON, no filler opener, no near-repeat of an
 * earlier question. Retried once; if it still fails the answer is null and the server hands
 * off. There is no stock question.
 */
import { isNearRepeat } from './guide-engine/validate';
import { questionIntent, SAY_LINES, type QuestionIntent } from './guide-questions';
import { cleanQuestionText, fixedAskQuestion, questionFault, NOT_A_REWORD, repairQuestion, rewordWorse, type Lang, type QuestionFault } from './contact-guide-guards';

/** The greeting already told them they can skip anything, so no question repeats it. */
export function stripSkipSuffix(text: string): string {
  return text.replace(/\s*(You can skip (this|it)\.?|Puede omitirlo\.?|Puede saltarlo\.?)\s*$/i, '').trim();
}

/**
 * A question for this intent was already asked, or it is a near-repeat in
 * wording. Same intent class counts as the same question, whatever the
 * pronouns or topic phrase.
 */
export function repeatsEarlier(question: string, earlier: string[]): boolean {
  const intent = questionIntent(question);
  if (intent) return earlier.some((e) => questionIntent(e) === intent);
  // A question of no known kind is compared by wording.
  return isNearRepeat(question, earlier.map(stripSkipSuffix), '', 'overlap');
}

/** Two questions in one: two question marks, or a second clause opened by "and what/how". */
export function isCompound(text: string): boolean {
  return (text.match(/\?/g) ?? []).length >= 2 || /,\s*(and|y)\s+(what|how|which|who|when|where|qu[eé]|c[oó]mo|cu[aá]l)\b/i.test(text);
}

/** Dashes of any kind become a comma, as a last resort in guide text. */
export function stripDashes(text: string): string {
  return text.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ');
}

/** The simpler third call for a question still answerable with yes or no (or a choice) after the retry. */
export const SIMPLE_QUESTION_INSTRUCTION =
  'Two earlier replies were rejected because they could be answered with yes or no, or offered a choice. Write one easy, open question that begins with "how" or "what", built on the situation they described. One short sentence. The only "or" allowed is in "you or people you know". Nothing that can be answered yes or no, nothing that takes for granted something they did not say. Keep the same output format as before.';

const SHAPE_CODES = new Set(['yes_no', 'either_or']);

export interface GuardTrace {
  stage: 'first' | 'retry';
  text: string;
  /** The rule the line broke and the exact words, or null when it passed. */
  fault: { code: string; quoted: string } | null;
}

export async function guardedContactQuestion(opts: {
  /** The guide's earlier questions (not the greeting). */
  earlier: string[];
  /** Facts already given, named in the retry. */
  facts?: string[];
  call: (extra?: string) => Promise<string>;
  /** The kind of question the code says is due; any other known kind is retried. */
  expect?: QuestionIntent | null;
  /** True when the person's words already answer this question. */
  isAnswered?: (question: string) => Promise<boolean>;
  /** Their own turns, for the stated-fact check. */
  ownTurns?: string[];
  /** The language of their latest message. */
  lang?: Lang;
  questionBack?: boolean;
  ackSentence?: boolean;
  /** True for the issue and ask questions, which have a fixed line: a style fault left after the retry gives that line instead of the model's. Stake and detail questions send the better wording. */
  styleFallsBack?: boolean;
  /** Reads the model's reply as a question and the act of theirs it assumes (the stake question's {question, assumes} form). Absent means the reply is the question. */
  parse?: (raw: string) => { text: string; assumes: string | null };
  /** Receives every line tried and what failed it. */
  trace?: GuardTrace[];
}): Promise<string | null | { answered: string }> {
  const { earlier, call, facts = [], isAnswered, expect = null, ownTurns = [], lang = 'en', questionBack, ackSentence, trace, styleFallsBack, parse } = opts;
  const qctx = { earlier: earlier.map(stripSkipSuffix), expect, ownTurns, lang, facts, questionBack, ackSentence, onNote: (n: string) => trace?.push({ stage: 'first', text: n, fault: null }) } as const;
  type Checked = { text: string; fault: QuestionFault | null; fix: string | null };
  const check = (raw: string, stage: 'first' | 'retry'): Checked => {
    const parsed = parse ? parse(raw) : { text: raw, assumes: null };
    const cleaned = cleanQuestionText(parsed.text);
    // An acknowledgement or answer sentence and the question are joined with a space, never dropped for being two paragraphs.
    let text = ackSentence || questionBack ? cleaned.text.replace(/\s*\n+\s*/g, ' ') : cleaned.text;
    let fault: QuestionFault | null = parsed.assumes ? { code: 'assumes', severity: 'hard', quoted: parsed.assumes, fix: `Your question takes for granted something they never said (${parsed.assumes}). Ask openly how this affects them or people they know, without asserting any act or experience of theirs.` } : cleaned.fix ? { code: 'filler', severity: 'style', quoted: raw.trim().slice(0, 60), fix: cleaned.fix } : questionFault(text, qctx);
    if (fault) trace?.push({ stage, text, fault: { code: fault.code, quoted: fault.quoted } });
    // A style fault is repaired in code when it can be.
    if (fault && fault.severity === 'style') {
      const repaired = repairQuestion(text, qctx);
      if (repaired !== text) {
        const again = questionFault(repaired, qctx);
        if (!again || again.severity === 'style') { text = repaired; fault = again; trace?.push({ stage, text, fault: again ? { code: again.code, quoted: again.quoted } : null }); }
      }
    } else if (!fault) trace?.push({ stage, text, fault: null });
    // A reply that is still not a question after repair is unusable.
    if (fault?.code === 'one_question') fault = { ...fault, severity: 'hard' };
    return { text, fault, fix: fault ? `${fault.fix} The failing words were: "${fault.quoted}".` : null };
  };
  // A question whose answer is already in the transcript is discarded, not sent.
  const settle = async (r: Checked) => (isAnswered && (await isAnswered(r.text)) ? { answered: r.text } : r.text);
  const first = check(await call(), 'first');
  if (!first.fault) return settle(first);
  // A style retry asks for the same question reworded; a hard fault asks for a different question.
  const shape = SHAPE_CODES.has(first.fault.code);
  const retryNote = shape && first.text.includes('?')
    ? `Your last reply was: "${first.text}". It can be answered with yes or no, or it offers a choice. Write the same question again in open form: begin with "how" or "what", keep the same subject, keep "you or people you know" if it was there, and make it no longer than before.`
    : first.fault.severity === 'style' && first.text.includes('?') && !NOT_A_REWORD.has(first.fault.code)
    ? `Your last reply was: "${first.text}". It had this fault: ${first.fix} Write the same question again, reworded to fix that: same subject, no longer than before.`
    : first.fix ?? undefined;
  const second = check(await call(retryNote), 'retry');
  // A reworded style retry that got worse (a grammar slip, much longer, another subject) is not used: the first wording goes out.
  if (first.fault.severity === 'style' && !NOT_A_REWORD.has(first.fault.code)) {
    const worse = !second.fault || second.fault.severity === 'style' ? rewordWorse(first.text, second.text) : 'hard fault';
    if (worse) {
      trace?.push({ stage: 'retry', text: `retry not used (${worse}): "${second.text}"`, fault: null });
      if (shape) {
        const third = check(await call(SIMPLE_QUESTION_INSTRUCTION), 'retry');
        if (!third.fault) return settle(third);
      }
      return styleFallsBack ? null : settle(first);
    }
  }
  // Still a yes/no or a choice after the retry: the simpler third call, sent if it is clean.
  if (shape && second.fault && SHAPE_CODES.has(second.fault.code)) {
    const third = check(await call(SIMPLE_QUESTION_INSTRUCTION), 'retry');
    if (!third.fault) return settle(third);
  }
  if (!second.fault) return settle(second);
  // A style fault never causes a hand-off: send the better wording. Only two hard faults give up.
  if (styleFallsBack) return null;
  if (second.fault.severity === 'style') return settle(second);
  if (first.fault.severity === 'style') return settle(first);
  return null;
}

/** The fixed lines used when the model's own wording failed twice: a topic question or the ask question. Never a personal or detail question. */
export function templatedQuestion(missing: 'issue' | 'ask', language: Lang): string {
  return missing === 'issue' ? SAY_LINES[language].topic_question : fixedAskQuestion(language);
}
