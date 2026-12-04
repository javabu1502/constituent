/**
 * One /contact guide turn, as one exported function. The route calls it; the
 * quality harness calls it directly. It picks the definition (policy or
 * casework), lets the engine plan and validate the turn, and supplies the one
 * thing the engine cannot: the model call that words a planned question.
 *
 * Model calls per turn: 0 when code sends a fixed line or the hand-off, one
 * judge call once the person has answered a question (or a long first message),
 * one for the wording, one more only when the first wording fails a validator,
 * and never more (a second failure falls to the code-built generator).
 */
import { ackAllowed, contentStems, deriveState, guideLanguage, isCrisis, runTurn, type Plan, type Source, type State, type Failure } from './guide-engine';
import { buildContactHandoff, handoffBlock } from './contact-handoff-block';
import { CONTACT_HANDOFF_PATTERN, SAY_LINES, contactGuideCtx, contactGuideDef, contactMode, detailWorthAsking, nextSayLine } from './contact-guide-state';
import { getJurisdiction, selectLevels } from './issue-jurisdiction';
import type { InterviewResult } from './interview-handoff';
import { buildContactBlocks } from './interview-system-prompt';
import type { SystemBlock } from './system-blocks';

export interface Transcript {
  role: 'user' | 'assistant';
  content: string;
}

/** What the caller supplies: put these blocks and messages to the model, return its text. */
export type ContactComplete = (system: SystemBlock[], messages: Transcript[]) => Promise<string>;
/** The sufficiency judge's call: the default generation model, JSON back as text. */
export type ContactJudge = (system: string, user: string) => Promise<string>;

export interface ContactTurn {
  /** `say` is a fixed line from code (the write-it question, the few-words line); `none` sends nothing (HTTP 204). */
  kind: 'question' | 'handoff' | 'say' | 'none';
  reply: string | null;
  source: Source;
  modelCalls: number;
  judgeCalls: number;
  plan: Plan | null;
  state: State | null;
  failures: Failure[];
  mode: 'policy' | 'casework';
  /** The hand-off payload, when the turn is the hand-off. */
  payload: InterviewResult | null;
}

const officialsFor = (issue: string): string => selectLevels(getJurisdiction(issue)).slice().sort().join(',');

export async function contactGuideTurn(opts: { messages: ReadonlyArray<Transcript>; complete: ContactComplete; judge?: ContactJudge }): Promise<ContactTurn> {
  const { messages, complete, judge } = opts;
  const own = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const lang = guideLanguage(own, 'en');
  const first = deriveState(contactGuideDef, contactGuideCtx({ lang, mode: { def: contactGuideDef, casework: false, level: null, subject: null, focus: null, other: null } }), messages);
  const mode = contactMode(first.answers, officialsFor);
  const base = { source: 'code' as Source, modelCalls: 0, judgeCalls: 0, failures: [] as Failure[], mode: mode.casework ? ('casework' as const) : ('policy' as const), payload: null };
  const last = first.users[first.users.length - 1];
  const revising = messages.some((m) => m.role === 'assistant' && CONTACT_HANDOFF_PATTERN.test(m.content));

  // Nothing but declines or "just write it" so far: no hand-off is possible, so code says what is needed, and then nothing.
  const issueKnown = first.answers.some((a) => contentStems(a).length >= 1);
  if (!issueKnown && !(last && (last.kind === 'crisis' || last.kind === 'redirect')) && !isCrisis(own[own.length - 1] ?? '')) {
    const say = nextSayLine(messages);
    return say ? { ...base, kind: 'say', reply: SAY_LINES[lang][say], plan: null, state: first } : { ...base, kind: 'none', reply: null, plan: null, state: first };
  }

  const ctx = contactGuideCtx({ lang, mode, detailWorth: detailWorthAsking(first.answers, first.asked.filter((a) => !a.synthetic).map((a) => a.text)) });
  const turnMessages = messages as Transcript[];
  const handoff = (state: State, plan: Plan | null): ContactTurn => {
    const payload = buildContactHandoff(state, { focus: mode.focus, other: mode.other, casework: mode.casework });
    return { ...base, kind: 'handoff', reply: handoffBlock(payload), plan, state, payload };
  };
  if (revising) return handoff(deriveState(mode.def, ctx, messages), null);

  const judgeContext = `## CONTEXT\nA person writing to their elected officials, with no campaign. ${mode.casework ? 'They have their own case with an agency.' : 'They are writing about an issue.'}${mode.focus ? ` They named two issues for different officials; this letter is about "${mode.focus}".` : ''}`;
  const turn = await runTurn({
    def: mode.def,
    ctx,
    messages,
    judgeContext,
    judge: judge ? (req) => judge(req.system, req.user) : undefined,
    complete: (req) =>
      complete(
        buildContactBlocks({ plan: req.plan, state: req.state, subject: ctx.subject, correction: req.correction, ack: ackAllowed(mode.def, req.state, messages), focus: mode.focus, casework: mode.casework }),
        turnMessages,
      ),
  });
  const common = { ...base, source: turn.source, modelCalls: turn.modelCalls, judgeCalls: turn.judgeCalls, plan: turn.plan, state: turn.state, failures: turn.failures };
  if (turn.kind === 'handoff') {
    const h = handoff(turn.state, turn.plan);
    return { ...h, source: turn.source, modelCalls: turn.modelCalls, judgeCalls: turn.judgeCalls, failures: turn.failures };
  }
  // A fixed question (the one for a person who said "just write it") and every other code-sent line is `say`.
  if (turn.kind === 'say' || (turn.plan.kind === 'question' && turn.plan.fixed)) return { ...common, kind: 'say', reply: turn.reply, payload: null };
  return { ...common, kind: 'question', reply: turn.reply, payload: null };
}
