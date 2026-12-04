/**
 * `runTurn`: one guide turn. Code plans it; the model is asked only to word a
 * planned question (one call), the wording is validated, a failure gets one
 * retry with a correction naming it, and a second failure falls to the
 * generator. Hand-offs and fixed lines cost no model call.
 */
import { cleanPhrase, generateQuestion, hasAnchor } from './generate';
import { ackAllowed, splitClause, validAck } from './ack';
import { buildJudgeInput, buildJudgeSystem, parseVerdict } from './judge';
import { needsJudge, planFromState } from './plan';
import { deriveState } from './state';
import { sentences } from './text';
import { CORRECTIONS, cleanQuestion, validateQuestion } from './validate';
import type { Failure, GuideCtx, GuideDef, JudgeRequest, JudgeVerdict, Msg, Plan, QuestionPlan, Source, State, TurnResult, WordingRequest } from './types';

/** The most model calls one turn may make: the wording and one retry. */
export const MAX_MODEL_CALLS = 2;

/** The question alone: an acknowledgement clause is not kept in front of "One more question.". */
const onlyQuestion = (reply: string): string => sentences(reply).find((x) => /[?¿]/.test(x)) ?? reply;

export type Complete = (req: WordingRequest) => Promise<string>;

/** The fixed text for a plan that is not a question. */
export function fixedText(def: GuideDef, ctx: GuideCtx, plan: Exclude<Plan, QuestionPlan>, lastUserText?: string): string {
  if (plan.kind === 'handoff') return def.lines.handoff[ctx.lang];
  if (plan.line === 'crisis') return def.lines.crisis[ctx.lang];
  if (plan.line === 'redirect') return def.lines.redirect(ctx, lastUserText);
  if (plan.line === 'contrary' && def.lines.contrary) return def.lines.contrary(ctx);
  return def.lines.needMore[ctx.lang];
}

/** The judge's phrase, only when it is a plain noun phrase of theirs; a clause pasted into a question reads as garbage. */
const cleanAbout = (about: string | null | undefined): string | null => cleanPhrase(about);

/** What the piece's question must be, restated in the correction so the retry cannot drift to another piece. */
function pieceGoal(plan: QuestionPlan, ctx: GuideCtx): string {
  const subject = ctx.subject ?? 'the policy';
  if (plan.piece === 'change') return `It must ask what ${subject} would change for them or for a person or thing THEY named, for example "What would ${subject} change for ..." with a noun or relation from their last answer. It is not a question about what they have already lived or seen.`;
  if (plan.piece === 'detail') return 'It must ask for one concrete thing they have seen, been told or lived about the thing they just named. It is not a question about what the policy would change.';
  if (plan.piece === 'connection') return 'It must ask who they are in this, or who they know. It is not about what they have seen or what would change.';
  if (plan.piece === 'view') return 'It must ask where they stand, in one open question.';
  return '';
}

/**
 * The correction sent with the retry. It quotes the failed wording and the
 * exact words that broke the rule, says what to do instead, restates the
 * planned piece and target and the person's last answer, and asks for a
 * different sentence, not a patched copy of the failed one.
 */
export function correctionFor(f: Failure, plan: QuestionPlan, state: State, ctx?: GuideCtx): string {
  const log = state.asked.filter((a) => !a.synthetic).map((a) => `${a.piece}${a.target ? `/${a.target}` : ''}`);
  const stated = [...state.specifics.durations, ...state.specifics.money, ...state.specifics.counts, ...state.specifics.dates].slice(0, 6);
  const quoted = f.quoted?.length ? f.quoted.map((q) => `"${q}"`).join(' and ') : '';
  const theirs = state.lastAnswer ? `"${state.lastAnswer.replace(/\s+/g, ' ').slice(0, 160)}"` : '';
  const subject = ctx?.subject;
  const instead =
    f.code === 'presupposes'
      ? `The person never said that, so it states something about their life or the policy's effect as if it were true. Ask again without it: name only the thing they named, in their own words, and no condition, cause or outcome.${plan.piece === 'change' && subject ? ` A change question may name the policy only by its phrase "${subject}" and the people or thing they named: "What would ${subject} change for ..." is the shape.` : ' Ask how often, how many, how long or what they have seen.'}`
      : f.code === 'wrong_piece'
      ? `That sentence reads as a different question from the one planned. ${CORRECTIONS.wrong_piece}`
      : CORRECTIONS[f.code] ?? 'Your last reply broke a rule.';
  const goal = ctx ? pieceGoal(plan, ctx) : '';
  const about = cleanAbout(plan.about);
  return [
    f.wording ? `Your last wording was: "${f.wording}". Do not send it again.` : '',
    quoted ? `These exact words broke the rule: ${quoted}.` : `Rule broken: ${f.detail}.`,
    instead,
    `The piece for this reply is ${plan.piece}${plan.target ? `, about ${plan.target}` : ''}${about ? `, and the phrase to build on is "${about}"` : ''}.`,
    goal,
    theirs ? `Their last answer was: ${theirs}. Use a noun or relation from it.` : '',
    'Write a different sentence, with a different structure from the failed one.',
    log.length ? `Already asked: ${log.join(', ')}.` : '',
    stated.length ? `They already stated: ${stated.join('; ')}.` : '',
  ].filter(Boolean).join(' ');
}

export type JudgeCall = (req: JudgeRequest) => Promise<string>;

export async function runTurn(opts: { def: GuideDef; ctx: GuideCtx; messages: ReadonlyArray<Msg>; complete: Complete; judge?: JudgeCall; judgeContext?: string }): Promise<TurnResult> {
  const { def, ctx, messages, complete } = opts;
  const state = deriveState(def, ctx, messages);
  const failures: Failure[] = [];
  let modelCalls = 0;
  // One sufficiency call, only when the code guards leave the turn open. A failed or incomplete answer is no verdict: the code rule decides.
  let verdict: JudgeVerdict | null = null;
  let judgeCalls = 0;
  let judgeNote: string | null = null;
  if (opts.judge && needsJudge(def, ctx, state)) {
    judgeCalls = 1;
    try {
      verdict = parseVerdict(await opts.judge({ system: buildJudgeSystem(def), user: buildJudgeInput(def, ctx, state, messages, opts.judgeContext ?? '') }), def);
      if (!verdict) judgeNote = 'invalid or incomplete JSON';
    } catch (err) {
      judgeNote = err instanceof Error ? err.message : 'judge call failed';
    }
  }
  const skip: string[] = [];

  for (;;) {
    const plan = planFromState(def, ctx, state, skip, verdict);
    if (plan.kind !== 'question') {
      return { reply: fixedText(def, ctx, plan, state.users[state.users.length - 1]?.text), kind: plan.kind === 'handoff' ? 'handoff' : 'say', source: 'code', plan, state, failures, modelCalls, judgeCalls, verdict, judgeNote };
    }
    // A slot question with no plain noun of theirs to build on is skipped before any model call: the model would invent a subject from a clause.
    if (def.pieces.find((p) => p.id === plan.piece)?.needsAnchor && !hasAnchor(ctx)) {
      skip.push(plan.piece);
      continue;
    }
    // "One more question." is added by code in front of the one question, only when the plan says no question can follow.
    const lastLine = plan.last ? def.lines.lastQuestion?.[ctx.lang] : undefined;
    // A definition's fixed first-question sentence (two issues: the other can be its own letter): one sentence, then the one question, only before the first question and never beside "One more question.".
    const prefix = ctx.prefix && !lastLine && !state.asked.some((a) => !a.synthetic) ? ctx.prefix : undefined;
    const done = (reply: string, source: Source): TurnResult => ({ reply: lastLine ? `${lastLine} ${onlyQuestion(reply)}` : prefix ? `${prefix} ${onlyQuestion(reply)}` : reply, kind: 'question', source, plan, state, failures, modelCalls, judgeCalls, verdict, judgeNote });

    if (plan.fixed) {
      const q = generateQuestion(def, ctx, plan, state);
      // "Just write it": a few plain words that the request was heard, then the one question.
      const heard = def.lines.writeItHeard?.[ctx.lang];
      if (q) return done(heard ? `${heard} ${q}` : q, 'code');
    } else {
      let correction: string | null = null;
      // At most two model calls in a turn, however many pieces are tried: once spent, only the generator words a question.
      for (const attempt of [0, 1] as const) {
        if (modelCalls >= MAX_MODEL_CALLS) break;
        let raw: string;
        modelCalls++;
        try {
          raw = await complete({ plan, state, ctx, correction, attempt });
        } catch (err) {
          failures.push({ code: 'model_error', detail: err instanceof Error ? err.message : 'model call failed' });
          break;
        }
        const cleaned = cleanQuestion(raw);
        // The optional acknowledgement: kept only when allowed and valid; otherwise the reply is just the question (cleanQuestion cuts to it).
        const split = ackAllowed(def, state, messages) ? splitClause(cleanQuestion(raw, true) ?? '') : null;
        const fail = cleaned === null ? ({ code: 'filler', detail: 'opens with filler' } as Failure) : validateQuestion(cleaned, { def, ctx, plan, state });
        if (cleaned !== null && !fail) {
          // The model's clause when it wrote a valid one; else, after a personal disclosure, the guide's own: a fact of theirs, validated by the same code check.
          const modelAck = split && split.question === cleaned && validAck(split.clause, state.lastAnswer ?? '') ? `${split.clause.replace(/[.,]+$/, '')}. ` : '';
          const own = !modelAck && ackAllowed(def, state, messages) ? def.ackClause?.(state, ctx) ?? null : null;
          const ack = modelAck || (own && validAck(own, state.lastAnswer ?? '') ? `${own.replace(/[.,]+$/, '')}. ` : '');
          return done(`${ack}${cleaned}`, attempt === 0 ? 'model' : 'retry');
        }
        const failed: Failure = { ...fail!, wording: cleaned ?? raw };
        failures.push(failed);
        correction = correctionFor(failed, plan, state, ctx);
      }
      const q = generateQuestion(def, ctx, plan, state, ackAllowed(def, state, messages));
      if (q) {
        // The guide's own acknowledgement after a personal disclosure goes in front of a generated question too (never twice: ackAllowed).
        const own = ackAllowed(def, state, messages) && !/^[^?¿]*[.!]\s/.test(q) ? def.ackClause?.(state, ctx) ?? null : null;
        return done(own && validAck(own, state.lastAnswer ?? '') ? `${own.replace(/[.,]+$/, '')}. ${q}` : q, 'generator');
      }
    }
    // No wording passes: move to the next open piece, then hand off.
    skip.push(plan.piece);
  }
}
