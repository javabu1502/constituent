/**
 * One turn of the /contact guide, as a function the route and the quality
 * harness both call. The model words the questions and writes the hand-off
 * block; code decides which turn this is, checks every line the model wrote
 * (contact-guide-guards.ts) and repairs the hand-off payload.
 *
 * What the code does when a model line fails twice: if an ask exists it hands
 * off, else it sends the one fixed ask question. It never sends a fixed
 * question about the person's own life.
 */
import { extractJSON } from './claude';
import { CRISIS_RE, crisisIsDanger, type CrisisJudge } from './crisis-check';
import { CRISIS as CRISIS_LINES } from './campaign-guide-state';
import { appendToSystem, type SystemPrompt } from './system-blocks';
import { assessContactNeeds, questionAlreadyAnswered, type NeedsCaller } from './contact-guide-needs';
import { campaignGuideProgress } from './campaign-interview-prompt';
import { classifyAnswer } from './answer-kind';
import { guardedContactQuestion, templatedQuestion, type GuardTrace } from './contact-guide-reply';
import { SAY_LINES, questionIntent, hasConcreteRequest, pieceState, type QuestionIntent } from './guide-questions';
import { tryParseInterviewResult, type InterviewResult } from './interview-handoff';
import { INTERVIEW_HANDOFF_PREFILL, INTERVIEW_MAX_FOLLOW_UPS, buildInterviewSystemBlocks, buildQuestionOnlySystem, contactNeedsCanMatter, interviewPieces, planInterviewReply, type InterviewPieces } from './interview-system-prompt';
import {
  answerBackLine,
  asksHowItWorks,
  fixedOpenStakeQuestion,
  howItWorksLine,
  askFromTheirWords,
  askQuestionReplies,
  isPureHedge,
  secondAskQuestion,
  isQuestionToGuide,
  labelFault,
  latestLanguage,
  renderHandoff,
  repairHandoff,
} from './contact-guide-guards';

type Msg = { role: 'user' | 'assistant'; content: string };

export interface ContactTurnDeps {
  /** One model call for the guide. Returns the whole reply, a prefill included. */
  complete: (system: SystemPrompt, messages: Msg[], maxTokens: number, prefill?: string) => Promise<string>;
  /** Overrides for the two small checks (tests and the harness). */
  needsCall?: NeedsCaller;
  answeredCall?: NeedsCaller;
  /** The crisis check (a model call). Omitted, or failing, a crisis word counts as danger. */
  crisisCall?: CrisisJudge;
}

export type ContactTurnKind = 'none' | 'say' | 'question' | 'handoff';

export interface ContactTurn {
  kind: ContactTurnKind;
  /** What the person sees, or null for "send nothing". */
  text: string | null;
  /** Where the line came from: model, retry (the model's second try), fixed (code), handoff. */
  source: string;
  /** Every guard hit and payload repair, in order, with the exact words. */
  trace: string[];
  /** The piece states the turn acted on, for the harness. */
  pieces: InterviewPieces;
}

export async function contactGuideTurn(messages: ReadonlyArray<Msg>, deps: ContactTurnDeps): Promise<ContactTurn> {
  const discarded: QuestionIntent[] = [];
  const typed = messages as Msg[];
  const ownTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const progress = campaignGuideProgress(messages);
  // Skipped when the person is revising a hand-off already shown: nothing reads the flags then.
  // Only an ask reply that is the person's latest message is judged: a later turn never re-asks.
  const allAskReplies = askQuestionReplies(messages);
  const latestOwn = (messages.filter((m) => m.role === 'user').pop()?.content ?? '').trim();
  const askReplies = allAskReplies.length > 0 && allAskReplies[allAskReplies.length - 1] === latestOwn ? allAskReplies : [];
  // The needs call and the crisis check below are independent (neither result decides whether the other runs), so they run together.
  const lastOwn = ownTurns[ownTurns.length - 1] ?? '';
  const triggered = CRISIS_RE.test(lastOwn);
  const [needs, danger] = await Promise.all([
    progress.words > 0 && contactNeedsCanMatter(messages) ? assessContactNeeds(ownTurns, deps.needsCall, askReplies[askReplies.length - 1]) : Promise.resolve(null),
    triggered ? (deps.crisisCall ? crisisIsDanger(messages, deps.crisisCall) : Promise.resolve(true)) : Promise.resolve(false),
  ]);
  // The reply to the ask question was only a description of their situation (judged, not matched). It is kept as their reason; the request is asked once more, once only.
  const askNotRequest = needs?.askIsRequest === false && askReplies.length > 0;
  const askedTimes = messages.filter((m, i) => i > 0 && m.role === 'assistant' && questionIntent(m.content) === 'ask').length;
  // Questions already put to them. One they answered with a question back ("who will this go to?") was not answered, so it may be asked again.
  const earlier = messages
    .map((m, i) => ({ m, i }))
    .filter(({ m, i }) => i > 0 && m.role === 'assistant' && !isQuestionToGuide(messages.slice(i + 1).find((x) => x.role === 'user')?.content ?? ''))
    .map(({ m }) => m.content);
  const lang = latestLanguage(ownTurns);
  const howAsked = asksHowItWorks(ownTurns[ownTurns.length - 1] ?? '');
  // "Not sure how this works" gets the one fixed sentence below, not a model answer.
  const questionBack = isQuestionToGuide(ownTurns[ownTurns.length - 1] ?? '') && !howAsked;
  const trace: string[] = [];
  const guardTrace: GuardTrace[] = [];
  const flush = () => {
    for (const g of guardTrace) trace.push(g.fault ? `guard ${g.stage}: rejected "${g.text}" (${g.fault.code}: "${g.fault.quoted}")` : `guard ${g.stage}: passed`);
    guardTrace.length = 0;
  };

  // A crisis word is only a trigger: a check says whether they are in danger now or describing something that happened.
  // Danger puts the resources line in front of this turn; the turn goes on either way.
  const crisisLine = danger ? CRISIS_LINES[lang] : null;
  // The wording calls are told what was decided, so the model does not write its own resources reply.
  const note = `\n\n## SAFETY CHECK DONE\nA safety check already ran on their last message. ${danger ? 'The app has already sent the crisis resources line.' : 'No crisis resources are needed.'} Do not write resources, hotline numbers or a safety reply. Carry on with the conversation as instructed.`;
  const complete: ContactTurnDeps['complete'] = (system, msgs, maxTokens, prefill) => deps.complete(triggered ? appendToSystem(system, note) : system, msgs, maxTokens, prefill);
  const done = (t: Omit<ContactTurn, 'pieces'>): ContactTurn => {
    if (crisisLine) {
      // The client leaves the chat screen when a hand-off parses, so a hand-off turn sends the line alone; the next turn carries on.
      const alone = t.text === null || t.kind === 'handoff';
      trace.push(alone && t.kind === 'handoff' ? 'crisis check: danger, resources line sent alone (hand-off held for the next turn)' : 'crisis check: danger, resources line sent first');
      t = { ...t, kind: t.kind === 'none' || t.kind === 'handoff' ? 'say' : t.kind, text: alone ? crisisLine : `${crisisLine} ${t.text}` };
    }
    return { ...t, pieces: interviewPieces(messages, needs, discarded) };
  };
  // A candidate question whose answer is already in the transcript is
  // discarded, its piece is closed, and the next missing piece is asked.
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = planInterviewReply(messages, needs, discarded, questionBack);
    const { decision, system } = plan;
    if (decision.mode === 'say') {
      if (!decision.say) return done({ kind: 'none', text: null, source: 'none', trace });
      return done({ kind: 'say', text: SAY_LINES[lang][decision.say], source: 'fixed', trace });
    }
    if (askNotRequest && askedTimes < 2 && decision.reason !== 'revising') {
      trace.push(`ask reply was a description, not a request: "${askReplies[askReplies.length - 1]}" kept as their reason, request asked once more`);
      return done({ kind: 'question', text: secondAskQuestion(lang), source: 'fixed', trace });
    }
    if (decision.mode === 'handoff') return finishHandoff(plan, discarded);
    const reply = await guardedContactQuestion({
      earlier,
      facts: decision.facts,
      expect: ({ issue: 'topic', ask: 'ask', personal: 'personal', detail: 'detail', unknown: null } as const)[decision.missing ?? 'unknown'],
      ownTurns,
      lang,
      questionBack,
      ackSentence: Boolean(decision.sayOther),
      styleFallsBack: decision.missing !== 'personal' && decision.missing !== 'detail',
      trace: guardTrace,
      parse: decision.missing === 'personal' ? parseStakeReply : undefined,
      // A stake or detail question is written with its own short prompt that never mentions the hand-off, so the model cannot answer with the block.
      call: (extra) => {
        const base: SystemPrompt = decision.missing === 'personal' || decision.missing === 'detail'
          ? buildQuestionOnlySystem(decision.missing, { facts: decision.facts, happened: needs?.happened, questionBack, lang, asked: earlier.slice(-3) })
          : system;
        return complete(extra ? appendToSystem(base, `\n\n## CORRECTION\n${extra}`) : base, typed, 300);
      },
      // Only an ask question is checked against their words (a model call): it counts as answered only when they literally hold a concrete request. Stake and detail questions are checked in code (stated fact).
      isAnswered: async (q) => (questionIntent(q) === 'ask' && hasConcreteRequest(ownTurns.join('\n')) ? questionAlreadyAnswered(q, ownTurns, deps.answeredCall) : false),
    });
    const retried = guardTrace.some((g) => g.stage === 'retry');
    const assumedTwice = guardTrace.filter((g) => g.fault?.code === 'assumes').length >= 2;
    flush();
    if (reply !== null && typeof reply === 'object') {
      const intent = questionIntent(reply.answered);
      trace.push(`discarded as already answered: "${reply.answered}"`);
      if (intent && !discarded.includes(intent)) { discarded.push(intent); continue; }
      break; // cannot tell which piece it was: fall through
    }
    if (typeof reply === 'string') return done({ kind: 'question', text: decision.missing === 'issue' && howAsked && !/draft|borrador|redact/i.test(reply) ? `${howItWorksLine(lang)} ${reply}` : reply, source: retried ? 'retry' : 'model', trace });
    // The stake question assumed an act of theirs twice: the fixed open line, not a hand-off.
    if (assumedTwice && decision.missing === 'personal') {
      trace.push('stake question assumed something they never said twice: fixed open line sent');
      return done({ kind: 'question', text: fixedOpenStakeQuestion(lang), source: 'fixed', trace });
    }
    break; // failed twice
  }

  // The model's wording failed twice (or kept repeating). With an ask in
  // hand the guide hands off; without one it sends the one fixed ask question,
  // once. Never a fixed question about their own life.
  const last = planInterviewReply(messages, needs, discarded, questionBack);
  if (last.decision.mode === 'ask') {
    const st = pieceState(messages);
    const askExists = Boolean(askFromTheirWords(messages)) || st.asked.has('ask');
    const missing = last.decision.missing === 'issue' ? 'issue' : 'ask';
    if (missing === 'ask' && askExists) return finishHandoff(last, discarded);
    const line = templatedQuestion(missing, lang);
    trace.push(`fixed ${missing} question sent`);
    return done({ kind: 'question', text: questionBack ? `${answerBackLine(lang)} ${line}` : missing === 'issue' && howAsked ? `${howItWorksLine(lang)} ${line}` : line, source: 'fixed', trace });
  }
  return finishHandoff(last, discarded);

  async function finishHandoff(given: ReturnType<typeof planInterviewReply>, _discarded: QuestionIntent[]): Promise<ContactTurn> {
    void _discarded;
    // A question plan that gave up (the model's wording failed twice) hands off: the call then needs the hand-off directive and prefill, not the question's.
    const plan = given.decision.mode === 'handoff'
      ? given
      : { ...given, decision: { ...given.decision, mode: 'handoff' as const, missing: null, reason: 'budget' as const }, system: buildInterviewSystemBlocks(given.userTurns, false, { ...given.decision, mode: 'handoff', missing: null, reason: 'budget' }), prefill: INTERVIEW_HANDOFF_PREFILL };
    const revising = plan.decision.reason === 'revising';
    const raw = await complete(plan.system, typed, 600, plan.prefill);
    let block = tryParseInterviewResult(raw);
    // Not a block (the model asked something instead): what it said goes through unchanged.
    if (!block) return done({ kind: 'handoff', text: raw, source: 'handoff-unparsed', trace });
    // After a second ask, the first (description) exchange no longer stands for their ask.
    const askReplied = askQuestionReplies(messages);
    const firstDescription = askedTimes >= 2 && askReplied.length > 1;
    const ctxMessages = askedTimes >= 2 && askReplied.length > 1 ? withoutFirstAskExchange(messages) : messages;
    const ctx = { messages: ctxMessages, ownTurns, needsIssues: needs?.issues ?? [], stakeQuote: needs?.stakeQuote };
    const fault = labelFault(block, ctx);
    if (fault) {
      trace.push(`issue "${block.issue}" rejected: ${fault}`);
      const again = await complete(
        appendToSystem(plan.system, `\n\n## CORRECTION\nYour "issue" was "${block.issue}", and ${fault}. Write the whole block again. Make "issue" a noun phrase of at most 8 words that names the thing, using only words the person wrote, for example "library hours at the downtown branch" or "the weekend paratransit rides". Never a sentence, never a clause with a verb, never a list, never a person's name.`),
        typed,
        600,
        plan.prefill,
      );
      const second = tryParseInterviewResult(again);
      if (second) {
        const f2 = labelFault(second, ctx);
        trace.push(f2 ? `issue retry "${second.issue}" rejected: ${f2}` : `issue retry "${second.issue}" passed`);
        block = second;
      }
    }
    const repaired = repairHandoff(block, ctx);
    for (const c of repaired.changes) trace.push(`payload: ${c}`);
    const out: InterviewResult = { ...repaired.block };
    // They twice gave no request: the hand-off carries what they said as their reason and an empty ask, never a description as the ask.
    if (askNotRequest && askedTimes >= 2 && !revising) {
      trace.push('payload: no request given twice, ask left empty');
      out.ask = '';
    }
    // A decline ("honestly no clue", "i told you i dont know") is never the reason.
    {
      const kept = out.personalWhy.split(/(?<=[.!?])\s+/).filter((x) => !isPureHedge(x));
      if (kept.length !== out.personalWhy.split(/(?<=[.!?])\s+/).length) { trace.push('payload: a decline cut from personalWhy'); out.personalWhy = kept.join(' '); }
    }
    // Every description they gave in answer to the ask question is part of their reason, in their words, never discarded.
    if (firstDescription) {
      const parts = [out.personalWhy.trim()].filter(Boolean);
      const wanted = askNotRequest ? askReplied : askReplied.slice(0, 1);
      for (const d of wanted) {
        if (isPureHedge(d)) continue;
        // Not a description: the same request said again, or the request itself.
        const repeated = askReplied.some((r) => r !== d && (foldWords(r).includes(foldWords(d)) || foldWords(d).includes(foldWords(r))));
        const isAsk = Boolean(out.ask) && (foldWords(out.ask).includes(foldWords(d)) || foldWords(d).includes(foldWords(out.ask)));
        if (repeated && !askNotRequest) continue;
        if (isAsk) continue;
        if (parts.some((x) => coversText(x, d))) continue;
        parts.push(d);
      }
      if (parts.length > (out.personalWhy.trim() ? 1 : 0)) {
        trace.push('payload: personalWhy carries their description');
        out.personalWhy = parts.reduce((acc, x) => (acc ? `${acc}${/[.!?…]\s*$/.test(acc) ? ' ' : '. '}${x}` : x), '');
        if (out.suggestedTone === 'professional') out.suggestedTone = 'personal';
      }
    }
    // They never gave an ask and the ask question was never asked: ask it once before handing off.
    const st = pieceState(messages);
    const justWrote = ownTurns.some((t) => classifyAnswer(t) === 'just_write');
    if (!revising && !out.ask && !st.asked.has('ask') && !justWrote && progress.declines === 0 && progress.userTurns <= INTERVIEW_MAX_FOLLOW_UPS) {
      trace.push('hand-off held: no ask in their words, ask question sent first');
      return done({ kind: 'question', text: questionBack ? `${answerBackLine(lang)} ${templatedQuestion('ask', lang)}` : templatedQuestion('ask', lang), source: 'fixed', trace });
    }
    return done({ kind: 'handoff', text: renderHandoff(out), source: fault ? 'handoff-after-label-retry' : 'handoff', trace });
  }
}

/** The stake question's reply: {"question", "assumes"}; a reply that is not that object is taken as the question itself. */
export function parseStakeReply(raw: string): { text: string; assumes: string | null } {
  const o = extractJSON(raw) as { question?: unknown; assumes?: unknown } | null;
  if (o && typeof o.question === 'string' && o.question.trim()) {
    const a = typeof o.assumes === 'string' && o.assumes.trim() && !/^(null|none|n\/a)$/i.test(o.assumes.trim()) ? o.assumes.trim() : null;
    return { text: o.question.trim(), assumes: a };
  }
  return { text: raw, assumes: null };
}

/** The transcript without the first question about the ask and the reply to it. */
function withoutFirstAskExchange(messages: ReadonlyArray<Msg>): Msg[] {
  const i = messages.findIndex((m, k) => k > 0 && m.role === 'assistant' && questionIntent(m.content) === 'ask');
  if (i < 0) return [...messages];
  const j = messages.findIndex((m, k) => k > i && m.role === 'user');
  return messages.filter((_, k) => k !== i && k !== j);
}


/** Lower case, apostrophes removed, everything else that is not a letter or digit folded to one space ("won't" equals "wont"). */
function foldWords(t: string): string {
  return t.toLowerCase().replace(/['\u2019`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** `have` already holds `text`: the whole folded text, or most of its content words (a model paraphrase counts). */
function coversText(have: string, text: string): boolean {
  const h = foldWords(have);
  const t = foldWords(text);
  if (!t || h.includes(t)) return true;
  const words = t.split(' ').filter((w) => w.length > 3);
  if (words.length < 3) return false;
  const set = new Set(h.split(' '));
  return words.filter((w) => set.has(w)).length / words.length >= 0.7;
}
