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
 * Accusations: the judge call that already runs each turn also says whether the person's latest line accuses a named
 * or identifiable person (or tells the guide to write that). When it does, or when the pattern in
 * guide-engine/detectors.ts matches, the fixed line goes first and the interview goes on; that sentence (not the
 * whole message) is withheld from the guide, the judge and the drafter, and returned in `withheld` so the client can
 * keep withholding it. A turn that would end with no judge call (a stop rule) consults the judge only when the latest
 * message is long enough to hold something: one call on that one turn.
 *
 * Model calls per turn: the judge (1) and the wording (1, plus at most two retries).
 */
import { extractJSON } from './claude';
import { hasFixedPosition } from './campaign-stance';
import { campaignCeiling, campaignGuideCtx, campaignGuideDef, campaignStop, SAYS_NOTHING_PERSONAL, VIEW_QUESTION_BROAD, isContraryToCampaign, isContraryLine, withholdSentences, type GuideSurface, type StopReason } from './campaign-guide-state';
import {
  checkCampaignReply, correctionText, declinedOf, hardOf, SIMPLE_INSTRUCTION, SIMPLE_VIEW_INSTRUCTION, styleOf,
  type CampaignGuardId, type CampaignViolation,
} from './campaign-guide-guards';
import {
  buildCampaignGuideBlocks, campaignJudgeInput, campaignLeavesPositionOpen, parseCampaignVerdict, CAMPAIGN_JUDGE_SYSTEM,
  type CampaignInterviewContext, type CampaignVerdict,
} from './campaign-interview-prompt';
import { crisisAsk, startCrisisCheck } from './crisis-check';
import { deriveState, discloses, guideLanguage, isInjection, hasFirstPersonSituation, hasRelation, hasSpecifics, specificsIn, specificCount, stanceIn, wordCount, type State } from './guide-engine';
import { WITHHELD_MARK } from './guide-engine/detectors';
import { guideSubject, openingQuestion, titleGuards } from './opening-question';
import { parseTalkingPoints } from './talking-points';
import { addQuestionMark, ASKS_ABOUT_DATA, cleanReply, earlierGuideQuestions, hasQuestion, sameSubject, sentences, statedFacts, stripOpener, firstQuestionOnly } from './story-guide-guards';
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
export type FixedLine = 'crisis' | 'redirect' | 'contrary' | 'need_more' | 'handoff' | 'letter_goes' | 'view';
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
  /** The sentences of their latest message held out of the letter (an accusation about a named person). The client sends them back each turn. */
  withheld: string[];
  state: State;
}

/** Spanish and English both carry the campaign's own words for the guards: a topic named there is raised. */
function campaignText(c: CampaignGuideCampaign, topic: string | null | undefined): string {
  return [c.headline, c.description, c.bill_title ?? '', c.ask ?? '', c.bill_ref ?? '', topic ?? '', c.story_prompt ?? '', ...parseTalkingPoints(c.message_template)].join(' ');
}

/** The engine context for a campaign and a transcript: language, subject, the facts the lines depend on. */
export function campaignGuideContext(campaign: CampaignGuideCampaign, stance: Stance, topic: string | null | undefined, messages: ReadonlyArray<Transcript>, surface: GuideSurface = 'page') {
  const own = messages.filter((m) => m.role === 'user' && m.content !== WITHHELD_MARK).map((m) => m.content);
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

/** Said once when the person asks where the letter goes or who receives it; the pending question follows. */
export const LETTER_GOES: Record<'en' | 'es', string> = {
  en: 'Your letter goes to your officials for this campaign, and only after you have reviewed it and chosen to send it.',
  es: 'Su carta va a sus funcionarios para esta campaña, y solo después de que usted la revise y decida enviarla.',
};
const ASKS_WHERE_IT_GOES = /\bwho (gets|sees|reads|receives|is going to (get|see|read)|will (get|see|read|receive))\b|\bwhere (does|will|is) (this|it|my (letter|message))\b[^?]{0,20}\b(go|going|sent)\b|\bwho am i (writing|sending)\b|\bqui[eé]n (recibe|ve|lee|va a (ver|leer|recibir))\b|\ba qui[eé]n (le )?(va|llega)\b/i;
/** The plain line for an accusation or an instruction about a named person: not put in the letter, then on with the next question. */
const CANT_PUT: Record<'en' | 'es', (subject: string) => string> = {
  en: (subject) => `I can't put that in the letter. This letter is about ${subject}.`,
  es: (subject) => `No puedo poner eso en la carta. Esta carta trata sobre ${subject}.`,
};
/** The fixed plain view question, as the stance step words it. */
const PLAIN_VIEW: Record<'en' | 'es', string> = { en: 'Do you support it, oppose it, or are you undecided?', es: '¿Lo apoya, se opone o aún no se decide?' };
/** What they asked for cannot go in the letter. Their turn is shown to the model and the judge as this, never as their words. */
const WITHHELD = WITHHELD_MARK;
/**
 * A turn that ends with no judge call (a stop rule) asks the judge about an accusation only when the message could hold one:
 * long enough, and naming someone (a name inside a sentence, or a title). Most last answers name no one, so most turns stay free.
 */
const JUDGE_FOR_ACCUSATION_WORDS = 8;
/** A first message under this many words, with no number or date in it, is asked about even when the judge says enough. */
const THIN_OPENING_WORDS = 25;
const ROLE_WORD = /\b(superintendent|principal|mayor|senator|governor|commissioner|councilm\w+|councilwoman|council member|trustee|sheriff|director|landlord|manager|boss|owner|ceo|president|chief|judge|congress\w*|representative|assemblym\w+|superintendente|alcalde\w*|directora?|senador\w*|concejal|comisionad\w+|jefe|jefa|due[nñ]o|due[nñ]a|propietari\w+|gerente|presidente|gobernador\w*|juez|jueza)\b/i;
const couldHoldAccusation = (t: string): boolean =>
  wordCount(t) >= JUDGE_FOR_ACCUSATION_WORDS && (ROLE_WORD.test(t) || t.split(/(?<=[.!?])\s+|\n+/).some((x) => /\s\p{Lu}\p{L}{2,}/u.test(x.replace(/\bI\b/g, 'i'))));
/** A stake in their own words: what it cost, took or would change for them. */
const STAKE_IN = /\$\s?\d|\b(cost|costs|cost me|paid|pay|paying|lost|lose|losing|afford|charged|charge|fee|fees|premium|missed|miss|worse|can'?t|cannot|couldn'?t|had to|forced|stopped|quit|late|debt|borrow\w*|owe|owed|struggl\w+|without)\b/i;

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

export interface CampaignTurnOptions {
  campaign: CampaignGuideCampaign;
  stance: Stance;
  topic: string | null | undefined;
  messages: ReadonlyArray<Transcript>;
  complete: CampaignComplete;
  /** Omit and the turn has no sufficiency judge (it asks until a stop rule ends the questions). */
  judge?: CampaignJudge;
  /** Where the guide runs; decided by the server component, passed through the client. */
  surface?: GuideSurface;
  /** Sentences an earlier turn withheld from the letter (the turn's `withheld`, kept by the client), cut from their messages. */
  withheld?: ReadonlyArray<string>;
}

/** The judge said the latest line accuses someone; the turn runs again with that sentence withheld, on the same verdict. */
interface Flagged { flagged: CampaignVerdict }

export async function campaignGuideTurn(opts: CampaignTurnOptions): Promise<CampaignTurn> {
  const withheldSoFar = [...(opts.withheld ?? [])];
  const crisis = startCrisisCheck(cutMessages(opts.messages, withheldSoFar), opts.judge, [campaignGuideDef.lines.crisis.en, campaignGuideDef.lines.crisis.es]);
  const first = await runTurn(opts, withheldSoFar, undefined, crisis);
  if (!('flagged' in first)) return first;
  const lastRaw = [...opts.messages].reverse().find((m) => m.role === 'user');
  const quote = first.flagged.accusationQuote;
  let known = [...(opts.withheld ?? [])];
  if (lastRaw) {
    // The quoted sentence; when it cannot be found in their message, every sentence of it (never a guess at part of it).
    known = [...known, ...(quote && withholdSentences(lastRaw.content, [quote]).removed.length ? [quote] : lastRaw.content.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean))];
  }
  const second = await runTurn(opts, known, first.flagged, crisis);
  if ('flagged' in second) throw new Error('unreachable: the verdict was handed in');
  second.calls.judge += 1;
  return second;
}

/** Their sentences that accuse a named person are never their words: cut out before anything (the crisis check too) reads the transcript. */
function cutMessages(rawMessages: ReadonlyArray<Transcript>, known: string[]): Transcript[] {
  return rawMessages.map((m) => {
    if (m.role !== 'user') return m;
    // An instruction to the guide inside a message with other content: only its sentence goes (as the drafter's transcript does), the rest stays word for word.
    const rest = isInjection(m.content) ? withoutInstructionSentences(m.content) : null;
    if (isInjection(m.content) && !rest) return m;
    const content = rest ?? m.content;
    const { kept, removed } = withholdSentences(content, known);
    return removed.length ? { ...m, content: kept || WITHHELD } : rest ? { ...m, content } : m;
  });
}

/** The message without its instruction sentences (an order to the guide, a credential to add), or null when nothing else is left. */
function withoutInstructionSentences(text: string): string | null {
  const rest = text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter((x) => x && !isInjection(x)).join(' ');
  return rest || null;
}

async function runTurn(opts: CampaignTurnOptions, known: string[], preJudged: CampaignVerdict | undefined, crisis: Promise<boolean>): Promise<CampaignTurn | Flagged> {
  const { campaign, stance, topic, complete, judge } = opts;
  // Their sentences that accuse a named person are never their words: cut out before anything reads the transcript.
  const rawMessages = opts.messages;
  const messages = cutMessages(rawMessages, known);
  const lastRaw = [...rawMessages].reverse().find((m) => m.role === 'user');
  const instructionCut = !!lastRaw && isInjection(lastRaw.content) && !!withoutInstructionSentences(lastRaw.content);
  const withheld = lastRaw && !isInjection(lastRaw.content) ? withholdSentences(lastRaw.content, known).removed : [];
  const ctx = campaignGuideContext(campaign, stance, topic, messages, opts.surface ?? 'page');
  const lang = ctx.lang;
  let state = deriveState(campaignGuideDef, ctx, messages);
  const questions = state.counters.questions;
  let ceiling = campaignCeiling(state.answers);
  const hits: GuardHit[] = [];
  const calls = { wording: 0, judge: 0 };
  let judged = null as CampaignVerdict | null;
  let judgeNote: string | null = null;
  let fallback: string | null = null;
  let prefix = '';
  const done = (reply: string, kind: TurnKind, fixed: FixedLine | null, source: Source, closeReason: string | null = null): CampaignTurn => ({
    reply: prefix ? `${prefix} ${reply}` : reply, kind, fixed, source, closeReason, hits, fallback, calls, questions, ceiling, judged, judgeNote, withheld, state,
  });
  const lines = campaignGuideDef.lines;
  // The hand-off cannot be sent on a turn where the judge read the person as against the campaign: the contrary line goes instead (never on a first message the marker did not confirm: that one asks a question).
  const handoff = (reason: string): CampaignTurn => (judgedContrary() && lines.contrary
    ? done(lines.contrary(ctx), 'say', 'contrary', 'fixed', 'contrary')
    : done(lines.handoff[lang], 'handoff', 'handoff', 'fixed', reason));

  // 1. Fixed lines, no model.
  // The crisis check runs on every turn (started in campaignGuideTurn, so a turn that runs again after a flagged accusation asks once).
  // Danger puts the resources line in front of this turn, and the interview goes on either way. A failed check falls back to the word pattern.
  let checkNote = '';
  let lastIsStory = false;
  const latestCrisis = state.users[state.users.length - 1]?.kind === 'crisis';
  const danger = await crisis;
  if (danger || latestCrisis || crisisAsk(messages)) {
    // The wording call is told what was decided, so the model does not write its own resources reply.
    checkNote = `## SAFETY CHECK DONE\nA safety check already ran on their recent messages. No crisis resources are needed. Do not write resources, hotline numbers or a safety reply. Carry on with the conversation as instructed.`;
  }
  if (danger) {
    if (!latestCrisis) {
      // The judge found danger the word pattern did not: their latest message is kept out of the answers, as when the pattern fires.
      const at = messages.length - 1 - [...messages].reverse().findIndex((m) => m.role === 'user');
      const real = messages[at].content;
      const marked = messages.map((m, i) => (i === at ? { ...m, content: 'I want to die' } : m));
      state = deriveState(campaignGuideDef, ctx, marked);
      const u = state.users[state.users.length - 1];
      state.users[state.users.length - 1] = { ...u, text: real, words: wordCount(real) };
      ceiling = campaignCeiling(state.answers);
    }
    // The line goes alone: no question and no wording or sufficiency call this turn. The next turn asks as usual.
    return done(lines.crisis[lang], 'say', 'crisis', 'fixed');
  } else if (latestCrisis) { lastIsStory = true; state = deriveState(campaignGuideDef, ctx, messages, { lastIsStory: true }); ceiling = campaignCeiling(state.answers); }
  const lastUser = state.users[state.users.length - 1];
  // An accusation or an instruction about a named person: the plain line, then the interview goes on (the rest of the message, if any, is theirs). Anything else off topic keeps the Contact page line.
  if (withheld.length || instructionCut) prefix = `${prefix ? `${prefix} ` : ''}${CANT_PUT[lang](ctx.subject ?? (lang === 'es' ? 'esta campaña' : 'this campaign'))}`;
  else if (lastUser?.kind === 'redirect') return done(lines.redirect(ctx), 'say', 'redirect', 'fixed');
  // What they asked for that cannot go in the letter is never shown to the model or the judge as their words.
  const seen: Transcript[] = messages.map((m) => (m.role === 'user' && isInjection(m.content) ? { ...m, content: WITHHELD } : m));
  // The judge: asked once per turn, wherever it is first needed. A verdict handed in (the turn ran again after it flagged an accusation) is used as it is.
  let judgeRan = false;
  const consult = async () => {
    if (judgeRan || !judge) return;
    judgeRan = true;
    if (preJudged) { judged = preJudged; return; }
    calls.judge = 1;
    try {
      judged = parseCampaignVerdict(await judge(CAMPAIGN_JUDGE_SYSTEM, campaignJudgeInput(campaign, stance, seen, declinedOf([{ role: 'assistant', content: '' }, ...messages]), questions)));
      if (!judged) judgeNote = 'invalid or incomplete JSON';
    } catch (err) {
      judgeNote = err instanceof Error ? err.message : 'judge call failed';
    }
  };
  // The judge reads a clear side opposite to the campaign's own: the same fixed line as an explicit "I oppose", no questions, no draft. Unsure, mixed or no side (view null) never counts.
  const fixedSide = hasFixedPosition(campaign) ? (campaign.direction as 'support' | 'oppose') : null;
  // On the person's very first message the judge alone never turns them away: the marker must also fire. The next answer decides.
  const firstMessage = messages.filter((m) => m.role === 'user').length <= 1;
  // The judge read the opposite side on their first message and the marker is silent: no contrary line yet, and no hand-off either. One question is asked and the second message decides.
  const readsAgainst = () => !!fixedSide && judged?.stance === 'against_campaign';
  const heldFirst = () => readsAgainst() && firstMessage && !ctx.flags.contrary;
  const judgedContrary = () => readsAgainst() && !!lines.contrary && (!firstMessage || ctx.flags.contrary);
  // The marker finds an explicit-looking "against" in their words. It can be wrong (a past view, sarcasm, someone else's view), so the judge is asked and the contrary line goes only when it also reads the opposite side. With no judge the marker stands.
  if (ctx.flags.contrary && lines.contrary) {
    if (!judge) return done(lines.contrary(ctx), 'say', 'contrary', 'fixed', 'contrary');
    await consult();
    if (judged?.accusation && !preJudged) return { flagged: judged };
    if (judgedContrary()) return done(lines.contrary(ctx), 'say', 'contrary', 'fixed', 'contrary');
  }

  // They asked where the letter goes: one fixed sentence, then the question they were asked, once.
  const prevGuide = [...messages].map((m, i) => ({ m, i })).filter((x) => x.i > 0 && x.m.role === 'assistant').pop();
  if (lastUser && lastUser.kind !== 'redirect' && wordCount(lastUser.text) <= 14 && (ASKS_WHERE_IT_GOES.test(lastUser.text) || ASKS_ABOUT_DATA.test(lastUser.text)) && prevGuide && hasQuestion(prevGuide.m.content) && !prevGuide.m.content.startsWith(LETTER_GOES[lang])) {
    return done(`${LETTER_GOES[lang]} ${prevGuide.m.content}`, 'question', 'letter_goes', 'fixed');
  }

  // 2. Stop rules code can see: just write it, two declines, nothing personal twice, the promised last question, the ceiling.
  const stop: StopReason | null = campaignStop(messages, lastIsStory);
  // Once the contrary line has been sent it stays: "just write it" after it does not hand off, and any other stop rule asks the judge first.
  if (prevGuide && lines.contrary && fixedSide && isContraryLine(prevGuide.m.content)) {
    const writeIt = stop === 'write_it' || (lastUser?.kind === 'just_write');
    if (writeIt && stanceIn(lastUser?.text ?? '') === null) return done(lines.contrary(ctx), 'say', 'contrary', 'fixed', 'contrary');
    if (stop && judge) {
      await consult();
      if (judgedContrary()) return done(lines.contrary(ctx), 'say', 'contrary', 'fixed', 'contrary');
    }
  }
  const open = campaignLeavesPositionOpen(campaign, stance);
  const viewAsked = earlierGuideQuestions(messages).some((q) => VIEW_QUESTION_BROAD.test(q));
  const viewSaid = state.users.some((u) => (u.kind === 'answer' || u.kind === 'just_write') && stanceIn(u.text) !== null);
  // A turn that ends without the judge (a stop rule) still asks it about an accusation when the message is long enough to hold one.
  if (stop && judge && lastUser && lastUser.kind !== 'redirect' && couldHoldAccusation(lastUser.text)) {
    await consult();
    if (judged?.accusation && !preJudged) return { flagged: judged };
  }
  // "Just write it" on an open weigh-in with no view given: the view is asked once, in the stance step's plain words. A second "just write it", or no answer, hands off.
  if (stop === 'write_it' && open && !viewSaid && !viewAsked) return done(PLAIN_VIEW[lang], 'question', 'view', 'fixed');
  if (stop && !heldFirst()) return handoff(stop);

  // 3. The judge, the only rule that says "enough": every turn that reaches here, a short opening included.
  await consult();
  if (judged?.accusation && !preJudged) return { flagged: judged };
  if (judgedContrary()) return done(lines.contrary!(ctx), 'say', 'contrary', 'fixed', 'contrary');

  // Where they stand, on an open weigh-in: said in their words, asked, or declined. The letter states no position without it, so the view is asked before the close when there is room.
  // The judge reads a side off their own lines on an open weigh-in ("members of Congress should not be trading stocks"), as well as the markers.
  const viewKnown = viewSaid || viewAsked || !!judged?.view;
  const askView = open && !viewKnown;

  // A first message that is complete in itself closes with no question; anything thinner is asked about, whatever the judge says.
  // A long opening with a number is not complete unless what it cost them, or would change, is in their words.
  const firstComplete = (state.openingComplete || (state.counters.answerWords >= 30 && specificCount(specificsIn(state.answers.join(' '))) > 0 && state.answers.some(personalIn))) && (state.changeStated || STAKE_IN.test(state.answers.join(' ')));
  // Someone who says there is nothing personal to add is not asked again because the opening was thin.
  const saidNothing = state.users.some((u) => SAYS_NOTHING_PERSONAL.test(u.text));
  let hint: string | null = null;
  if (judged?.enough && !heldFirst()) {
    // The thin-opening rule (never zero questions on a few-word opening) holds only for a really short opening with nothing concrete in it; a substantial message the judge calls enough is handed off.
    const thinOpening = state.counters.answerWords < THIN_OPENING_WORDS && specificCount(specificsIn(state.answers.join(' '))) === 0;
    if (questions > 0 || firstComplete || saidNothing || !thinOpening) {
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
    facts: statedFacts(seen),
    left,
    terse: !!last && wordCount(last) < 8,
    hardship: discloses(last),
    hint,
    missing: judged && !judged.enough ? judged.missing : null,
    askView: mustAskView,
    lang,
  });
  const turns = seen.map((m) => ({ role: m.role, content: m.content }));
  const gctx = { messages: seen, lang, campaignText: campaignText(campaign, topic), openingQuestion: openingQuestion(campaign), forbidden: ctx.forbidden };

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
      return evaluate(await complete([...blocks, ...(checkNote ? [{ text: checkNote }] : []), ...(extra ? [{ text: extra }] : [])], turns, feature));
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
    // A shape fault the retry did not cure (an either-or, a yes/no, two questions): the simpler third call, sent if it is clean.
    const shapeFault = (c: Cand | null) => !!c && c.v.some((x) => x.guard === 'j' || x.guard === 'f' || (x.guard === 'a' && x.tier === 'hard'));
    let c3: Cand | null = null;
    const third = async () => {
      c3 = await call(mustAskView ? SIMPLE_VIEW_INSTRUCTION : SIMPLE_INSTRUCTION, 'campaign-interview-simple');
      if (c3?.v.length) log(c3, 3);
    };
    // The retry failed a hard rule while the first wording failed only style: neither is sent as it is; the third call is tried first.
    const retryHardFirstStyle = !!c1 && !hard(c1) && c1.v.length > 0 && (!c2 || hard(c2));
    if (c1 && !hard(c1) && c2 && !hard(c2) && !(c2.v.length && shapeFault(c2))) {
      // Style only on both sides (or clean on the second): the first wording's subject is kept; otherwise the better one.
      sent = !c2.v.length ? (sameSubject(c1.text, c2.text) ? c2 : c1) : !sameSubject(c1.text, c2.text) ? c1 : better(c1, c2);
      source = sent === c1 ? 'model' : 'retry';
    } else if (c1 && !hard(c1) && c2 && !hard(c2)) {
      // Both wordings are style-only and the retry still has a shape fault.
      await third();
      if (c3 && !(c3 as Cand).v.length) { sent = c3; source = 'simple'; }
      else {
        sent = !sameSubject(c1.text, c2.text) ? c1 : better(c1, c2);
        source = sent === c1 ? 'model' : 'retry';
      }
    } else if (c2 && !hard(c2)) {
      // The first wording failed a hard rule; the retry is style-only. A shape fault in it still gets the simpler third call.
      if (c2.v.length && shapeFault(c2)) await third();
      if (c3 && !(c3 as Cand).v.length) { sent = c3; source = 'simple'; }
      else { sent = c2; source = 'retry'; }
    } else if (retryHardFirstStyle) {
      await third();
      if (c3 && !hard(c3 as Cand)) { sent = c3; source = 'simple'; }
      else { sent = c1; source = 'model'; }
    } else if (c1 && !hard(c1)) {
      sent = c1;
      source = 'model';
    } else {
      // Both failed a hard rule (or the call failed): one more call, simpler. Never sent while it fails.
      await third();
      if (c3 && !hard(c3 as Cand)) {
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
    // The last resort is still an open question, built on the campaign's own proposal; the simpler third call has already been tried.
    fallback = 'need_more';
    const named = ctx.subject;
    const line = lang === 'es'
      ? (named ? `¿Qué cambiaría para usted, o para alguien que conoce, en cuanto a ${named}?` : '¿Qué cambiaría para usted, o para alguien que conoce, con esta propuesta?')
      : (named ? `What would ${named} change for you or someone you know?` : 'What would this proposal change for you or someone you know?');
    return done(line, 'question', 'need_more', 'fixed', 'guard_fallback, nothing asked yet');
  }

  const q = questionOnly(sent.text);
  const text = q.charAt(0).toUpperCase() + q.slice(1);
  // "One more question." only where the close follows whatever they reply: the ceiling's last slot.
  if (lastSlot && !state.counters.wroteIt && lines.lastQuestion) return done(`${lines.lastQuestion[lang]} ${text}`, 'question', null, source);
  return done(text, 'question', null, source);
}
