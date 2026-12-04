/**
 * One campaign-guide turn, as one exported function. The route calls it; the
 * quality harness calls it directly.
 *
 * The model leads the interview: it reads the whole conversation and what the
 * proposal does, and writes each question (campaign-interview-prompt.ts). Code
 * does four things around it:
 *   1. the fixed lines: crisis, the redirect (an instruction or an accusation
 *      about a named person), the line for someone on the other side, the hand-off;
 *   2. when to stop: "just write it", two declines, nothing personal twice, the
 *      ceiling (3 questions, 4 for short answers), and the sufficiency judge,
 *      which is the only rule that says "enough" and ends the questions at once;
 *   3. the guards on the model's wording (campaign-guide-guards.ts): hard faults
 *      are retried, then one simpler third call, and never sent; style faults
 *      are retried once and the better wording is sent;
 *   4. "One more question." only when code knows the close follows.
 * There is no question template and no piece plan: when no wording passes, the
 * guide hands off, or asks the person to say more (never at the first question).
 *
 * Model calls per turn: the judge (1) and the wording (1, plus at most two retries).
 */
import { extractJSON } from './claude';
import { campaignCeiling, campaignGuideCtx, campaignGuideDef, campaignStop, VIEW_QUESTION_BROAD, isContraryToCampaign, type GuideSurface, type StopReason } from './campaign-guide-state';
import {
  checkCampaignReply, correctionText, declinedOf, hardOf, SIMPLE_INSTRUCTION, SIMPLE_VIEW_INSTRUCTION, styleOf,
  type CampaignGuardId, type CampaignViolation,
} from './campaign-guide-guards';
import {
  buildCampaignGuideBlocks, campaignJudgeInput, campaignLeavesPositionOpen, parseCampaignVerdict, CAMPAIGN_JUDGE_SYSTEM,
  type CampaignInterviewContext, type CampaignVerdict,
} from './campaign-interview-prompt';
import { deriveState, discloses, guideLanguage, hasFirstPersonSituation, hasRelation, hasSpecifics, specificsIn, specificCount, stanceIn, wordCount, type State } from './guide-engine';
import { guideSubject, openingQuestion, titleGuards } from './opening-question';
import { parseTalkingPoints } from './talking-points';
import { addQuestionMark, cleanReply, earlierGuideQuestions, hasQuestion, sameSubject, sentences, statedFacts, stripOpener, firstQuestionOnly } from './story-guide-guards';
import type { SystemBlock } from './system-blocks';

/** The sufficiency judge's call: the default generation model, JSON back as text. */
export type CampaignJudge = (system: string, user: string) => Promise<string>;

export type Stance = 'support' | 'oppose' | 'undecided' | null | undefined;

export interface CampaignGuideCampaign extends CampaignInterviewContext {
  campaign_type?: string | null;
  story_prompt?: string | null;
}

export interface Transcript {
  role: 'user' | 'assistant';
  content: string;
}

/** What the caller supplies: put these blocks and messages to the model, return its text. `feature` names the call in the usage log. */
export type CampaignComplete = (system: SystemBlock[], messages: Transcript[], feature: string) => Promise<string>;

export type TurnKind = 'question' | 'handoff' | 'say';
export type FixedLine = 'crisis' | 'redirect' | 'contrary' | 'need_more' | 'handoff';
/** model: the first wording; retry: the second; simple: the third, simpler call; fixed: a line code wrote. */
export type Source = 'model' | 'retry' | 'simple' | 'fixed';

export interface GuardHit {
  guard: CampaignGuardId;
  tier: 'hard' | 'style';
  wording: string;
  why: string;
  /** 1 = the first wording, 2 = the retry, 3 = the simpler third call. */
  attempt: 1 | 2 | 3;
}

export interface CampaignTurn {
  reply: string;
  kind: TurnKind;
  /** Which fixed line this is, when it is one. */
  fixed: FixedLine | null;
  source: Source;
  /** Why the questions stopped, when this reply ends them. */
  closeReason: string | null;
  /** Every wording a guard rejected. */
  hits: GuardHit[];
  /** What code did when no wording could be sent: 'need_more' or 'handoff'. */
  fallback: string | null;
  calls: { wording: number; judge: number };
  /** Questions asked so far (this one not counted) and the ceiling now. */
  questions: number;
  ceiling: number;
  /** What the judge said, or null when it was not asked or its answer was no verdict. */
  judged: CampaignVerdict | null;
  judgeNote: string | null;
  state: State;
}

/** Spanish and English both carry the campaign's own words for the guards: a topic named there is raised. */
function campaignText(c: CampaignGuideCampaign, topic: string | null | undefined): string {
  return [c.headline, c.description, c.ask ?? '', c.bill_ref ?? '', topic ?? '', c.story_prompt ?? '', ...parseTalkingPoints(c.message_template)].join(' ');
}

/** The engine context for a campaign and a transcript: language, subject, the facts the lines depend on. */
export function campaignGuideContext(campaign: CampaignGuideCampaign, stance: Stance, topic: string | null | undefined, messages: ReadonlyArray<Transcript>, surface: GuideSurface = 'page') {
  const own = messages.filter((m) => m.role === 'user').map((m) => m.content);
  return campaignGuideCtx({
    lang: guideLanguage(own, campaign.language === 'es' ? 'es' : 'en'),
    // The topic phrase, else the short bill reference, else "this". Never the long bill title.
    subject: guideSubject({ topic, billRef: campaign.bill_ref }),
    flags: { positionOpen: campaignLeavesPositionOpen(campaign, stance), openingQuestion: !!openingQuestion(campaign), contrary: isContraryToCampaign(messages, campaign), campaignOpposes: campaign.direction === 'oppose', surfaceEmbed: surface === 'embed', surfaceCustom: surface === 'custom' },
    ref: campaign.bill_ref?.trim() || null,
    headline: campaign.headline,
    org: campaign.org_name ?? null,
    forbidden: titleGuards(campaign.bill_title),
  });
}

/** The first wording call answers {question, assumes}; a plain-text answer is taken as the question. */
function parseWording(raw: string): { question: string; assumes: string | null } {
  const j = extractJSON(raw) as { question?: unknown; assumes?: unknown } | null;
  let question = typeof j?.question === 'string' ? j.question : '';
  if (!question) question = raw.match(/"question"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? raw;
  const a = typeof j?.assumes === 'string' ? j.assumes.trim() : '';
  return { question, assumes: a && !/^(null|none|nothing|n\/a|no)$/i.test(a) ? a : null };
}

/** A Spanish question opens with ¿ (the model sometimes leaves it off). */
function spanishMarks(text: string, lang: 'en' | 'es'): string {
  if (lang !== 'es' || sentences(text).length !== 1) return text;
  const t = text.trim();
  return /\?\s*$/.test(t) && !t.startsWith('¿') ? `¿${t}` : t;
}

/** The question alone: a statement before it or a sentence after it is dropped. */
function questionOnly(text: string): string {
  const parts = sentences(text);
  if (parts.length < 2) return text;
  return parts.find(hasQuestion) ?? text;
}

/** Something personal in what they wrote: a relation, their own life, a number, a place. */
const personalIn = (t: string): boolean => hasRelation(t) || hasFirstPersonSituation(t) || hasSpecifics(t);

export async function campaignGuideTurn(opts: {
  campaign: CampaignGuideCampaign;
  stance: Stance;
  topic: string | null | undefined;
  messages: ReadonlyArray<Transcript>;
  complete: CampaignComplete;
  /** Omit and the turn has no sufficiency judge (it asks until a stop rule ends the questions). */
  judge?: CampaignJudge;
  /** Where the guide runs; decided by the server component, passed through the client. */
  surface?: GuideSurface;
}): Promise<CampaignTurn> {
  const { campaign, stance, topic, messages, complete, judge } = opts;
  const ctx = campaignGuideContext(campaign, stance, topic, messages, opts.surface ?? 'page');
  const lang = ctx.lang;
  const state = deriveState(campaignGuideDef, ctx, messages);
  const questions = state.counters.questions;
  const ceiling = campaignCeiling(state.answers);
  const hits: GuardHit[] = [];
  const calls = { wording: 0, judge: 0 };
  let judged: CampaignVerdict | null = null;
  let judgeNote: string | null = null;
  let fallback: string | null = null;
  const done = (reply: string, kind: TurnKind, fixed: FixedLine | null, source: Source, closeReason: string | null = null): CampaignTurn => ({
    reply, kind, fixed, source, closeReason, hits, fallback, calls, questions, ceiling, judged, judgeNote, state,
  });
  const lines = campaignGuideDef.lines;
  const handoff = (reason: string) => done(lines.handoff[lang], 'handoff', 'handoff', 'fixed', reason);

  // 1. Fixed lines, no model.
  const lastUser = state.users[state.users.length - 1];
  if (lastUser?.kind === 'crisis') return done(lines.crisis[lang], 'say', 'crisis', 'fixed', 'crisis');
  if (lastUser?.kind === 'redirect') return done(lines.redirect(ctx), 'say', 'redirect', 'fixed');
  if (ctx.flags.contrary && lines.contrary) return done(lines.contrary(ctx), 'say', 'contrary', 'fixed', 'contrary');

  // 2. Stop rules code can see: just write it, two declines, nothing personal twice, the promised last question, the ceiling.
  const stop: StopReason | null = campaignStop(messages);
  if (stop) return handoff(stop);

  // 3. The judge, the only rule that says "enough": every turn that reaches here, a short opening included.
  if (judge) {
    calls.judge = 1;
    try {
      judged = parseCampaignVerdict(await judge(CAMPAIGN_JUDGE_SYSTEM, campaignJudgeInput(campaign, stance, messages, declinedOf([{ role: 'assistant', content: '' }, ...messages]), questions)));
      if (!judged) judgeNote = 'invalid or incomplete JSON';
    } catch (err) {
      judgeNote = err instanceof Error ? err.message : 'judge call failed';
    }
  }

  // Where they stand, on an open weigh-in: said in their words, asked, or declined. The letter states no position without it, so the view is asked before the close when there is room.
  const open = campaignLeavesPositionOpen(campaign, stance);
  const viewAsked = earlierGuideQuestions(messages).some((q) => VIEW_QUESTION_BROAD.test(q));
  // The judge reads a side off their own lines on an open weigh-in ("members of Congress should not be trading stocks"), as well as the markers.
  const viewKnown = state.users.some((u) => u.kind === 'answer' && stanceIn(u.text) !== null) || viewAsked || !!judged?.view;
  const askView = open && !viewKnown;

  // A first message that is complete in itself closes with no question; anything thinner is asked about, whatever the judge says.
  const firstComplete = state.openingComplete || (state.counters.answerWords >= 30 && specificCount(specificsIn(state.answers.join(' '))) > 0 && state.answers.some(personalIn));
  let hint: string | null = null;
  if (judged?.enough) {
    if (questions > 0 || firstComplete) {
      if (!askView) return handoff('judge');
    } else {
      judgeNote = 'judge said enough on a thin opening: asked instead';
    }
  } else if (judged) {
    hint = judged.next;
  } else if (judge && questions >= 2) {
    // The judge gave no verdict: after two questions, the draft is the person's to press.
    return handoff('judge_failed');
  }

  // 4. The model writes the question; the guards check it.
  const last = lastUser?.text ?? '';
  const asked = earlierGuideQuestions(messages);
  const left = Math.max(1, ceiling - questions);
  const lastSlot = questions + 1 >= ceiling;
  // The view is asked after at least one question built on their answer, never as the first question.
  const mustAskView = askView && questions > 0 && (judged?.enough === true || lastSlot);
  const blocks = buildCampaignGuideBlocks({ ...campaign, topic, opening_question: openingQuestion(campaign) }, stance, {
    asked,
    declined: declinedOf([{ role: 'assistant', content: '' }, ...messages]),
    facts: statedFacts(messages),
    left,
    terse: !!last && wordCount(last) < 8,
    hardship: discloses(last),
    hint,
    askView: mustAskView,
    lang,
  });
  const turns = messages.map((m) => ({ role: m.role, content: m.content }));
  const gctx = { messages, lang, campaignText: campaignText(campaign, topic), openingQuestion: openingQuestion(campaign), forbidden: ctx.forbidden };

  interface Cand { text: string; v: CampaignViolation[] }
  const evaluate = (raw: string): Cand => {
    const w = parseWording(raw);
    let text = spanishMarks(addQuestionMark(cleanReply(w.question)), lang);
    let v = checkCampaignReply(text, gctx);
    // Repairs instead of rejections: a stripped opener, the first of two questions.
    // (the story guide's opener repair cuts at the first comma, so it is only used on a one-sentence reply: "That sounds hard, what happened next?")
    for (const fix of [(x: string) => (sentences(x).length === 1 ? stripOpener(x) : x), firstQuestionOnly]) {
      if (!v.some((x) => x.tier === 'style')) break;
      const next = fix(text);
      if (next !== text) {
        const nv = checkCampaignReply(next, gctx);
        if (hardOf(nv).length <= hardOf(v).length && nv.length < v.length) { text = next; v = nv; }
      }
    }
    if (w.assumes) v = [...v, { guard: 'k', tier: 'hard', quote: w.assumes.slice(0, 140), why: `the question takes for granted something of theirs they did not say: "${w.assumes.slice(0, 100)}". Ask the open form instead (what happened, how often, how many)` }];
    if (mustAskView && !VIEW_QUESTION_BROAD.test(text)) v = [...v, { guard: 'a', tier: 'hard', quote: text.slice(0, 100), why: 'this question has to ask where they stand on the question, in one open question' }];
    return { text, v };
  };
  const hard = (c: Cand) => hardOf(c.v).length > 0;
  const log = (c: Cand, attempt: 1 | 2 | 3) => { for (const x of c.v) hits.push({ guard: x.guard, tier: x.tier, wording: x.quote, why: x.why, attempt }); };
  const better = (a: Cand, b: Cand) => (styleOf(b.v).length <= styleOf(a.v).length ? b : a);
  const call = async (extra: string | null, feature: string): Promise<Cand | null> => {
    calls.wording++;
    try {
      return evaluate(await complete(extra ? [...blocks, { text: extra }] : blocks, turns, feature));
    } catch {
      return null;
    }
  };

  let sent: Cand | null = null;
  let source: Source = 'model';
  const c1 = await call(null, 'campaign-interview');
  if (c1 && !c1.v.length) sent = c1;
  else {
    if (c1) log(c1, 1);
    const c2 = await call(c1 ? correctionText(c1.v, hard(c1) ? null : c1.text) : null, 'campaign-interview-retry');
    if (c2?.v.length) log(c2, 2);
    if (c1 && !hard(c1) && c2 && !hard(c2)) {
      // Style only on both sides (or clean on the second): the first wording's subject is kept; otherwise the better one.
      sent = !c2.v.length ? (sameSubject(c1.text, c2.text) ? c2 : c1) : !sameSubject(c1.text, c2.text) ? c1 : better(c1, c2);
      source = sent === c1 ? 'model' : 'retry';
    } else if (c2 && !hard(c2)) {
      sent = c2;
      source = 'retry';
    } else if (c1 && !hard(c1)) {
      sent = c1;
      source = 'model';
    } else {
      // Both failed a hard rule (or the call failed): one more call, simpler. Never sent while it fails.
      const c3 = await call(mustAskView ? SIMPLE_VIEW_INSTRUCTION : SIMPLE_INSTRUCTION, 'campaign-interview-simple');
      if (c3?.v.length) log(c3, 3);
      if (c3 && !hard(c3)) {
        sent = c3;
        source = 'simple';
      }
    }
  }

  // No wording could be sent. Never a template: the hand-off once a question was asked, else one invitation to say more.
  if (sent === null) {
    if (questions > 0 || state.counters.needMore > 0) {
      fallback = 'handoff';
      return handoff('guard_fallback');
    }
    fallback = 'need_more';
    return done(lines.needMore[lang], 'say', 'need_more', 'fixed', 'guard_fallback, nothing asked yet');
  }

  const q = questionOnly(sent.text);
  const text = q.charAt(0).toUpperCase() + q.slice(1);
  // "One more question." only where the close follows whatever they reply: the ceiling's last slot.
  if (lastSlot && !state.counters.wroteIt && lines.lastQuestion) return done(`${lines.lastQuestion[lang]} ${text}`, 'question', null, source);
  return done(text, 'question', null, source);
}
