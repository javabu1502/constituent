/**
 * The sufficiency judge. Whether the material is enough for a strong letter is
 * a judgment a model makes; everything around it is code. The judge can only
 * ADD a question inside the code guards (never a repeat, a declined piece, the
 * ceiling, a crisis or redirect line), and when its call fails or its JSON is
 * incomplete the code rule (pieces closed plus floors) decides instead.
 * Generic: the guide definition supplies the rubric, the examples and the piece ids.
 */
import type { GuideCtx, GuideDef, JudgeRequest, JudgeVerdict, Msg, State } from './types';
import { repairInnerQuotes } from '../json-repair';

/** Room for the whole JSON: a verdict is about 80 tokens, and a cut-off one is a failure, not "everything missing". */
export const JUDGE_MAX_TOKENS = 500;

export function buildJudgeSystem(def: GuideDef): string {
  const j = def.judge;
  if (!j) return '';
  const ids = def.pieces.map((p) => p.id).join(', ');
  return `${j.rubric}

## ANSWER FORMAT
Reply with JSON only, no other text: {"enough": true|false, "missing": <one of: ${ids}, or null>, "about": <a short noun phrase copied from the constituent's own words that the next question should be about, or null>, "why": <one short sentence>}
When enough is true, missing and about are null. "missing" must be a piece that is still open: never one listed as already asked, declined or volunteered.

## EXAMPLES
${j.examples}`;
}

const statusOf = (s: State, id: string): string => s.pieces[id];

export function buildJudgeInput(def: GuideDef, _ctx: GuideCtx, state: State, messages: ReadonlyArray<Msg>, context: string): string {
  const transcript = messages.map((m) => `${m.role === 'user' ? 'Constituent' : 'Guide'}: ${m.content}`).join('\n');
  const asked = state.asked.filter((a) => !a.synthetic || a.reply).map((a) => `${a.piece}${a.target ? `/${a.target}` : ''} (${!a.reply ? 'unanswered' : a.reply.kind === 'answer' ? 'answered' : 'declined'})`);
  const closed = def.pieces.filter((p) => statusOf(state, p.id) !== 'not_asked').map((p) => `${p.id}: ${statusOf(state, p.id)}`);
  const needed = def.pieces.filter((p) => p.gatesHandoff && !state.blocked[p.id] && state.pieces[p.id] === 'not_asked' && (!p.enabled || p.enabled(_ctx)));
  const still = needed.length
    ? `\n## STILL NEEDED BY THE CODE\nThe constituent has not yet said where they stand (${needed.map((p) => p.id).join(', ')}). The letter cannot be written until it is volunteered, asked and answered, or declined, whatever you answer for "enough". You may name "${needed[0].id}" as missing.\n`
    : '';
  return `${context}
${still}
## TRANSCRIPT
${transcript}

## PIECES ALREADY ASKED OR DECLINED
${asked.length ? asked.join(', ') : 'none'}
## PIECE STATES
${closed.length ? closed.join(', ') : 'none closed'}
Questions the guide has asked: ${state.counters.questions}. The constituent has written ${state.counters.answerWords} words.`;
}

/** Strict parse. Anything incomplete, truncated, empty or off-schema is null (a failed judge), never a verdict. */
export function parseVerdict(raw: string | null | undefined, def: GuideDef): JudgeVerdict | null {
  if (!raw) return null;
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let o: unknown;
  try { o = JSON.parse(raw.slice(a, b + 1)); } catch {
    // A quote in the person's words that the model left unescaped inside "why" or "about".
    const fixed = repairInnerQuotes(raw);
    try { o = fixed ? JSON.parse(fixed) : null; } catch { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const v = o as Record<string, unknown>;
  if (typeof v.enough !== 'boolean') return null;
  const ids = def.pieces.map((p) => p.id);
  const missing = v.missing === null || v.missing === undefined ? null : typeof v.missing === 'string' && ids.includes(v.missing) ? v.missing : undefined;
  if (missing === undefined) return null;
  if (v.about !== null && v.about !== undefined && typeof v.about !== 'string') return null;
  if (typeof v.why !== 'string') return null;
  if (!v.enough && missing === null && v.about === undefined) return null;
  const about = typeof v.about === 'string' && v.about.trim() ? v.about.trim().slice(0, 60) : null;
  return { enough: v.enough, missing: v.enough ? null : missing, about: v.enough ? null : about, why: v.why.slice(0, 300) };
}

export type { JudgeRequest };
