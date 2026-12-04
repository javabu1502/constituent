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
  if (s.counters.wroteIt) {
    const p = def.pieces.find((x) => x.fixedOnWriteIt?.(ctx) && (!x.enabled || x.enabled(ctx)) && s.pieces[x.id] === 'not_asked' && !s.blocked[x.id] && !skip.includes(x.id));
    if (p) return { kind: 'question', piece: p.id, target: openTargets(p, s)[0] ?? '', fixed: true };
    return { kind: 'handoff', reason: 'write_it' };
  }
  if (s.counters.declines >= 2) return { kind: 'handoff', reason: 'declines' };
  if (s.counters.questions > 0 && def.closeWhen?.(s, ctx)) return { kind: 'handoff', reason: 'close' };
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

/**
 * The plan, with the hand-off floor applied: a hand-off the draft step would refuse (fewer of their own words than
 * `handoffMinWords`) is not sent. The next open piece is asked while questions remain; otherwise the need-more line.
 */
export function planFromState(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = [], verdict: JudgeVerdict | null = null): Plan {
  const plan = planInner(def, ctx, s, skip, verdict);
  if (plan.kind !== 'handoff' || !def.handoffMinWords || (def.ownWords?.(s) ?? s.counters.answerWords) >= def.handoffMinWords(s)) return plan;
  if (s.counters.questions < def.ceiling(ctx, s) && !s.counters.wroteIt && s.counters.declines < 2) {
    const next = nextPiece(def, ctx, s, skip, true) ?? anyOpen(def, ctx, s, skip);
    if (next) return markLast(def, ctx, s, { kind: 'question', piece: next.piece, target: next.target, fixed: false }, s.counters.questions + 1 >= def.ceiling(ctx, s), false);
  }
  return { kind: 'say', line: 'need_more' };
}

function planInner(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = [], verdict: JudgeVerdict | null = null): Plan {
  const guard = guardPlan(def, ctx, s, skip);
  if (guard) return guard;
  // The judge may only add a question: it names a still-open piece, or code picks the next open one, or the hand-off.
  if (verdict) {
    if (verdict.enough) {
      // Enough, but the code gate is still open: ask that piece first, whatever the judge says.
      const gate = gatePiece(def, ctx, s, skip);
      if (gate && def.pieces.find((p) => p.id === gate.piece)?.lastPiece && def.handoffMinWords && (def.ownWords?.(s) ?? s.counters.answerWords) < def.handoffMinWords(s) && s.counters.questions + 1 < def.ceiling(ctx, s)) {
        // The draft step still needs more of their words, and the ask is the guide's last question: one more detail first, so no question follows the ask.
        const more = nextPiece(def, ctx, s, [...skip, gate.piece], true);
        if (more) return { kind: 'question', piece: more.piece, target: more.target, fixed: false };
      }
      if (!gate) return { kind: 'handoff', reason: 'judge' };
      const gq: QuestionPlan = { kind: 'question', piece: gate.piece, target: gate.target, fixed: false };
      // The guide's last piece, asked once nothing else is left to ask: "One more question.".
      return def.pieces.find((p) => p.id === gate.piece)?.lastPiece ? markLast(def, ctx, s, gq, s.counters.questions + 1 >= def.ceiling(ctx, s), true) : gq;
    }
    const named = verdict.missing ? def.pieces.find((p) => p.id === verdict.missing) : undefined;
    let pick = named && isOpen(named, ctx, s, skip) ? { piece: named.id, target: openTargets(named, s)[0] } : nextPiece(def, ctx, s, skip, true) ?? anyOpen(def, ctx, s, skip);
    // The guide's last piece (the ask) comes after every other required piece has been asked or volunteered, whatever the judge names.
    if (pick && def.pieces.find((p) => p.id === pick!.piece)?.lastPiece) {
      const before = def.pieces.find((p) => p.id !== pick!.piece && !skip.includes(p.id) && (!p.enabled || p.enabled(ctx)) && !s.blocked[p.id] && s.pieces[p.id] === 'not_asked' && isRequired(p, ctx) && openTargets(p, s).length > 0);
      // A teller still under the word floor gets the piece's extra detail question first too: the ask is never followed by a question the floor forces.
      const extra = before ? null : !s.floorsMet && s.counters.declines === 0 ? nextPiece(def, ctx, s, [...skip, pick.piece], false) : null;
      if (before) pick = { piece: before.id, target: openTargets(before, s)[0] };
      else if (extra) pick = extra;
    }
    if (!pick) return { kind: 'handoff', reason: 'judge_exhausted' };
    const about = aboutPhrase(verdict, s);
    // The last one: this question reaches the ceiling, or it is the only piece and target left to ask.
    const pd = def.pieces.find((p) => p.id === pick.piece);
    // The guide's last piece (the ask) is the last question once nothing required is left unasked; its conditional second target does not count as more to come.
    const unasked = def.pieces.some((p) => p.id !== pick.piece && (!p.enabled || p.enabled(ctx)) && !s.blocked[p.id] && s.pieces[p.id] === 'not_asked' && isRequired(p, ctx) && openTargets(p, s).length > 0);
    const rest = pd?.lastPiece ? (unasked ? { piece: '', target: '' } : null) : nextPiece(def, ctx, s, [pick.piece], true) ?? anyOpen(def, ctx, s, [pick.piece]);
    // The judge may take a piece past its usual extra asks, so any further open target means more can follow.
    const moreOfPiece = !pd?.lastPiece && !!pd && openTargets(pd, s).length > 1;
    const reaches = s.counters.questions + 1 >= def.ceiling(ctx, s);
    return markLast(def, ctx, s, { kind: 'question', piece: pick.piece, target: pick.target, fixed: false, about }, reaches, !rest && !moreOfPiece && !gatePiece(def, ctx, s, [pick.piece]));
  }
  return planByCode(def, ctx, s, skip);
}

function planByCode(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): Plan {
  const next = nextPiece(def, ctx, s, skip);
  if (next) return markLast(def, ctx, s, { kind: 'question', piece: next.piece, target: next.target, fixed: false }, s.counters.questions + 1 >= def.ceiling(ctx, s), false);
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
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  if (lastUser < 0) return false;
  const s = deriveState(def, ctx, messages.slice(0, lastUser + 1));
  // The draft step refuses a transcript under the floor, so the button waits for it whatever else is true.
  if (def.handoffMinWords && (def.ownWords?.(s) ?? s.counters.answerWords) < def.handoffMinWords(s)) return false;
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  if (lastAssistant && def.handoffPattern.test(lastAssistant.content)) return true;
  return s.counters.wroteIt || s.counters.declines >= 2 || ((s.counters.declines >= 1 || s.counters.questions >= def.ceiling(ctx, s)) && !gatePiece(def, ctx, s));
}
