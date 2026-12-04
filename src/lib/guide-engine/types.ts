/**
 * Types for the shared guide engine (docs/guide-engine.md).
 *
 * A guide is data (a GuideDef) plus thin wrappers. The engine decides every
 * turn in code from the transcript; the model only words a question the code
 * has already planned. Pure and client-safe: no server imports.
 */

export type Lang = 'en' | 'es';

export interface Msg {
  role: string;
  content: string;
}

/** not_asked, asked_answered, declined and volunteered per the quality bar; no_probe is a hardship closure and counts as declined. */
export type PieceState = 'not_asked' | 'asked_answered' | 'declined' | 'volunteered' | 'no_probe';

export type DetectorName = 'relation' | 'situation' | 'request' | 'specifics' | 'need';
export type Detector = DetectorName | ((text: string) => boolean);

/** A question the code can build from the person's own nouns. Placeholders: {relation} {noun} {subject} {about} {phrase} (the judge's short noun phrase). */
export interface Template {
  /** Only for this target; '@relation' means the target is the person's relation; omitted = any. */
  target?: string;
  /** Slots that must be known for the template to be used. */
  needs?: ('relation' | 'noun' | 'role' | 'self' | 'phrase' | 'subject' | 'money' | 'anchor')[];
  text: Record<Lang, string>;
  /** The wording when their last answer is about the past ("I was a child that was hungry"): the question follows their tense. */
  past?: Record<Lang, string>;
}

export interface PieceDef {
  id: string;
  /** The first question for this piece blocks hand-off until the piece is closed. */
  required: boolean | ((ctx: GuideCtx) => boolean);
  /** When not required: asked only while the floors are unmet and nobody has declined. */
  floorDriven?: boolean;
  /** Further questions (each about a different target) while the floors are unmet. */
  extraAsks?: number;
  /** The piece exists for this conversation (default: always). */
  enabled?: (ctx: GuideCtx) => boolean;
  /** Deterministic detectors that mark the piece volunteered when it was never asked. */
  volunteeredBy?: Detector[];
  /** The hand-off is impossible in code until this piece is volunteered, asked and answered, or declined, whatever the judge says. The judge is told it is still needed. */
  gatesHandoff?: boolean;
  /** The piece is the guide's last: when the plan names it and no other required piece is still unasked, it is the last question (a second target, asked only after a reply that was not an answer, does not count as more to come). */
  lastPiece?: boolean;
  /**
   * A repeatable follow-up on something concrete in their last answer (the story guide's detail piece). Its targets are the
   * things in their answers worth following (`GuideDef.followAnchors`); a question about one is never a repeat by target, and a
   * target is not asked twice (an earlier question already holds its noun).
   */
  follow?: boolean;
  /** Asked late: only once the follow-ups are done (the story guide's "where things stand"), at most once. */
  late?: boolean;
  /** A question about what happened or what it was like: counts toward `minBeforeAsk`. */
  body?: boolean;
  /** A disclosed hardship closes the piece as no_probe. */
  noProbe?: boolean;
  /** The question need not share a word with their last answer (it names the topic instead). */
  exemptFromBuildsOn?: boolean;
  /** After "just write it", this piece is still asked once as a fixed, code-built question. */
  fixedOnWriteIt?: (ctx: GuideCtx) => boolean;
  /** The greeting already asked this piece when ctx.flags[greetingFlag] is set. */
  greetingFlag?: string;
  /**
   * A reply to this piece's question counts as an answer only when this is true of it. A reply that fails is neither an
   * answer nor a decline: the piece stays open for its next target (the contact ask question, asked once more in other words).
   */
  answerOk?: (reply: string) => boolean;
  /** The piece is a question built on one noun of theirs (a slot question): with no plain noun to anchor it (the subject is "costs" or "everything") the piece is skipped before any model call, never asked as a stock line. */
  needsAnchor?: boolean;
  /** A worded question may not insert a clause of theirs as its subject (their whole message, or a run of their words with a verb in it: "What has everything costs more cost you"). */
  slotSubject?: boolean;
  /** Recognises a question for this piece (English and Spanish). */
  match: RegExp[];
  /** The target of a recognised question (default: ''). */
  targetOf?: (text: string) => string;
  /** Targets in the order to use them; the first not yet asked is planned. Default: [''] */
  targets?: (s: State) => string[];
  templates: Template[];
}

export interface GuideDef {
  id: string;
  pieces: PieceDef[];
  /** A question that matches no piece is this one. */
  defaultPiece: string;
  /** Order in which pieces are tried when classifying a question. */
  classifyOrder: string[];
  /** The hand-off cannot happen before this many questions were asked AND answered, unless the person declined, said to just write it, or gave every required piece in their first message. Default 0. */
  minAnsweredQuestions?: number;
  /** Questions the guide may ask (not counting the greeting). */
  ceiling: (ctx: GuideCtx, state: State) => number;
  /** Hand-off needs one of these once the required pieces are closed (waived after a decline, write-it or a spent budget). */
  floors: { words: number; specifics: number };
  /** Under this, at the ceiling or with nothing left to ask, the fixed need-more line is sent once. */
  minimumWords: number;
  /** Fixed lines. Every line is sent by code; the model never writes one. */
  lines: {
    handoff: Record<Lang, string>;
    crisis: Record<Lang, string>;
    needMore: Record<Lang, string>;
    redirect: (ctx: GuideCtx, lastUserText?: string) => string;
    /** Sent once, then the guide stops, when ctx.flags.contrary is set (the person's stated view is against a fixed-position campaign). */
    contrary?: (ctx: GuideCtx) => string;
    /** The short sentence that opens the last question ("One more question."). Omit it and the guide never says so. */
    lastQuestion?: Record<Lang, string>;
    /** One sentence in the greeting saying what a useful answer looks like (copy reads it; the engine does not). */
    usefulAnswer?: Record<Lang, string>;
    /** Said before the one question asked after "just write it": the request was heard ("I can do that. One thing first:"). */
    writeItHeard?: Record<Lang, string>;
  };
  /** Recognises the hand-off sentence in a transcript. */
  handoffPattern: RegExp;
  /** Recognises a redirect line in a transcript. */
  redirectPattern: RegExp;
  /** The sufficiency judge's rubric and worked examples (text). Omit it and the code rule decides alone. */
  judge?: { rubric: string; examples: string; /** A first message of at least this many words may be judged before any question was asked. */ minOpeningWords: number };
  /** The hand-off is due as soon as this is true of the person's answers (after the code guards): the story guide closes once the ask is given or declined and one concrete specific exists. */
  closeWhen?: (s: State, ctx: GuideCtx) => boolean;
  /**
   * The fewest of their own words a hand-off may rest on (the draft step refuses less). A hand-off below it is not sent: the
   * guide asks the next open piece, else sends the need-more line. The Draft button follows the same floor.
   */
  handoffMinWords?: (s: State) => number;
  /** Their own words, for the floor: a message that is mostly a story with "just write it" at the end still counts (default: the engine's `answerWords`). */
  ownWords?: (s: State) => number;
  /** A message the guide answers with the fixed redirect line every time, never counted as an answer (the story guide's consent question). */
  alwaysRedirect?: (text: string) => boolean;
  /**
   * Interview before asking: unless they declined, said to just write it, or covered everything in one message, at least this
   * many `body` questions are asked and answered before the last piece (the ask).
   */
  minBeforeAsk?: number;
  /**
   * The things in their answers worth a follow-up question: `fresh` were introduced by their last answer and not yet asked
   * about; `recent` adds those from the answers before it. Phrases in their words, nouns only.
   */
  followAnchors?: (s: State, ctx: GuideCtx) => { fresh: string[]; recent: string[] };
  /** A fact of theirs, in their own words, for the one acknowledgement clause after a personal disclosure (validated by ack.ts; null when there is none). */
  ackClause?: (s: State, ctx: GuideCtx) => string | null;
  /** A message asking the guide to write an accusation about a named person gets the fixed redirect line once. */
  redirectOnAccusation?: boolean;
  /** The guide may begin a reply with one validated acknowledgement clause (ack.ts). */
  ack?: boolean;
  /** Content words a question may use without the person having said them (stems are applied). */
  lexicon: string;
  /** Wordings this guide never sends (a stock sentence the model copies), each with a name for the correction. */
  bannedShapes?: { name: string; re?: RegExp; test?: (text: string, ctx: GuideCtx) => boolean }[];
}

export interface GuideCtx {
  lang: Lang;
  /** How the policy or topic is named: the topic phrase, else a short reference; null means "this". */
  subject: string | null;
  /** Switches the guide definition reads (campaign: positionOpen, openingQuestion). */
  flags: Record<string, boolean>;
  /** A short reference for the campaign's subject (a bill number), when there is one. */
  ref?: string | null;
  /** Patterns a guide line may never contain (the long bill title, a BDR number). */
  forbidden: RegExp[];
  /** One short fixed sentence code puts in front of the guide's FIRST question (the contact guide's "The price of gas can be its own letter."). Never in the model's wording; validators run on the question alone. */
  prefix?: string;
}

export type AnswerKind = 'answer' | 'decline' | 'just_write' | 'redirect' | 'crisis';

export interface UserInfo {
  index: number;
  text: string;
  kind: AnswerKind;
  words: number;
}

export interface AskedEntry {
  piece: string;
  target: string;
  text: string;
  index: number;
  /** The greeting asked it (built from a flag, not from text). */
  synthetic: boolean;
  /** The person's next message, if there is one. */
  reply: UserInfo | null;
  /** The line opened with the guide's "One more question." sentence (stripped from `text`). */
  lastSaid?: boolean;
}

export interface Specifics {
  numbers: Set<string>;
  durations: string[];
  money: string[];
  counts: string[];
  dates: string[];
  relations: string[];
  roles: string[];
  places: string[];
  slots: Set<Slot>;
}

export type Slot = 'how_long' | 'how_much' | 'how_many' | 'who' | 'when' | 'where';

export interface Counters {
  userTurns: number;
  answerWords: number;
  declines: number;
  wroteIt: boolean;
  /** Guide questions asked (the greeting is not counted). */
  questions: number;
  redirects: number;
  needMore: number;
}

export interface State {
  pieces: Record<string, PieceState>;
  /** Questions asked per piece that were replied to, plus a volunteered first one. */
  counts: Record<string, number>;
  /** A decline or a hardship closed the piece for good. */
  blocked: Record<string, boolean>;
  asked: AskedEntry[];
  users: UserInfo[];
  counters: Counters;
  /** Specifics in the person's own answers. */
  specifics: Specifics;
  /** The latest "my father" style relation in their answers. */
  relation: string | null;
  /** Their latest answer (a non-decline), or null. */
  lastAnswer: string | null;
  /** Their answers, in order. */
  answers: string[];
  hardship: boolean;
  /** They said what is needed or would change. */
  changeStated: boolean;
  floorsMet: boolean;
  language: Lang;
  /** Guide questions the person answered (a decline or an off-topic reply is not an answer). */
  answeredQuestions: number;
  /** Their first message alone held every required piece, by the deterministic detectors. */
  openingComplete: boolean;
}

export type SayLine = 'crisis' | 'redirect' | 'need_more' | 'contrary';

export interface QuestionPlan {
  kind: 'question';
  piece: string;
  target: string;
  /** Built by code with no model call (the write-it question). */
  fixed: boolean;
  /** The judge's noun phrase for the question, when it is in their own words. */
  about?: string | null;
  /** Code knows no question can follow this one: the reply opens with the guide's "One more question." sentence. */
  last?: boolean;
}
export type Plan = QuestionPlan | { kind: 'handoff'; reason: string } | { kind: 'say'; line: SayLine };

export interface JudgeVerdict {
  enough: boolean;
  /** A piece id the next question should be for, when not enough. */
  missing: string | null;
  /** A short noun phrase from the person's own words. */
  about: string | null;
  why: string;
}

export interface JudgeRequest {
  system: string;
  user: string;
}

export interface Failure {
  code: string;
  detail: string;
  /** The wording that failed, exactly as the model wrote it (the retry correction quotes it). */
  wording?: string;
  /** The exact words or phrases that broke the rule, as they appear in the wording. */
  quoted?: string[];
}

export type Source = 'code' | 'model' | 'retry' | 'generator';

export interface TurnResult {
  reply: string;
  kind: 'question' | 'handoff' | 'say';
  source: Source;
  plan: Plan;
  state: State;
  failures: Failure[];
  /** Wording calls (at most 2). */
  modelCalls: number;
  /** 1 when the sufficiency judge was consulted. */
  judgeCalls: number;
  /** The judge's verdict, or null when it was not consulted or failed. */
  verdict: JudgeVerdict | null;
  /** Why the judge was skipped or failed, for logs. */
  judgeNote: string | null;
}

/** What the engine asks the guide's wrapper to put into words. */
export interface WordingRequest {
  plan: QuestionPlan;
  state: State;
  ctx: GuideCtx;
  /** Set on the retry: names what was wrong with the first wording. */
  correction: string | null;
  attempt: 0 | 1;
}
