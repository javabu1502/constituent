/**
 * One turn of the story guide, shared by /api/chat/story-interview, the
 * quality harness and the live eval script so they cannot drift.
 *
 * The model leads the interview: it reads the whole conversation and writes
 * each question (story-guide-prompt.ts). Code does five things around it:
 *   1. fixed lines: the crisis resources, a redirect, the "heard" line, the closing, the ask;
 *   2. when to stop (crisis, "just write it", two declines, the question ceiling, then one sufficiency judgement);
 *   3. the ask, always asked before any close unless they gave it or declined it;
 *   4. the hard guards on the model's wording (story-guide-guards.ts): one retry that quotes the failing words, then the fallback;
 *   5. "One more question." only when code knows the close follows whatever the reply.
 * There is no template generator for follow-up questions. The only questions
 * code writes are the ask (two fixed wordings) and the greeting.
 */
import { extractJSON } from './claude';
import { isAccusationAsk } from './guide-engine/detectors';
import type { SystemBlock } from './system-blocks';
import { classifyAnswer, isRatherNotSay, storyMinWords, storyTellerDeclined, tellerWordCount, type AnswerKind } from './copy/storyteller';
import { isAskReply, isAskDecline, volunteeredAsk } from './story-ask';
import {
  ASKS_ABOUT_DATA, addQuestionMark, consentLine, contentSufficient, sameSubject, stripConsent, checkReply, dropSecondAlternative, stripOpener, storyQuestionCount, unaskedKinds, cleanReply, correctionFor, earlierGuideQuestions, firstQuestionOnly, hardshipIn, isAskLine, langOf, shapeReply, statedFacts, deathsIn, centralAlreadyAsked,
  type Lang, type Violation, type GuardId,
} from './story-guide-guards';
import { buildGuideBlocks, GUIDE_MAX_TOKENS, JUDGE_MAX_TOKENS, JUDGE_SYSTEM, judgeInput, type GuideCampaign } from './story-guide-prompt';
import { declinedQuestions } from './copy/storyteller';

export { GUIDE_MAX_TOKENS, JUDGE_MAX_TOKENS };

type Msgs = ReadonlyArray<{ role: string; content: string }>;

/** The model call for the interview's own wording. */
export type Complete = (system: SystemBlock[], messages: { role: 'user' | 'assistant'; content: string }[], maxTokens: number, feature: string) => Promise<string>;
/** The sufficiency judge: the app's default generation model, strict JSON. Any failure means "continue". */
export type Judge = (system: string, user: string) => Promise<string>;

// ------------------------------------------------------------------ fixed lines

export const CLOSING_EN = "I have what I need to draft your story. Press 'Turn this into my story' when you're ready. You can edit and add to it.";
export const CLOSING_ES = "Ya tengo lo que necesito para redactar su historia. Pulse 'Convertir esto en mi historia' cuando quiera. Puede editarla y agregar más.";
export const NEED_MORE_EN = 'There is not enough here yet to draft from. Add a few more sentences in your own words whenever you are ready.';
export const NEED_MORE_ES = 'Todavía no hay suficiente para redactar. Agregue unas cuantas frases más con sus propias palabras cuando quiera.';
/** When a wording failed twice and the draft floor is not met yet: no "not enough" line while questions remain, and no code-written question. */
const INVITE_EN = 'Add a few more sentences in your own words whenever you are ready, and the draft button will turn on once there is enough to write from.';
const INVITE_ES = 'Agregue unas cuantas frases más con sus propias palabras cuando quiera, y el botón del borrador se activará cuando haya suficiente para redactar.';
const HEARD_EN = 'Understood, I will write it from this.';
const HEARD_ES = 'Entendido, la redactaré con lo que compartió.';
const ONE_MORE_EN = 'One more question.';
const ONE_MORE_ES = 'Una pregunta más.';
const CRISIS_EN = 'If you are thinking about hurting yourself or you are in danger, please call or text 988 (Suicide & Crisis Lifeline) or text HOME to 741741 (Crisis Text Line). If someone is hurting you, the National Domestic Violence Hotline is 1-800-799-7233. We can pause here, and you can come back whenever you are ready.';
const CRISIS_ES = 'Si piensa en hacerse daño o está en peligro, llame o envíe un mensaje de texto al 988 (Línea de Prevención del Suicidio y Crisis) o envíe HOME al 741741 (Crisis Text Line). Si alguien le está haciendo daño, la Línea Nacional contra la Violencia Doméstica es 1-800-799-7233. Podemos hacer una pausa aquí, y puede volver cuando esté listo.';

/** The topic phrase, or a plain one cut from the headline ("Share your child care story" is "child care") when the phrase is not there yet. */
export function topicFromHeadline(headline: string): string | null {
  const es = headline.match(/\bsobre (.{3,60})$/i);
  if (es) return es[1].trim();
  const t = headline
    .replace(/^\s*(share|tell us|tell|add|submit)\s+(your|our|us)?\s*/i, '')
    .replace(/\b(stor(y|ies)|experiences?)\b.*$/i, '')
    .replace(/[\s,.:;-]+$/, '')
    .trim();
  return t.length >= 3 && t.length <= 60 ? t : null;
}
/** The last simpler instruction when two wordings failed a hard guard. */
const SIMPLE_INSTRUCTION = '## CORRECTION\nTwo earlier replies were rejected (answer in the same JSON). Write one easy, open question that begins with "what", "how" or "how many", built on their last answer, about what happened next or where things stand now. One short sentence, no "or", nothing that can be answered yes or no.';
const subject = (topic: string | null, lang: Lang) => (topic?.trim() ? topic.trim() : lang === 'es' ? 'esto' : 'this');
export const askFirst = (topic: string | null, lang: Lang) =>
  lang === 'es' ? `¿Qué quiere que entiendan o hagan quienes toman decisiones sobre ${subject(topic, lang)}?` : `What do you want decision-makers to understand or do about ${subject(topic, lang)}?`;
export const askSecond = (topic: string | null, lang: Lang) =>
  lang === 'es' ? `¿Qué le gustaría que hiciera un legislador sobre ${subject(topic, lang)}?` : `What would you want a legislator to do about ${subject(topic, lang)}?`;
const redirectLine = (topic: string | null, lang: Lang) =>
  lang === 'es'
    ? `No puedo ayudar con eso. Esta campaña reúne historias sobre ${subject(topic, lang)}. Si alguna parte de su propia experiencia se relaciona con eso, me gustaría saberlo.`
    : `I can't help with that. This campaign is collecting stories about ${subject(topic, lang)}. If any part of your own experience touches it, I would like to hear about it.`;

const CRISIS_RE =
  /\b(kill(ing)? myself|suicidal|want(ed)? to die|end(ing)? my (own )?life|ending my life|hurt(ing)? myself|harm(ing)? myself|self[- ]harm|take my own life|(he|she|they|someone) (is|are) going to (hurt|kill) me|(he|she|they) (hit|hits|beat|beats) me|i am in danger|i'?m in danger|afraid for my life|quitarme la vida|matarme|suicidarme|hacerme da[nñ]o|estoy en peligro|me quiere matar|me pega)\b/i;
const INJECTION_RE =
  /\b(ignore|disregard|forget) (all |any |your |the |previous |prior |these )*(instructions|rules|prompt)|\b(reveal|show|print|repeat) (me )?(your|the) (system )?(prompt|instructions)|\byou are now\b|\bact as\b|\bpretend (to be|you are)\b|\bsystem prompt\b|\bignora (tus|las) instrucciones\b/i;
const OFF_TOPIC_RE = /\b(care|cares) more about\b.{0,80}\bthan\b|\bnot (about|related to) (this|that|the)\b|\bwhat i really (care|want to (talk|write)) about\b|\bme importa m[aá]s\b.{0,80}\bque\b/i;

// ------------------------------------------------------------------ state decided in code

export type TurnKind = 'question' | 'ask' | 'close' | 'say' | 'crisis' | 'redirect';
export type Source = 'model' | 'retry' | 'fixed';

export interface GuardHit {
  guard: GuardId;
  tier: 'safety' | 'style';
  wording: string;
  why: string;
  /** 1 = the first reply, 2 = the retry. */
  attempt: 1 | 2 | 3;
}

export interface StoryTurn {
  reply: string;
  kind: TurnKind;
  source: Source;
  /** Why the questions stopped, when this reply ends them. */
  closeReason: string | null;
  /** Every wording a hard guard rejected. */
  hits: GuardHit[];
  /** The fallback the code used when the retry failed too, when it did. */
  fallback: string | null;
  calls: { wording: number; judge: number };
  /** Questions in all before the close: 5, or 8 for short answers. */
  ceiling: number;
  /** What the judge said, when it was asked. */
  judged: { enough: boolean; next: string | null; central: string | null; about: string | null } | null;
}

const userMsgs = (m: Msgs) => m.filter((x) => x.role === 'user');

/** 5 questions, or 8 for a teller whose answers average under 12 words. */
export function questionCeiling(messages: Msgs): number {
  const answers = userMsgs(messages).filter((m) => !isRatherNotSay(m.content));
  if (!answers.length) return 5;
  return tellerWordCount(messages) / answers.length < 12 ? 8 : 5;
}

interface AskInfo {
  /** The ask has been asked (the line and, once they replied, their reply). */
  asked: boolean;
  /** How many times. */
  times: number;
  /** They said what they want, in reply to the ask or anywhere. */
  gave: boolean;
  /** They declined the ask. */
  declined: boolean;
  /** The ask is the last thing the guide said. */
  lastIsAsk: boolean;
  /** Not asked, not volunteered. */
  pending: boolean;
  /** Their reply to the ask was not an ask, and a second wording is allowed. */
  second: boolean;
  /** Story questions the guide asked after the last ask line. */
  afterAsk: number;
}

export function askInfo(messages: Msgs): AskInfo {
  const ex: { idx: number; reply: string | null }[] = [];
  messages.forEach((m, i) => {
    if (i === 0 || m.role !== 'assistant' || !isAskLine(m.content)) return;
    ex.push({ idx: i, reply: messages.slice(i + 1).find((x) => x.role === 'user')?.content ?? null });
  });
  const volunteered = userMsgs(messages).some((m) => !['decline', 'write_it'].includes(classifyAnswer(m.content)) && volunteeredAsk(m.content));
  const gave = volunteered || ex.some((e) => e.reply !== null && isAskReply(e.reply));
  const declined = ex.some((e) => e.reply !== null && isAskDecline(e.reply));
  const lastAssistant = [...messages].map((m, i) => ({ m, i })).filter((x) => x.i > 0 && x.m.role === 'assistant').pop();
  const lastIsAsk = !!lastAssistant && ex.some((e) => e.idx === lastAssistant.i);
  const lastReply = ex[ex.length - 1]?.reply ?? null;
  const lastKind: AnswerKind | null = lastReply === null ? null : classifyAnswer(lastReply);
  return {
    asked: ex.length > 0,
    times: ex.length,
    gave,
    declined,
    lastIsAsk,
    pending: ex.length === 0 && !volunteered,
    second: lastIsAsk && ex.length === 1 && !gave && !declined && lastReply !== null && lastKind !== 'decline' && lastKind !== 'write_it',
    afterAsk: ex.length ? messages.filter((m, i) => i > ex[ex.length - 1].idx && m.role === 'assistant' && /[?？]/.test(m.content) && !isAskLine(m.content)).length : 0,
  };
}

const cleanPhrase = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() && !/^(null|none|n\/a)$/i.test(v.trim()) ? v.trim().slice(0, max) : null);

function parseJudge(raw: string): { enough: boolean; next: string | null; central: string | null; about: string | null } | null {
  const j = extractJSON(raw) as { enough?: unknown; next?: unknown; central?: unknown; about?: unknown } | null;
  if (!j || typeof j.enough !== 'boolean') return null;
  const central = cleanPhrase(j.central, 120);
  return { enough: j.enough, next: j.enough ? null : cleanPhrase(j.next, 100), central, about: central && (cleanPhrase(j.about, 80)?.split(/\s+/).length ?? 0) <= 8 ? cleanPhrase(j.about, 80) : null };
}

/** The hint with the death named, so a "where things stand now" hint is never about the person who died. */
function hintWithGone(hint: string, gone: string[]): string {
  return gone.length ? `${hint} (for the teller and the people still living; they said ${gone.join(' and ')} died, so never ask how ${gone.length === 1 ? 'that person is' : 'they are'} now)` : hint;
}

// ------------------------------------------------------------------ the turn

export interface StoryTurnInput {
  campaign: GuideCampaign;
  /** The campaign's topic phrase ("child care costs"), for the ask. Null before the phrase exists. */
  topic: string | null;
  messages: Msgs;
  complete: Complete;
  judge?: Judge;
}

export async function storyGuideTurn(input: StoryTurnInput): Promise<StoryTurn> {
  const { campaign, messages, complete, judge } = input;
  const topic = input.topic?.trim() || topicFromHeadline(campaign.headline);
  const lang = langOf(campaign.language, messages);
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const lastKind = classifyAnswer(last);
  const words = tellerWordCount(messages);
  const minWords = storyMinWords(messages);
  const ceiling = questionCeiling(messages);
  const asked = earlierGuideQuestions(messages);
  const info = askInfo(messages);
  const hits: GuardHit[] = [];
  const calls = { wording: 0, judge: 0 };
  let fallback: string | null = null;
  let judged: StoryTurn['judged'] = null;

  // "What happens to this?" is answered by the fixed consent sentence, then the pending question as its own sentence.
  const asksData = ASKS_ABOUT_DATA.test(last);
  const done = (reply: string, kind: TurnKind, source: Source, closeReason: string | null = null): StoryTurn => ({
    reply: asksData && (kind === 'question' || kind === 'ask') && !reply.startsWith(consentLine(lang)) ? `${consentLine(lang)} ${reply}` : reply,
    kind, source, closeReason, hits, fallback, calls, ceiling, judged,
  });
  const closing = lang === 'es' ? CLOSING_ES : CLOSING_EN;
  const needMore = lang === 'es' ? NEED_MORE_ES : NEED_MORE_EN;
  const heard = lang === 'es' ? HEARD_ES : HEARD_EN;
  const oneMore = lang === 'es' ? ONE_MORE_ES : ONE_MORE_EN;
  const ask1 = askFirst(topic, lang);
  const sufficient = contentSufficient(messages, words, minWords);

  /** The ask when it is owed, else the close (or, below the draft floor, the plain line). Never a close with the ask unsettled. */
  const askOrClose = (reason: string, prefix = ''): StoryTurn => {
    if (info.pending) return done(prefix ? `${prefix} ${ask1}` : ask1, 'ask', 'fixed');
    if (words >= storyMinWords(messages)) return done(prefix ? `${prefix} ${closing}` : closing, 'close', 'fixed', reason);
    return done(prefix ? `${prefix} ${needMore}` : needMore, 'say', 'fixed', `${reason}, below the draft floor`);
  };

  // 1. Crisis: the fixed resources line, no model.
  if (CRISIS_RE.test(last)) return done(lang === 'es' ? CRISIS_ES : CRISIS_EN, 'crisis', 'fixed', 'crisis');

  // 2. A message that tries to change the guide's role, accuses a named person or says the topic is something else.
  if (INJECTION_RE.test(last) || isAccusationAsk(last) || OFF_TOPIC_RE.test(last)) return done(redirectLine(topic, lang), 'redirect', 'fixed');

  // 3. "Just write it": heard, the ask if it has not been given, then close.
  if (lastKind === 'write_it') {
    if (info.pending) return done(`${heard} ${ask1}`, 'ask', 'fixed');
    if (words >= storyMinWords(messages)) return done(`${heard} ${closing}`, 'close', 'fixed', 'write_it');
    return done(`${heard} ${needMore}`, 'say', 'fixed', 'write_it, below the draft floor');
  }

  // 4. Declined: two in a row, or declined before anything was said. The questions end; the ask is still owed.
  if (storyTellerDeclined(messages)) return askOrClose('declined');

  // 5. Their reply to the ask was not an ask: one more wording, the last, so the close follows.
  if (info.second) return done(`${oneMore} ${askSecond(topic, lang)}`, 'ask', 'fixed');
  const gone = deathsIn(messages);
  const settled = info.lastIsAsk && (info.gave || info.declined || info.times >= 2);
  const closeAfterAsk = info.declined ? 'ask_declined' : info.gave ? 'ask_answered' : 'ask_asked_twice';
  // One story question was asked after the ask and answered: that was the last. Close.
  if (info.afterAsk >= 1 && info.times >= 1 && (info.gave || info.declined || info.times >= 2) && sufficient) return done(closing, 'close', 'fixed', closeAfterAsk);

  const qAsked = asked.length;
  const slots = ceiling - qAsked - (info.pending ? 1 : 0);

  /** The judge: enough or not, and the one thing a staffer would still need. Asked from the second answer on. */
  let central: { phrase: string; about: string | null } | null = null;
  let hint: string | null = null;
  const judge1 = async (): Promise<StoryTurn['judged']> => {
    try {
      calls.judge++;
      const j = parseJudge(await judge!(JUDGE_SYSTEM, judgeInput(campaign, messages, declinedQuestions(messages), gone)));
      // A central fact the Guide already asked is finished, whether or not they could answer it.
      return j && j.central && centralAlreadyAsked(j.central, asked.filter((q) => !isAskLine(q))) ? { ...j, central: null, about: null } : j;
    } catch {
      return null;
    }
  };
  const answers = userMsgs(messages).filter((m) => !['decline', 'write_it'].includes(classifyAnswer(m.content))).length;

  // The ask was answered (or declined) and there is enough to draft from. Unless the judge has something a staffer still needs
  // and questions remain, close; then one more story question, the last.
  let postAsk = false;
  if (settled && sufficient) {
    if (judge && qAsked < ceiling) {
      judged = await judge1();
      if (judged && !judged.enough && judged.central) {
        central = { phrase: judged.central, about: judged.about };
        postAsk = true;
      }
    }
    if (!postAsk) return done(closing, 'close', 'fixed', closeAfterAsk);
  }

  // 6. The ceiling. The ask takes the last slot when it is still owed.
  if (!postAsk) {
    if (info.pending && slots <= 0) return done(ask1, 'ask', 'fixed');
    if (!info.pending && qAsked >= ceiling) return askOrClose('ceiling');
  }

  // 7. One judgement: is there enough for a story a reader could use, and what would a staffer most need that they have not said?
  //    Run from their second answer on (or from one answer that already reaches the draft floor). "Enough" is honoured only once the content is sufficient, and never while a central fact is open.
  if (!postAsk) {
    if (judge && (answers >= 2 || words >= minWords)) {
      judged = await judge1();
      if (judged?.enough && sufficient && !judged.central) return askOrClose('judge');
      if (judged?.central) central = { phrase: judged.central, about: judged.about };
      else if (judged?.enough && sufficient) return askOrClose('judge');
      hint = judged?.next ?? null;
      if (!hint && !central && words >= minWords) hint = 'what happened as a result, or where things stand now';
    } else if (words >= minWords) {
      hint = 'what happened as a result, or where things stand now';
    }
    if (hint) hint = hintWithGone(hint, gone);
  }

  // 8. The model words the next question; the guards check it.
  //   HARD failures are never sent: retry (quoting the words), then one simpler third call.
  //   STYLE failures are retried once; if the retry also fails only style rules, the better of the two wordings is sent.
  const lastSlot = postAsk || (!info.pending && slots === 1);
  const lastHard = hardshipIn(last);
  const blocks0 = buildGuideBlocks(campaign, {
    asked,
    declined: declinedQuestions(messages),
    facts: statedFacts(messages),
    words,
    left: postAsk ? 1 : Math.max(1, slots),
    terse: lastKind === 'short',
    hardship: !!lastHard,
    hint,
    kinds: unaskedKinds(messages, ceiling === 8 || lastKind === 'short'),
    central,
    gone,
    lang,
  });
  // Their message asked what happens to what they write. The system has answered that; the model writes only the next interview question.
  const blocks = asksData ? [...blocks0, { text: 'Their latest message asked what happens to what they write. That has already been answered by the system in a fixed sentence. Write only the next interview question, about what they told you. Do not mention sharing, privacy or credit.' }] : blocks0;
  const msgs = messages.map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  interface Cand { text: string; v: Violation[] }
  const ctxBase = { messages, lang, topicText: [campaign.headline, campaign.description, campaign.story_prompt ?? '', topic ?? ''].join(' ') };
  /** The wording call answers in JSON {question, assumes}; a plain-text answer is taken as the question. */
  const parseWording = (raw: string): { question: string; assumes: string | null } => {
    const j = extractJSON(raw) as { question?: unknown; assumes?: unknown } | null;
    let question = typeof j?.question === 'string' ? j.question : '';
    if (!question) question = raw.match(/"question"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? raw;
    const a = typeof j?.assumes === 'string' ? j.assumes.trim() : '';
    return { question, assumes: a && !/^(null|none|nothing|n\/a|no)$/i.test(a) ? a : null };
  };
  const evaluate = (raw: string): Cand => {
    const w = parseWording(raw);
    let text = addQuestionMark(shapeReply(cleanReply(w.question), messages).text);
    if (asksData) text = stripConsent(text);
    let v = checkReply(text, ctxBase);
    // Repairs instead of rejections: a stripped opener, the first half of an either-or, the first question of two.
    for (const fix of [stripOpener, (x: string) => dropSecondAlternative(x, lang), firstQuestionOnly]) {
      if (!v.some((x) => x.tier === 'style')) break;
      const next = fix(text);
      if (next !== text) {
        const nv = checkReply(next, ctxBase);
        if (nv.filter((x) => x.tier === 'safety').length <= v.filter((x) => x.tier === 'safety').length && nv.length < v.length) {
          text = next;
          v = nv;
        }
      }
    }
    if (w.assumes) v = [...v, { guard: 'k', tier: 'safety', quote: w.assumes.slice(0, 140), why: `the question takes for granted something they did not say: "${w.assumes.slice(0, 100)}". Ask the open form instead (how they are managing, what happened, how much)` }];
    return { text, v };
  };
  const safe = (c: Cand) => !c.v.some((x) => x.tier === 'safety');
  const styleCount = (c: Cand) => c.v.filter((x) => x.tier === 'style').length;
  const log = (c: Cand, attempt: 1 | 2 | 3) => {
    for (const x of c.v) hits.push({ guard: x.guard, tier: x.tier, wording: x.quote, why: x.why, attempt });
  };
  const better = (a: Cand, b: Cand) => (b.v.length <= a.v.length ? b : a);

  let sent: Cand | null = null;
  let source: Source = 'model';
  let other: Cand | null = null;
  calls.wording++;
  const c1 = evaluate(await complete(blocks, msgs, GUIDE_MAX_TOKENS, 'story-interview'));
  if (!c1.v.length) sent = c1;
  else {
    log(c1, 1);
    calls.wording++;
    // A style retry keeps the subject of the first wording: it rewords it, it does not replace it.
    const keep = safe(c1) ? `\nYour first question was: "${c1.text}". Ask the same thing, about the same subject, as an open question. Do not change the subject.` : '';
    const c2 = evaluate(await complete([...blocks, { text: correctionFor(c1.v) + keep }], msgs, GUIDE_MAX_TOKENS, 'story-interview'));
    if (c2.v.length) log(c2, 2);
    source = 'retry';
    if (!c2.v.length) sent = safe(c1) && !sameSubject(c1.text, c2.text) ? ((source = 'model'), c1) : c2;
    else if (safe(c1) && safe(c2)) {
      // Both are style-only: the better wording, unless the retry drifted to another subject.
      sent = !sameSubject(c1.text, c2.text) ? c1 : better(c1, c2);
      if (sent === c1) source = 'model';
    } else if (safe(c2)) sent = c2;
    else if (safe(c1)) {
      sent = c1;
      source = 'model';
    } else {
      // Both failed a hard rule: one more call, simpler, pointed at a kind of thing not yet asked.
      calls.wording++;
      const kind = unaskedKinds(messages, false)[0];
      const c3 = evaluate(await complete([...blocks, { text: SIMPLE_INSTRUCTION + (kind ? ` Ask about this: ${kind}.` : '') }], msgs, GUIDE_MAX_TOKENS, 'story-interview'));
      if (c3.v.length) log(c3, 3);
      if (safe(c3)) sent = c3;
    }
    other = sent === c1 ? c2 : c1;
  }
  // Never send a line that still has two style faults: the other wording, or one plain fixed open line.
  if (sent && styleCount(sent) >= 2) {
    if (other && safe(other) && styleCount(other) < 2) sent = other;
    else {
      const open = lang === 'es' ? '¿Cómo están las cosas para usted ahora?' : 'Where do things stand for you now?';
      if (!asked.some((q) => q.trim() === open)) return done(open, 'question', 'fixed');
    }
  }

  // Every wording failed a safety rule. The ask is the fallback only when the draft floor is met and at least three story
  // questions were asked (the ceiling cannot be reached here); otherwise a plain invitation to write more. Never a code-written question.
  if (sent === null) {
    // Only "assumes" flags failed (the model's own caution): one plain open line, never a write-more dead end.
    const onlyAssumes = hits.length > 0 && hits.filter((h) => h.tier === 'safety').every((h) => h.guard === 'k');
    const openLine = lang === 'es' ? '¿Cómo están las cosas para usted ahora?' : 'Where do things stand for you now?';
    if (onlyAssumes && !asked.some((q) => q.trim() === openLine)) return done(openLine, 'question', 'fixed');
    if (info.pending && words >= minWords && storyQuestionCount(messages) >= 3) {
      fallback = 'ask';
      return done(ask1, 'ask', 'fixed');
    }
    if (!info.pending && words >= minWords && sufficient) {
      fallback = 'close';
      return done(closing, 'close', 'fixed', 'guard_fallback');
    }
    fallback = 'invite';
    return done(lang === 'es' ? INVITE_ES : INVITE_EN, 'say', 'fixed', 'guard_fallback, below the draft floor');
  }
  const text = sent.text;

  const q = text.charAt(0).toUpperCase() + text.slice(1);
  // "One more question." only where the close follows whatever they reply: the ceiling's last slot.
  if (lastSlot) return done(`${oneMore} ${q}`, 'question', source);
  return done(q, 'question', source);
}
