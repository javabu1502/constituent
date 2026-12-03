/**
 * Checks a model reply from the campaign guide before the person sees it.
 *  - The hand-off sentence only when the transcript supports it.
 *  - No filler opener ("I understand.", "Gracias por ..."): stripped when a
 *    question follows it, otherwise the reply is retried.
 *  - No near-repeat of an earlier question: retried once, then the guide
 *    hands off instead of asking it a third way.
 * A model that closes early is asked once more, then answered with a
 * question tied to the policy by name.
 */
import {
  CAMPAIGN_GUIDE_HANDOFF,
  campaignGuideFallbackQuestion,
  campaignGuideFixedHandoff,
} from './campaign-interview-prompt';
import { campaignQuestionKind, type NextQuestion } from './campaign-guide-state';

export const NO_HANDOFF_YET =
  'Your last reply was the hand-off sentence, which is not allowed yet. Reply with exactly one question instead, tied to what they just said, with no hand-off sentence.';
export const NO_FILLER =
  'Your last reply began with a lead-in such as "I understand" or "Thank you". Begin with the question word itself.';
export const NO_REPEAT =
  'Your last reply repeated an earlier question in other words. Ask about something different, or if nothing is left to ask, ask what they want their officials to understand.';

const FILLER = /^\s*(i understand|i hear you|i hear|i see|thank you|thanks|got it|that makes sense|that'?s (powerful|helpful|important)|you'?ve given me|entiendo|comprendo|gracias|claro|ya veo)\b/i;

/** Drops a leading filler sentence when a question follows it; else returns null. */
export function stripFiller(text: string): string | null {
  if (!FILLER.test(text)) return text;
  const m = text.match(/^[^.!?]*[.!]\s+([\s\S]*\?)\s*$/);
  return m && !FILLER.test(m[1]) ? m[1].trim() : null;
}

const STOP = new Set('a an the and or of to in on for with at by from is are was were be do does did would could should it its this that you your yours they their them we our i my me have has had what how why when where who which about any as if so than then there here also can will skip omitirlo puede'.split(' '));

function tokens(s: string, skip: Set<string>): Set<string> {
  return new Set(
    s.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/)
      .filter((w) => !STOP.has(w))
      .map((w) => w.replace(/(ing|ed|es|s)$/, ''))
      .filter((w) => w.length > 2 && !skip.has(w)),
  );
}

/** Normalised token overlap, with the policy's own words left out. */
export function isNearRepeat(question: string, earlier: string[], subject: string, mode: 'jaccard' | 'overlap' = 'jaccard'): boolean {
  const skip = tokens(subject, new Set());
  const q = tokens(question, skip);
  if (q.size < 2) return false;
  return earlier.some((e) => {
    const t = tokens(e, skip);
    if (t.size < 2) return false;
    let shared = 0;
    for (const w of q) if (t.has(w)) shared++;
    // 'overlap' also catches the same question in a shorter or longer frame.
    return mode === 'overlap'
      ? shared >= 2 && shared / Math.min(q.size, t.size) >= 0.5
      : shared / (q.size + t.size - shared) >= 0.5;
  });
}

export const NO_TITLE =
  'Your last reply contained an official bill title or a BDR number. Name the policy only by the phrase you were given, or leave it out when the question is about their own detail.';
export const NO_WRONG_PIECE =
  'Your last reply asked for the wrong thing. Ask only the piece named under THIS REPLY.';
export const NO_COMPOUND =
  'Your last reply asked two things or ran past one sentence. Ask exactly one question in one sentence.';
export const NO_ABSTRACT =
  'Your last reply was abstract. Ask for something concrete they could know: what they saw, what someone told them, how often, how long, what it costs, what is different now.';

const ABSTRACT = /\b(what does (this|it|that) mean to you|why does (this|it) matter|matters? to you personally|make(s)? a difference|would (this|it|the bill) (help|benefit)|how (does|do) you feel)\b/i;

/** True when the question repeats an earlier one: same piece and target, or a near-repeat in wording. */
export function repeatsEarlierQuestion(question: string, earlier: string[], subject: string): boolean {
  const kind = campaignQuestionKind(question);
  if (kind) {
    return earlier.some((e) => {
      const k = campaignQuestionKind(e);
      return !!k && k.piece === kind.piece && (kind.piece !== 'detail' || k.target === kind.target);
    });
  }
  return isNearRepeat(question, earlier, subject);
}

export async function guardedGuideReply(opts: {
  /** Whether the hand-off sentence is allowed in this reply. */
  handoffAllowed: boolean;
  subject: string;
  language: 'en' | 'es';
  /** The guide's earlier questions, to catch a repeat. */
  earlier?: string[];
  /** The piece the code says is due. When given, a reply that fails twice is replaced by a templated question for it. */
  next?: NextQuestion | null;
  /** The person's own turns, for the templated question's relation ("your father"). */
  ownTurns?: string[];
  /** Text a reply may not contain: the long bill title, the BDR number. */
  forbidden?: RegExp[];
  /** Asks the model; the argument is an extra instruction for a retry. */
  call: (extra?: string) => Promise<string>;
}): Promise<string> {
  const { handoffAllowed, subject, language, call, earlier = [], next, ownTurns = [], forbidden = [] } = opts;
  const problem = (raw: string): { text: string; fix: string | null } => {
    const stripped = stripFiller(raw.trim());
    if (stripped === null) return { text: raw.trim(), fix: NO_FILLER };
    if (CAMPAIGN_GUIDE_HANDOFF.test(stripped)) return { text: stripped, fix: handoffAllowed ? null : NO_HANDOFF_YET };
    if (forbidden.some((r) => r.test(stripped))) return { text: stripped, fix: NO_TITLE };
    if (next !== undefined) {
      if ((stripped.match(/\?/g) ?? []).length !== 1 || /[.!]\s+\S/.test(stripped.replace(/\b(Mr|Mrs|Dr|St)\./g, ''))) return { text: stripped, fix: NO_COMPOUND };
      if (ABSTRACT.test(stripped)) return { text: stripped, fix: NO_ABSTRACT };
      const kind = campaignQuestionKind(stripped);
      if (next && kind && kind.piece !== next.piece) return { text: stripped, fix: NO_WRONG_PIECE };
    }
    if (repeatsEarlierQuestion(stripped, earlier, subject)) return { text: stripped, fix: NO_REPEAT };
    return { text: stripped, fix: null };
  };
  const first = problem(await call());
  if (!first.fix) return first.text;
  const second = problem(await call(first.fix));
  if (!second.fix) return second.text;
  // Still wrong after one retry. With the due piece known, the server asks it itself.
  if (next) return campaignGuideFallbackQuestion(subject, language, next, ownTurns);
  if (next === null) return campaignGuideFixedHandoff(language);
  if (second.fix === NO_HANDOFF_YET) return campaignGuideFallbackQuestion(subject, language);
  if (second.fix === NO_REPEAT) return campaignGuideFixedHandoff(language);
  return stripFiller(second.text) ?? campaignGuideFallbackQuestion(subject, language);
}
