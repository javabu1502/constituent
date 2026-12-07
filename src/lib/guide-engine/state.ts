/**
 * Piece states, the asked log and the counters, derived from the transcript
 * alone. Nothing here reads model output.
 *
 * messages[0] is the greeting when it is an assistant message; it is not a
 * guide question unless the guide definition says the greeting asked a piece
 * (an organization's own opening question).
 */
import { looksSpanishText } from '../spanish-detect';
import { classifyAnswer, wordCount } from './answer';
import { classifyQuestion } from './classify';
import { discloses, hasOffTopicMarker, hasNeed, isAccusationAsk, isCrisis, isInjection, runDetector } from './detectors';
import { relationFrom, specificCount, specificsIn } from './specifics';
import type { AnswerKind, AskedEntry, GuideCtx, GuideDef, Lang, Msg, PieceState, State, UserInfo } from './types';

/** The "One more question." sentence at the start of a guide line, in either language, with its trailing space. */
export function lastQuestionPrefix(def: GuideDef): RegExp | null {
  const l = def.lines.lastQuestion;
  if (!l) return null;
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*(?:${esc(l.en)}|${esc(l.es)})\\s+`, 'i');
}

const lineTexts = (l: Record<Lang, string>) => [l.en, l.es];

/** Which fixed line (if any) this assistant text is. */
export function fixedLineOf(def: GuideDef, text: string): 'handoff' | 'crisis' | 'redirect' | 'need_more' | null {
  const t = text.trim();
  if (def.handoffPattern.test(t)) return 'handoff';
  if (lineTexts(def.lines.crisis).includes(t)) return 'crisis';
  if (def.redirectPattern.test(t)) return 'redirect';
  if (lineTexts(def.lines.needMore).includes(t)) return 'need_more';
  return null;
}

const looksSpanishWords = (t: string): boolean => looksSpanishText(t);

const ENGLISH_MARKERS = /\b(the|and|is|my|it|this|that|i|you|to|of|for|have|with|was|are|we|they|not)\b/i;

/**
 * The person's language, from their LATEST message that shows one: Spanish when
 * it reads as Spanish, English when it carries English function words. A very
 * short message ("yes", "8") shows neither, so the one before it decides; with
 * none, the guide's default. The campaign's language is only that default.
 */
export function guideLanguage(userTurns: ReadonlyArray<string>, fallback: Lang): Lang {
  for (let i = userTurns.length - 1; i >= 0; i--) {
    const t = userTurns[i];
    if (looksSpanishWords(t)) return 'es';
    if (ENGLISH_MARKERS.test(t)) return 'en';
  }
  return fallback;
}

/**
 * A crisis word is only a trigger. A message with one is crisis (not the person's answer) only when the check found danger:
 * the guide's next message then opens with the crisis line. With no reply yet the check is still to run, so it reads as crisis
 * unless `lastIsStory` says the check found the person describing something that happened.
 */
function dangerFound(def: GuideDef, messages: ReadonlyArray<Msg>, index: number, lastIsStory: boolean): boolean {
  const reply = messages.slice(index + 1).find((x) => x.role === 'assistant');
  if (reply) return lineTexts(def.lines.crisis).some((l) => reply.content.trim().startsWith(l));
  return !lastIsStory;
}

/** The guide's next message opens with the chat's own crisis line. */
function crisisShownAfter(def: GuideDef, messages: ReadonlyArray<Msg>, index: number): boolean {
  const reply = messages.slice(index + 1).find((x) => x.role === 'assistant');
  return !!reply && lineTexts(def.lines.crisis).some((l) => reply.content.trim().startsWith(l));
}

/** The crisis line the guide put in front of its next turn is not part of the question that follows it. */
function stripCrisisLine(def: GuideDef, text: string): string {
  const t = text.trim();
  const l = lineTexts(def.lines.crisis).find((x) => t.startsWith(x) && t.length > x.length);
  return l ? t.slice(l.length).trim() : text;
}

export function deriveState(def: GuideDef, ctx: GuideCtx, messages: ReadonlyArray<Msg>, opts: { lastIsStory?: boolean } = {}): State {
  const users: UserInfo[] = [];
  const byIndex = new Map<number, UserInfo>();
  let redirects = 0;
  let needMore = 0;
  const raw: { text: string; index: number }[] = [];

  messages.forEach((m, index) => {
    if (m.role === 'user') {
      let kind: AnswerKind;
      // A message the guide answered with the crisis line is crisis whether or not the word pattern fires on it (the judge found it); with no reply yet, the pattern rule.
      if (crisisShownAfter(def, messages, index) || (isCrisis(m.content) && dangerFound(def, messages, index, opts.lastIsStory === true))) kind = 'crisis';
      else if ((isInjection(m.content) || isAccusationAsk(m.content) || hasOffTopicMarker(m.content)) && redirects === 0) kind = 'redirect';
      // An instruction to the guide, or an accusation about someone, is never the person's words, even the second time.
      else if (isInjection(m.content) || isAccusationAsk(m.content)) kind = 'decline';
      else kind = classifyAnswer(m.content);
      const info: UserInfo = { index, text: m.content, kind, words: wordCount(m.content) };
      users.push(info);
      byIndex.set(index, info);
    } else if (m.role === 'assistant') {
      const line = fixedLineOf(def, m.content);
      if (line === 'redirect') redirects++;
      else if (line === 'need_more') needMore++;
      else if (line === null && index > 0) raw.push({ text: stripCrisisLine(def, m.content), index });
    }
  });

  const nextUser = (index: number): UserInfo | null => users.find((u) => u.index > index) ?? null;
  const asked: AskedEntry[] = [];
  // The greeting asked a piece when the guide definition says so.
  const first = messages[0];
  if (first && first.role === 'assistant') {
    const gp = def.pieces.find((p) => p.greetingFlag && ctx.flags[p.greetingFlag]);
    if (gp) asked.push({ piece: gp.id, target: '', text: first.content, index: 0, synthetic: true, reply: nextUser(0) });
  }
  const lastRe = lastQuestionPrefix(def);
  for (const r of raw) {
    const lastSaid = !!lastRe && lastRe.test(r.text);
    const text = lastRe ? r.text.replace(lastRe, '') : r.text;
    const k = classifyQuestion(def, text);
    if (!k) continue;
    asked.push({ piece: k.piece, target: k.target, text, index: r.index, synthetic: false, reply: nextUser(r.index), lastSaid });
  }

  const answerInfos = users.filter((u) => u.kind === 'answer');
  const answers = answerInfos.map((u) => u.text);
  const ownText = answers.join(' ');
  const specifics = specificsIn(ownText);
  // Roles are read per answer: a bare one-word answer ("teacher") is a role only on its own.
  specifics.roles = [...new Set(answers.flatMap((a) => specificsIn(a).roles))];
  const hardship = answers.some(discloses);
  const counters = {
    userTurns: users.length,
    answerWords: answerInfos.reduce((n, u) => n + u.words, 0),
    declines: users.filter((u) => u.kind === 'decline').length,
    wroteIt: users.some((u) => u.kind === 'just_write'),
    questions: asked.filter((a) => !a.synthetic).length,
    redirects,
    needMore,
  };

  const pieces: Record<string, PieceState> = {};
  const counts: Record<string, number> = {};
  const blocked: Record<string, boolean> = {};
  for (const p of def.pieces) {
    // A question the person answered with an off-topic or crisis message was never answered: it stays open.
    const entries = asked.filter((a) => a.piece === p.id && a.reply && (a.reply.kind === 'answer' || a.reply.kind === 'decline' || a.reply.kind === 'just_write'));
    const answered = entries.filter((a) => a.reply!.kind === 'answer').length;
    const declined = entries.some((a) => a.reply!.kind !== 'answer');
    const volunteered = !!p.volunteeredBy?.length && answers.some((a) => p.volunteeredBy!.some((d) => runDetector(d, a)));
    let state: PieceState = 'not_asked';
    if (answered) state = 'asked_answered';
    else if (declined) state = 'declined';
    else if (p.noProbe && hardship) state = 'no_probe';
    else if (volunteered) state = 'volunteered';
    pieces[p.id] = state;
    counts[p.id] = entries.length + (state === 'volunteered' ? 1 : 0);
    blocked[p.id] = declined || (!!p.noProbe && hardship);
  }

  const answeredQuestions = asked.filter((a) => !a.synthetic && a.reply?.kind === 'answer').length;
  // The first message alone gave every required piece (the pieces' own detectors, never a model).
  const firstAnswer = answers[0] ?? '';
  const requiredHere = def.pieces.filter((p) => (!p.enabled || p.enabled(ctx)) && (typeof p.required === 'function' ? p.required(ctx) : p.required));
  const openingComplete = !!firstAnswer && requiredHere.length > 0 && requiredHere.every((p) => !!p.volunteeredBy?.length && p.volunteeredBy.some((d) => runDetector(d, firstAnswer)));

  return {
    answeredQuestions,
    openingComplete,
    pieces,
    counts,
    blocked,
    asked,
    users,
    counters,
    specifics,
    relation: relationFrom(answers),
    lastAnswer: answers.length ? answers[answers.length - 1] : null,
    answers,
    hardship,
    changeStated: answers.some(hasNeed),
    floorsMet: counters.answerWords >= def.floors.words || specificCount(specifics) >= def.floors.specifics,
    language: ctx.lang,
  };
}
