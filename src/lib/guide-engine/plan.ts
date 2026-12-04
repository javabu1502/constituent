/**
 * `planTurn`: what the next guide turn is, decided from the transcript alone.
 * A question (piece and target), the hand-off, or a fixed line. The model
 * never decides control flow and never emits the hand-off (H1).
 *
 * Order of checks: crisis, off-topic or instruction, "just write it", two
 * declines, the question ceiling, then the pieces in the guide's order.
 */
import { deriveState } from './state';
import type { GuideCtx, GuideDef, Msg, PieceDef, Plan, State } from './types';

const isRequired = (p: PieceDef, ctx: GuideCtx): boolean => (typeof p.required === 'function' ? p.required(ctx) : p.required);

/** The targets a piece can still be asked about, in the guide's order. */
export function openTargets(p: PieceDef, state: State): string[] {
  const all = p.targets ? p.targets(state) : [''];
  const used = new Set(state.asked.filter((a) => a.piece === p.id && a.reply && a.reply.kind !== 'redirect' && a.reply.kind !== 'crisis').map((a) => a.target));
  return all.filter((t) => !used.has(t));
}

/** The next piece to ask, or null. `skip` lists pieces the caller could not word. */
export function nextPiece(def: GuideDef, ctx: GuideCtx, state: State, skip: ReadonlyArray<string> = []): { piece: string; target: string } | null {
  const declined = state.counters.declines > 0;
  for (const p of def.pieces) {
    if (p.enabled && !p.enabled(ctx)) continue;
    if (skip.includes(p.id) || state.blocked[p.id]) continue;
    const targets = openTargets(p, state);
    if (!targets.length) continue;
    const first = state.pieces[p.id] === 'not_asked';
    const floorsOpen = !state.floorsMet && !declined;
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

export function planFromState(def: GuideDef, ctx: GuideCtx, s: State, skip: ReadonlyArray<string> = []): Plan {
  const last = s.users[s.users.length - 1];
  if (last?.kind === 'crisis') return { kind: 'say', line: 'crisis' };
  if (last?.kind === 'redirect') return { kind: 'say', line: 'redirect' };

  // "Just write it": hand off at once, except for a piece the guide still asks once, in fixed wording.
  if (s.counters.wroteIt) {
    const p = def.pieces.find((x) => x.fixedOnWriteIt?.(ctx) && (!x.enabled || x.enabled(ctx)) && s.pieces[x.id] === 'not_asked' && !s.blocked[x.id] && !skip.includes(x.id));
    if (p) return { kind: 'question', piece: p.id, target: openTargets(p, s)[0] ?? '', fixed: true };
    return { kind: 'handoff', reason: 'write_it' };
  }
  // Two declines end the questions (H3).
  if (s.counters.declines >= 2) return { kind: 'handoff', reason: 'declines' };

  const thin = underMinimum(def, s);
  // The ceiling (H4): hand-off, or the fixed need-more line when there is not enough.
  if (s.counters.questions >= def.ceiling(ctx)) {
    return thin && s.counters.needMore === 0 ? { kind: 'say', line: 'need_more' } : { kind: 'handoff', reason: 'ceiling' };
  }
  const next = nextPiece(def, ctx, s, skip);
  if (next) return { kind: 'question', piece: next.piece, target: next.target, fixed: false };
  return thin && s.counters.needMore === 0 ? { kind: 'say', line: 'need_more' } : { kind: 'handoff', reason: 'done' };
}

export function planTurn(def: GuideDef, ctx: GuideCtx, messages: ReadonlyArray<Msg>, skip: ReadonlyArray<string> = []): Plan {
  return planFromState(def, ctx, deriveState(def, ctx, messages), skip);
}

/**
 * Whether the Draft button is enabled (H7). The same function the server uses:
 * once a hand-off was sent, always; before that, exactly when the plan for the
 * person's last message is the hand-off.
 */
export function canDraft(def: GuideDef, ctx: GuideCtx, messages: ReadonlyArray<Msg>): boolean {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  if (lastAssistant && def.handoffPattern.test(lastAssistant.content)) return true;
  if (lastUser < 0) return false;
  return planTurn(def, ctx, messages.slice(0, lastUser + 1)).kind === 'handoff';
}
