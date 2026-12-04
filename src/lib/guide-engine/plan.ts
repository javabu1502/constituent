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

/** The follow-up target that names nothing: what happened after what they just said. */
export const NEXT_TARGET = 'next';
/** The follow-ups that name nothing, each asked at most once (the story guide's templates for them read back as these). */
const GENERIC_TARGETS = [
  { target: NEXT_TARGET, re: /what happened after that|qu[eé] pas[oó] despu[eé]s de eso/i },
  { target: 'else', re: /what else was part of that|qu[eé] m[aá]s fue parte de eso/i },
];

type Next = { piece: string; target: string; about?: string | null };

const ownWordsOf = (def: GuideDef, s: State): number => def.ownWords?.(s) ?? s.counters.answerWords;
/** Fewer of their own words than the hand-off needs (the draft step refuses less). Always false for a guide with no such floor. */
const underFloor = (def: GuideDef, s: State): boolean => !!def.handoffMinWords && ownWordsOf(def, s) < def.handoffMinWords(s);

/** Body questions (what happened, what it was like) they have answered. */
export function bodyAnswered(def: GuideDef, s: State): number {
  const ids = new Set(def.pieces.filter((p) => p.body).map((p) => p.id));
  return s.asked.filter((a) => !a.synthetic && ids.has(a.piece) && a.reply?.kind === 'answer').length;
}

/** Their first message already holds every required piece (but the ask): there is nothing to interview for. */
const completeFirstMessage = (def: GuideDef, ctx: GuideCtx, s: State): boolean =>
  s.counters.questions === 0 && def.pieces.filter((p) => !p.lastPiece && (!p.enabled || p.enabled(ctx)) && isRequired(p, ctx)).every((p) => s.pieces[p.id] === 'volunteered');

/** Interview before asking: enough body questions answered, unless they declined, said to just write it, or covered everything at once. Always true for a guide with no such rule. */
export function depthMet(def: GuideDef, ctx: GuideCtx, s: State): boolean {
  if (!def.minBeforeAsk) return true;
  return s.counters.declines > 0 || s.counters.wroteIt || bodyAnswered(def, s) >= def.minBeforeAsk || completeFirstMessage(def, ctx, s);
}

/** The last piece (the ask) may be asked now: the interview is deep enough and the words are there, or the budget leaves no room for more. */
export function lastPieceReady(def: GuideDef, ctx: GuideCtx, s: State): boolean {
  if (!def.minBeforeAsk) return true;
  if (s.counters.questions + 1 >= def.ceiling(ctx, s)) return true;
  return depthMet(def, ctx, s) && !underFloor(def, s);
}

/** How many questions the late and last pieces still need: the follow-ups may not use them. */
function reserved(def: GuideDef, ctx: GuideCtx, s: State, freshAnchor = false): number {
  // A late piece ("where things stand") gives way to something new in their last answer; the last piece (the ask) never does.
  return def.pieces.filter((q) => (q.lastPiece || (q.late && !freshAnchor)) && (!q.enabled || q.enabled(ctx)) && !s.blocked[q.id] && s.pieces[q.id] === 'not_asked' && openTargets(q, s).length > 0).length;
}

/**
 * A follow-up on something concrete in their last answer: wanted while the interview is not deep enough, while they are under the
 * word floor, or whenever their last answer introduced something new (a person, an event, a number, a decision), until only the
 * questions the late and last pieces need are left. Never after a decline. The target is the thing to follow, in their words.
 */
function followPick(def: GuideDef, ctx: GuideCtx, s: State, p: PieceDef, skip: ReadonlyArray<string>): Next | null {
  if (!def.followAnchors || skip.includes(p.id) || s.blocked[p.id] || s.counters.declines > 0 || s.counters.wroteIt) return null;
  // Everything was said in one message: nothing to interview for.
  if (completeFirstMessage(def, ctx, s)) return null;
  const a = def.followAnchors(s, ctx);
  if (s.counters.questions + reserved(def, ctx, s, a.fresh.length > 0) >= def.ceiling(ctx, s)) return null;
  const first = s.pieces[p.id] === 'not_asked';
  const wanted = a.fresh.length > 0 || !depthMet(def, ctx, s) || underFloor(def, s) || (first && isRequired(p, ctx));
  // Nothing of theirs left to name but still not deep enough or under the floor: "What happened after that?" (the near-repeat check keeps it from being asked twice).
  const generic = !depthMet(def, ctx, s) || underFloor(def, s) ? GENERIC_TARGETS.find((g) => !s.asked.some((x) => !x.synthetic && g.re.test(x.text)))?.target : undefined;
  const target = wanted ? a.fresh[0] ?? a.recent[0] ?? generic : undefined;
  return target ? { piece: p.id, target, about: GENERIC_TARGETS.some((g) => g.target === target) ? null : target } : null;
}

/** Whether a follow-up question is available this turn (the judge is then not needed: code follows their answer). */
export function followAvailable(def: GuideDef, ctx: GuideCtx, s: State): boolean {
  const p = def.pieces.find((x) => x.follow && (!x.enabled || x.enabled(ctx)));
  return !!p && followPick(def, ctx, s, p, []) !== null;
}

/** The next piece to ask, or null. `skip` lists pieces the caller could not word. */
export function nextPiece(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = [], forceFloors = false): Next | null {
  const declined = s.counters.declines > 0 && !forceFloors;
  const pass = (allowLast: boolean): Next | null => {
    for (const p of def.pieces) {
      if (p.enabled && !p.enabled(ctx)) continue;
      if (skip.includes(p.id) || s.blocked[p.id]) continue;
      // The follow-up piece is only ever asked as a follow-up on their answer, and not before the pieces ahead of it are closed.
      if (p.follow) {
        const f = followPick(def, ctx, s, p, skip);
        if (f) return f;
        continue;
      }
      if (p.lastPiece && !allowLast) continue;
      const targets = openTargets(p, s);
      if (!targets.length) continue;
      const first = s.pieces[p.id] === 'not_asked';
      const floorsOpen = forceFloors || (!s.floorsMet && !declined);
      if (first) {
        // A late piece is worded from the newest thing of theirs that nothing has asked about yet.
        if (isRequired(p, ctx) || (p.floorDriven && floorsOpen)) return { piece: p.id, target: targets[0], about: p.late ? def.followAnchors?.(s, ctx).recent[0] ?? null : undefined };
      } else if (p.extraAsks && s.counts[p.id] < 1 + p.extraAsks && floorsOpen) {
        return { piece: p.id, target: targets[0] };
      }
    }
    return null;
  };
  // With the interview not deep enough, the ask waits; only when nothing else can be asked does it come.
  return pass(lastPieceReady(def, ctx, s)) ?? (lastPieceReady(def, ctx, s) ? null : pass(true));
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
function anyOpen(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): Next | null {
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

/**
 * "One more question.": only on a question after which code hands off whatever the reply. Never below the hand-off word floor (the
 * reply could still leave them short), and for a guide with an interview rule only at the budget's end or on the last piece's final
 * wording (the ask's second asking), never on the first asking while a second is still possible. Never twice.
 */
function markLast(def: GuideDef, ctx: GuideCtx, s: State, q: QuestionPlan, ceilingHit: boolean, onlyOpen: boolean): QuestionPlan {
  if (!def.lines.lastQuestion || saidLast(def, s) || s.counters.wroteIt || underFloor(def, s)) return q;
  const pd = def.pieces.find((p) => p.id === q.piece);
  const finalWording = !!pd?.lastPiece && openTargets(pd, s).length <= 1;
  return ceilingHit || finalWording || (!def.minBeforeAsk && onlyOpen) ? { ...q, last: true } : q;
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
  // "One more question." was sent: whatever the reply, the only next move is the hand-off (no judge, no extra piece).
  if (def.minBeforeAsk && saidLast(def, s)) return { kind: 'handoff', reason: 'last_said' };
  // "One more question." was said and answered: the promise is kept, whatever the judge would say now (a gate piece is still asked).
  if (s.asked.some((a) => a.lastSaid && a.reply?.kind === 'answer') && !gatePiece(def, ctx, s, skip)) return { kind: 'handoff', reason: 'last_question' };
  if (s.counters.questions > 0 && def.closeWhen?.(s, ctx) && depthMet(def, ctx, s)) return { kind: 'handoff', reason: 'close' };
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
  // When code follows their answer (a follow-up is wanted) the judge cannot change the turn: no call.
  return !!def.judge && guardPlan(def, ctx, s, []) === null && !followAvailable(def, ctx, s) && (answeredQuestion(s) || s.counters.answerWords >= def.judge.minOpeningWords);
}

/**
 * The plan, with the hand-off floor applied: a hand-off the draft step would refuse (fewer of their own words than
 * `handoffMinWords`) is not sent. The next open piece or a follow-up on their last answer is asked while questions remain;
 * the need-more line only once none do (the ceiling).
 */
export function planFromState(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = [], verdict: JudgeVerdict | null = null): Plan {
  const plan = planInner(def, ctx, s, skip, verdict);
  if (plan.kind !== 'handoff' || !def.handoffMinWords || ownWordsOf(def, s) >= def.handoffMinWords(s)) return plan;
  if (s.counters.questions < def.ceiling(ctx, s) && !s.counters.wroteIt && s.counters.declines < 2 && plan.reason !== 'last_said') {
    const next = nextPiece(def, ctx, s, skip, true) ?? anyOpen(def, ctx, s, skip);
    if (next) return markLast(def, ctx, s, toQuestion(next), s.counters.questions + 1 >= def.ceiling(ctx, s), false);
  }
  return { kind: 'say', line: 'need_more' };
}

const toQuestion = (p: Next, about: string | null = null): QuestionPlan => ({ kind: 'question', piece: p.piece, target: p.target, fixed: false, about: p.about ?? about });

function planInner(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = [], verdict: JudgeVerdict | null = null): Plan {
  const guard = guardPlan(def, ctx, s, skip);
  if (guard) return guard;
  // The judge may only add a question: it names a still-open piece, or code picks the next open one, or the hand-off.
  if (verdict) {
    const reaches = s.counters.questions + 1 >= def.ceiling(ctx, s);
    if (verdict.enough) {
      // Interview before asking: enough, but the ask waits for the depth and the words, and the follow-ups come first.
      if (!lastPieceReady(def, ctx, s)) {
        const more = nextPiece(def, ctx, s, skip, true);
        if (more && !def.pieces.find((p) => p.id === more.piece)?.lastPiece) return toQuestion(more);
      }
      // Enough, but the code gate is still open: ask that piece first, whatever the judge says.
      const gate = gatePiece(def, ctx, s, skip);
      if (gate) return def.minBeforeAsk ? markLast(def, ctx, s, toQuestion(gate), reaches, true) : { kind: 'question', piece: gate.piece, target: gate.target, fixed: false };
      // Too early: the guide's minimum of answered questions is not met. Ask the next open piece, whatever the judge says.
      const more = belowMinimum(def, s) ? minimumPick(def, ctx, s, skip) : null;
      if (!more) return { kind: 'handoff', reason: 'judge' };
      // The judge already said enough: this question only brings the conversation to the minimum, so code promises it is the last ("One more question.") and keeps the promise (guardPlan hands off after it).
      return markLast(def, ctx, s, { kind: 'question', piece: more.piece, target: more.target, fixed: false, about: null }, true, false);
    }
    const named = verdict.missing ? def.pieces.find((p) => p.id === verdict.missing) : undefined;
    // A late or last piece the judge names waits for its turn (the interview rule); a follow-up is chosen by code from their answer.
    const eligible = !!named && !named.follow && isOpen(named, ctx, s, skip) && (!named.lastPiece || lastPieceReady(def, ctx, s)) && (!named.late || depthMet(def, ctx, s));
    const pick: Next | null = eligible ? { piece: named!.id, target: openTargets(named!, s)[0] } : nextPiece(def, ctx, s, skip, true) ?? anyOpen(def, ctx, s, skip);
    if (!pick) return { kind: 'handoff', reason: 'judge_exhausted' };
    const about = aboutPhrase(verdict, s);
    const pd = def.pieces.find((p) => p.id === pick.piece);
    // The last one: this question reaches the ceiling, or it is the only piece and target left to ask.
    const rest = nextPiece(def, ctx, s, [pick.piece], true) ?? anyOpen(def, ctx, s, [pick.piece]);
    // The judge may take a piece past its usual extra asks, so any further open target means more can follow.
    const moreOfPiece = !!pd && !pd.lastPiece && openTargets(pd, s).length > 1;
    return markLast(def, ctx, s, toQuestion(pick, pd?.follow ? null : about), reaches, !rest && !moreOfPiece && !gatePiece(def, ctx, s, [pick.piece]));
  }
  return planByCode(def, ctx, s, skip);
}

function planByCode(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string>): Plan {
  const next = nextPiece(def, ctx, s, skip);
  if (next) return markLast(def, ctx, s, toQuestion(next), s.counters.questions + 1 >= def.ceiling(ctx, s), false);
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
