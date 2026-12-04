/**
 * `planTurn`: what the next guide turn is, decided from the transcript alone.
 * A question (piece and target), the hand-off, or a fixed line. The model
 * never decides control flow and never emits the hand-off (H1).
 *
 * Order of checks: crisis, off-topic or instruction, "just write it", two
 * declines, the question ceiling, then the pieces in the guide's order.
 */
import { deriveState } from './state';
import type { GuideCtx, GuideDef, JudgeVerdict, Msg, PieceDef, Plan, QuestionPlan, State } from './types';

const FIRST_PERSON_WORDS = /\b(i|me|my|mine|myself|i'm|i've|we|our|ours|ourselves|yo|mi|mis|m[ií]o|nosotros|nuestr\w+)\b/i;

const isRequired = (p: PieceDef, ctx: GuideCtx): boolean => (typeof p.required === 'function' ? p.required(ctx) : p.required);

/** The targets a piece can still be asked about, in the guide's order. */
export function openTargets(p: PieceDef, state: State): string[] {
  const all = p.targets ? p.targets(state) : [''];
  const used = new Set(state.asked.filter((a) => a.piece === p.id && a.reply && a.reply.kind !== 'redirect' && a.reply.kind !== 'crisis').map((a) => a.target));
  return all.filter((t) => !used.has(t));
}

/** The next piece to ask, or null. `skip` lists pieces the caller could not word. */
export function nextPiece(def: GuideDef, ctx: GuideCtx, state: State, skip: ReadonlyArray<string> = [], forceFloors = false): { piece: string; target: string } | null {
  const declined = state.counters.declines > 0 && !forceFloors;
  for (const p of def.pieces) {
    if (p.enabled && !p.enabled(ctx)) continue;
    if (skip.includes(p.id) || state.blocked[p.id]) continue;
    const targets = openTargets(p, state);
    if (!targets.length) continue;
    const first = state.pieces[p.id] === 'not_asked';
    const floorsOpen = forceFloors || (!state.floorsMet && !declined);
    if (first) {
      if (isRequired(p, ctx) || (p.floorDriven && floorsOpen)) return { piece: p.id, target: targets[0] };
    } else if (p.extraAsks && state.counts[p.id] < 1 + p.extraAsks && floorsOpen) {
      return { piece: p.id, target: targets[0] };
    }
  }
  return null;
}

/** Not enough to write from: few words, no decline, and no piece answered or volunteered. */
const underMinimum = (def: GuideDef, s: State): boolean =>
  s.counters.answerWords < def.minimumWords &&
  s.counters.declines === 0 &&
  !Object.values(s.pieces).some((v) => v === 'asked_answered' || v === 'volunteered');

/** Whether a piece can still be asked, whatever its phase: not blocked, not skipped, a target left, within its extra asks. */
function isOpen(p: PieceDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): boolean {
  if ((p.enabled && !p.enabled(ctx)) || skip.includes(p.id) || s.blocked[p.id]) return false;
  if (!openTargets(p, s).length) return false;
  return s.pieces[p.id] === 'not_asked' || !!p.extraAsks;
}

/** The first enabled piece with a target nobody has asked about: the judge may take a piece past its usual extra asks, never a repeat. */
function anyOpen(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): { piece: string; target: string } | null {
  for (const p of def.pieces) {
    if ((p.enabled && !p.enabled(ctx)) || skip.includes(p.id) || s.blocked[p.id] || s.pieces[p.id] === 'declined' || s.pieces[p.id] === 'no_probe') continue;
    const t = openTargets(p, s);
    if (t.length && p.extraAsks) return { piece: p.id, target: t[0] };
  }
  return null;
}

/** The first piece that gates the hand-off and is still open (never volunteered, asked, declined or blocked), as a question to ask. */
export function gatePiece(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = []): { piece: string; target: string } | null {
  for (const p of def.pieces) {
    if (!p.gatesHandoff || (p.enabled && !p.enabled(ctx)) || skip.includes(p.id) || s.blocked[p.id] || s.pieces[p.id] !== 'not_asked') continue;
    const t = openTargets(p, s);
    if (t.length) return { piece: p.id, target: t[0] };
  }
  return null;
}

/** The guide already opened a question with its "One more question." sentence. */
const saidLast = (def: GuideDef, s: State): boolean => !!def.lines.lastQuestion && s.asked.some((a) => a.lastSaid);

/** This question is the last one: no question can follow it. Never twice. */
function markLast(def: GuideDef, ctx: GuideCtx, s: State, q: QuestionPlan, ceilingHit: boolean, onlyOpen: boolean): QuestionPlan {
  if (!def.lines.lastQuestion || saidLast(def, s) || s.counters.wroteIt) return q;
  return ceilingHit || onlyOpen ? { ...q, last: true } : q;
}

/** The hand-off is too early: fewer than the guide's minimum of questions asked and answered, and nothing excuses it. */
export function belowMinimum(def: GuideDef, s: State): boolean {
  const min = def.minAnsweredQuestions ?? 0;
  return min > 0 && s.answeredQuestions < min && s.counters.declines === 0 && !s.counters.wroteIt && !s.openingComplete;
}

/** The next question when the minimum is not met: a required piece nobody has asked comes before a second question about a piece already answered. */
function minimumPick(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): { piece: string; target: string } | null {
  for (const p of def.pieces) {
    if (!isOpen(p, ctx, s, skip) || s.pieces[p.id] !== 'not_asked' || !isRequired(p, ctx)) continue;
    return { piece: p.id, target: openTargets(p, s)[0] };
  }
  return nextPiece(def, ctx, s, skip, true) ?? anyOpen(def, ctx, s, skip);
}

const answeredQuestion = (s: State): boolean => s.asked.some((a) => a.reply?.kind === 'answer');

/** The judge's noun phrase, when it is in their words and not first person ("doing everything myself" cannot be put back to them). */
export function aboutPhrase(verdict: Pick<JudgeVerdict, 'about'>, s: State): string | null {
  const a = verdict.about?.trim();
  return a && !FIRST_PERSON_WORDS.test(a) && s.answers.join(' ').toLowerCase().includes(a.toLowerCase()) ? a : null;
}

/** The code guards that end or redirect a turn whatever any model says. Null when none applies. */
function guardPlan(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): Plan | null {
  const last = s.users[s.users.length - 1];
  if (last?.kind === 'crisis') return { kind: 'say', line: 'crisis' };
  if (last?.kind === 'redirect') return { kind: 'say', line: 'redirect' };
  // Their stated view is against a fixed-position campaign: one neutral line, no questions, no draft.
  if (ctx.flags.contrary && def.lines.contrary) return { kind: 'say', line: 'contrary' };
  if (s.counters.wroteIt) {
    const p = def.pieces.find((x) => x.fixedOnWriteIt?.(ctx) && (!x.enabled || x.enabled(ctx)) && s.pieces[x.id] === 'not_asked' && !s.blocked[x.id] && !skip.includes(x.id));
    if (p) return { kind: 'question', piece: p.id, target: openTargets(p, s)[0] ?? '', fixed: true };
    return { kind: 'handoff', reason: 'write_it' };
  }
  if (s.counters.declines >= 2) return { kind: 'handoff', reason: 'declines' };
  // "One more question." was said and answered: the promise is kept, whatever the judge would say now (a gate piece is still asked).
  if (s.asked.some((a) => a.lastSaid && a.reply?.kind === 'answer') && !gatePiece(def, ctx, s, skip)) return { kind: 'handoff', reason: 'last_question' };
  if (s.counters.questions >= def.ceiling(ctx, s)) {
    // A gating piece (the view, on an open campaign) is asked once more even at the ceiling: no hand-off without it.
    const gate = gatePiece(def, ctx, s, skip);
    if (gate) return markLast(def, ctx, s, { kind: 'question', piece: gate.piece, target: gate.target, fixed: false }, true, false);
    const thin = underMinimum(def, s);
    return thin && s.counters.needMore === 0 ? { kind: 'say', line: 'need_more' } : { kind: 'handoff', reason: 'ceiling' };
  }
  return null;
}

/** Whether the sufficiency judge should be asked this turn: the guide has a judge, no guard decides the turn, and they answered at least one question. */
export function needsJudge(def: GuideDef, ctx: GuideCtx, s: State): boolean {
  return !!def.judge && guardPlan(def, ctx, s, []) === null && (answeredQuestion(s) || s.counters.answerWords >= def.judge.minOpeningWords);
}

export function planFromState(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = [], verdict: JudgeVerdict | null = null): Plan {
  const guard = guardPlan(def, ctx, s, skip);
  if (guard) return guard;
  // The judge may only add a question: it names a still-open piece, or code picks the next open one, or the hand-off.
  if (verdict) {
    if (verdict.enough) {
      // Enough, but the code gate is still open: ask that piece first, whatever the judge says.
      const gate = gatePiece(def, ctx, s, skip);
      if (gate) return { kind: 'question', piece: gate.piece, target: gate.target, fixed: false };
      // Too early: the guide's minimum of answered questions is not met. Ask the next open piece, whatever the judge says.
      const more = belowMinimum(def, s) ? minimumPick(def, ctx, s, skip) : null;
      if (!more) return { kind: 'handoff', reason: 'judge' };
      // The judge already said enough: this question only brings the conversation to the minimum, so code promises it is the last ("One more question.") and keeps the promise (guardPlan hands off after it).
      return markLast(def, ctx, s, { kind: 'question', piece: more.piece, target: more.target, fixed: false, about: null }, true, false);
    }
    const named = verdict.missing ? def.pieces.find((p) => p.id === verdict.missing) : undefined;
    const pick = named && isOpen(named, ctx, s, skip) ? { piece: named.id, target: openTargets(named, s)[0] } : nextPiece(def, ctx, s, skip, true) ?? anyOpen(def, ctx, s, skip);
    if (!pick) return { kind: 'handoff', reason: 'judge_exhausted' };
    const about = aboutPhrase(verdict, s);
    // The last one: this question reaches the ceiling, or it is the only piece and target left to ask.
    const rest = nextPiece(def, ctx, s, [pick.piece], true) ?? anyOpen(def, ctx, s, [pick.piece]);
    const pd = def.pieces.find((p) => p.id === pick.piece);
    // The judge may take a piece past its usual extra asks, so any further open target means more can follow.
    const moreOfPiece = !!pd && openTargets(pd, s).length > 1;
    const reaches = s.counters.questions + 1 >= def.ceiling(ctx, s);
    return markLast(def, ctx, s, { kind: 'question', piece: pick.piece, target: pick.target, fixed: false, about }, reaches, !rest && !moreOfPiece && !gatePiece(def, ctx, s, [pick.piece]));
  }
  return planByCode(def, ctx, s, skip);
}

function planByCode(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): Plan {
  const next = nextPiece(def, ctx, s, skip);
  if (next) return markLast(def, ctx, s, { kind: 'question', piece: next.piece, target: next.target, fixed: false }, s.counters.questions + 1 >= def.ceiling(ctx, s), false);
  // Nothing left by the code rule, but the minimum is not met: one more question, and it is the last.
  const forced = belowMinimum(def, s) ? minimumPick(def, ctx, s, skip) : null;
  if (forced) return markLast(def, ctx, s, { kind: 'question', piece: forced.piece, target: forced.target, fixed: false }, true, false);
  return underMinimum(def, s) && s.counters.needMore === 0 ? { kind: 'say', line: 'need_more' } : { kind: 'handoff', reason: 'done' };
}

export function planTurn(def: GuideDef, ctx: GuideCtx, messages: ReadonlyArray<Msg>, skip: ReadonlyArray<string> = []): Plan {
  return planFromState(def, ctx, deriveState(def, ctx, messages), skip);
}

/**
 * Whether the Draft button is enabled (H7). The client never runs the judge,
 * so the rule is what the client can know: the server's hand-off line is in
 * the transcript, or the person declined or said to just write it, or the
 * question ceiling was reached. The server always hands off in those cases.
 */
export function canDraft(def: GuideDef, ctx: GuideCtx, messages: ReadonlyArray<Msg>): boolean {
  if (ctx.flags.contrary && def.lines.contrary) return false;
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  if (lastAssistant && def.handoffPattern.test(lastAssistant.content)) return true;
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  if (lastUser < 0) return false;
  const s = deriveState(def, ctx, messages.slice(0, lastUser + 1));
  return s.counters.wroteIt || s.counters.declines >= 2 || ((s.counters.declines >= 1 || s.counters.questions >= def.ceiling(ctx, s)) && !gatePiece(def, ctx, s));
}
