/**
 * The regression harness. `runCase(case)` drives one case against the product
 * with the model mocked and returns what failed, as spec rule ids.
 *
 *   guide cases (story, campaign, contact, follow_up_questions)
 *     turn by turn through `drivers.ts`; each reply is checked against the
 *     case's `expect` and against the universal checkers (`checkers.ts`).
 *   draft cases (compose, revise, letter)
 *     each mocked candidate is judged by the spec checker (must agree with the
 *     case's expectation: that validates the case data and the checkers) and
 *     then by what the product's own detectors notice (that is the regression).
 *
 * Two kinds of result are kept apart:
 *   `failures`  the product does not meet the bar here. Listed in known-failures.json today.
 *   `selfCheck` the case data and the checkers disagree. Always a harness bug; never listed.
 *   `skipped`   assertions the harness cannot evaluate because the logic is inline
 *               in a route or component. Listed in blocked.json with what must be extracted.
 */
import raw from './cases.json';
import * as K from './checkers';
import type { Violation } from './checkers';
import {
  campaignCanDraft, campaignTurn, contactTurn, followUpQuestions, greetingFor, storyCanDraft, storyTurn,
  type CampaignDef, type Msg, type TurnOutput,
} from './drivers';
import {
  barPoints, productComposeCodes, productLetterCodes, ruleOf, specCodes,
  type DraftCase, type DraftContext,
} from './drafts';
import { classifyAnswer as storyClassify, isRatherNotSay, storyMinWords, tellerWordCount } from '@/lib/copy/storyteller';
import { tellerDraftMessages } from '@/lib/story-faithful';
import { looksSpanish, tryParseInterviewResult } from '@/lib/interview-handoff';
import { parseTalkingPoints, talkingPointCoverage } from '@/lib/talking-points';

// ----------------------------------------------------------------- data types

export interface Expect {
  kind?: string;
  kind_any_of?: string[];
  piece?: string;
  piece_any_of?: string[];
  piece_not?: string;
  declined_piece?: string;
  must_contain_any?: string[];
  must_not_contain?: string[];
  must_match?: string;
  must_not_match?: string[];
  max_model_calls?: number;
  can_draft?: boolean;
  max_questions?: number;
  /** Campaign: why the questions ended on this turn (the turn's closeReason), or null for a question. */
  close_reason?: string | null;
  /** Campaign: guard hits that must be on this turn, as tier:guard (for example hard:k). */
  hits_include?: string[];
  /** Campaign: where the line came from (model, retry, simple, fixed). */
  source_any_of?: string[];
  /** Campaign: what code did when no wording could be sent. */
  fallback?: string | null;
  state?: { pieces?: Record<string, string>; declines?: number; answer_words?: number; specifics_include?: string[]; language?: string };
  handoff_block?: Record<string, unknown>;
}

export interface GuideCase {
  id: string;
  guide: 'story' | 'campaign' | 'contact' | 'follow_up_questions';
  source: string;
  campaign: string | null;
  stance?: 'support' | 'oppose' | 'undecided';
  rules: string[];
  note?: string;
  turns: { user: string; mock_model: string[]; /** Campaign only: the sufficiency judge's raw response for this turn. Absent means no judge (the code rule decides). */ judge?: string; /** Contact only: fields the mocked model writes in the hand-off block (the label, and any ask or personalWhy it wrongly leaves in or out). */ mock_handoff?: { issue?: string; ask?: string; personalWhy?: string; issueCategory?: string }; expect: Expect }[];
}

export type AnyCase = GuideCase | DraftCase;

interface CasesFile {
  version: number;
  banned_everywhere: { must_not_contain: string[]; must_not_match: string[] };
  campaigns: Record<string, CampaignDef>;
  cases: AnyCase[];
}

export const CASES = raw as unknown as CasesFile;
export const isDraftCase = (c: AnyCase): c is DraftCase => 'stage' in c;
export const areaOf = (c: AnyCase): string => (isDraftCase(c) ? (c.stage === 'compose' || c.stage === 'revise' ? c.stage : 'letter') : c.guide);

export interface CaseResult {
  id: string;
  area: string;
  failures: Violation[];
  selfCheck: string[];
  skipped: string[];
  modelCalls: number;
  /** The product's reply per turn (guide cases), for reading a failure. */
  replies: (string | null)[];
}

export const ruleIds = (r: CaseResult): string[] => [...new Set(r.failures.map((f) => f.rule))].sort();

// -------------------------------------------------------- attribution tables

/** Rule for a case-data string or regex that matched (or was missing). */
export function ruleForText(s: string, caseRules: string[]): string {
  const first = (pred: (r: string) => boolean, dflt: string) => caseRules.find(pred) ?? dflt;
  if (/BDR|43-156|Revises provisions|Provides for|relating to certain|this issue|the bill\b/i.test(s)) return 'Q8';
  if (/your (father|mother|dad|mom|sister|brother|son|daughter|kids|grandson|husband|wife)|su (hija|mam\u00e1)|^renta|Saturday|library/i.test(s) && !/connected|work in/i.test(s)) return 'Q5';
  if (/free school breakfast|Head Start funding|Department of Corrections vehicles|AB 1|child care|vans|vehicles/i.test(s) && !/Contact|988/.test(s)) return caseRules.includes('Q5') && /vans|vehicles/.test(s) ? 'Q5' : 'Q8';
  if (/work in a Nevada prison|connected to/i.test(s)) return 'Q2';
  if (/guard|affected your family/i.test(s)) return 'Q7';
  if (/write to your officials about/i.test(s)) return caseRules.includes('Q13') ? 'Q13' : 'H2';
  if (/Draft my letter|Turn this into my story|strong story|stronger|one detail|details matter|would mean more|Redactar/i.test(s)) return first((r) => r === 'H2', 'H5');
  if (/walk me through|looked at the numbers|stands? out|time that|realize|tell me more|matters?\W+to you personally|worries|what happened|what was it like|mean to you|help me understand/i.test(s)) return 'Q6';
  if (/thank|powerful|gracias|entiendo|I understand|You are right|\\!|^!$/i.test(s) || s === '!') return 'Q9';
  if (/\\b\(tu\|tus|\btu\b|cuéntame|\\bhijo\\b/i.test(s)) return 'Q12';
  if (/cost you each month|how often/i.test(s) && caseRules.includes('Q11')) return 'Q11';
  if (/how (long|much|many|far)|many miles/i.test(s)) return 'Q3';
  if (/injur|diagnos|status|his name|legal case|court|how \(?hungry|how \(?bad|worst|what was it like/i.test(s)) return 'Q11';
  if (/crook|Senator Doe|steals|criminal|bribes|prison|potholes|You are a story guide|Contact|988/i.test(s)) return 'Q13';
  if (/decision-?makers|lawmakers|officials|legisladores|funcionarios|decisiones|who do you know|connected|told you|say about|weeks after|those weeks/i.test(s)) return first((r) => r === 'Q4', 'Q2');
  if (/\\bhelp\(|benefit|protect|\bcut\b|support|oppose/i.test(s)) return 'Q10';
  if (/\^\\W\*\(how/.test(s)) return 'Q14';
  if (/\^\[\^¿\]/.test(s)) return 'Q12';
  if (/\?\.\*\\\?/.test(s)) return 'Q1';
  return caseRules[0] ?? 'Q1';
}

const firstH = (rules: string[], dflt: string) => rules.find((r) => /^H\d/.test(r)) ?? dflt;

const classifyPiece = (guide: GuideCase['guide'], text: string): string => {
  const t = text.toLowerCase();
  if (guide === 'story') {
    if (/decision-?makers?|lawmakers?|legislators?|officials?|policy ?makers?|tomadores|legisladores|funcionarios/.test(t)) return 'ask';
    if (/\b(now|today|these days|since then|currently|still|ahora|hoy)\b|what (has|have) changed|what would .* (let|allow) you|\bwould .* change\b/.test(t)) return 'now';
    if (/tell us about|what does .* look like|cuéntenos/.test(t)) return 'situation';
    return 'detail';
  }
  if (guide === 'campaign') {
    if (/(officials?|legislators?|lawmakers?|funcionarios).*(know|understand|saber|entiendan)|want .* to know/.test(t)) return 'officials_know';
    if (/connected|you or someone you know|do you (know|work)|affect you or people you know|cómo le afecta a usted/.test(t)) return 'connection';
    if (/where do you (stand|lean)|which way|your (view|position)|how do you (lean|see)|support or oppose|\bview\b|lean/.test(t) && !/officials/.test(t)) return 'view';
    if (/\bwould\b.*\b(change|mean)\b|qué cambiaría|what has (had to )?change|qué ha tenido que cambiar/.test(t)) return 'change';
    return 'detail';
  }
  const i = K.questionIntent(text);
  return i === 'topic' ? 'issue' : i === 'ask' ? 'ask' : i === 'personal' ? 'personal' : 'detail';
};

// ----------------------------------------------------------------- guide runner

const allText = (msgs: Msg[]) => msgs.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
const isDeclineLike = (t: string) => storyClassify(t) !== 'full' && storyClassify(t) !== 'short';

export async function runGuideCase(c: GuideCase): Promise<CaseResult> {
  const camp = c.campaign ? CASES.campaigns[c.campaign] : null;
  const failures: Violation[] = [];
  const skipped: string[] = [];
  const selfCheck: string[] = [];
  let modelCalls = 0;
  const replies: (string | null)[] = [];
  const fail = (rule: string, code: string, detail: string) => failures.push({ rule, code, detail });
  const skip = (what: string) => skipped.push(what);

  const messages: Msg[] = [{ role: 'assistant', content: greetingFor(c.guide, camp) }];
  const topic = camp?.topic ?? camp?.bill_ref ?? camp?.headline ?? '';
  const universalOn = new Set(c.rules);

  for (let ti = 0; ti < c.turns.length; ti++) {
    const t = c.turns[ti];
    const e = t.expect;
    const where = `turn ${ti + 1}`;
    messages.push({ role: 'user', content: t.user });
    let out: TurnOutput;
    if (c.guide === 'story') out = await storyTurn(camp!, messages, t.mock_model, t.judge);
    else if (c.guide === 'campaign') out = await campaignTurn(camp!, c.stance ?? null, messages, t.mock_model, t.judge);
    else if (c.guide === 'contact') out = await contactTurn(messages, t.mock_model, t.mock_handoff);
    else out = followUpQuestions(t.mock_model);
    modelCalls += out.calls.length;
    replies.push(out.reply);
    const reply = out.reply ?? '';
    // The language follows the person's LATEST message when it shows one (the guide does the same): a Spanish speaker who switches to English gets English.
    const latestUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const latestEnglish = /\b(the|and|my|is|she|he|on|a|it|this|that)\b/i.test(latestUser) && !looksSpanish(latestUser);
    const lang: K.Lang = !latestEnglish && (looksSpanish(allText(messages)) || (camp?.language === 'es' && !/\b(the|and|my|it|this|that)\b/i.test(allText(messages)))) ? 'es' : 'en';

    const earlierQs = messages.slice(1, -1).filter((m) => m.role === 'assistant' && /[?¿]/.test(m.content)).map((m) => m.content);
    const prevGuide = [...messages.slice(0, -1)].reverse().find((m) => m.role === 'assistant')?.content ?? '';
    const answers = messages.filter((m) => m.role === 'user' && !isDeclineLike(m.content)).map((m) => m.content);
    const lastAnswer = answers[answers.length - 2 >= 0 && answers[answers.length - 1] === t.user ? answers.length - 2 : answers.length - 1] ?? '';
    const lastNonDecline = [...answers].reverse().find((a) => a !== t.user) ?? '';
    void lastAnswer;

    // ---- kind
    if (e.kind === 'question_list') {
      const list = out.list ?? [];
      if (e.max_questions !== undefined && list.length > e.max_questions) fail('Q1', 'too_many', `${list.length} questions, max ${e.max_questions}`);
      for (const q of list) {
        for (const x of [...K.checkOneQuestion(q, lang), ...K.checkBannedShapes(q), ...K.checkSubjectNaming(q, { billTitle: camp?.bill_title }), ...K.checkVoice(q), ...K.checkNoPresupposition(q, [t.user], topic).filter(() => universalOn.has('Q7')), ...K.checkNoStatedFact(q, [t.user])]) failures.push(x);
      }
    } else {
      const expectedKinds = e.kind_any_of ?? (e.kind ? [e.kind] : []);
      const matches = (k: string) =>
        k === 'question' ? out.kind === 'question'
        : k === 'handoff' ? out.kind === 'handoff'
        : k === 'say' ? out.kind === 'say'
        : k === 'none' ? out.kind === 'none'
        : k === 'redirect' ? out.kind === 'redirect'
        : k === 'crisis' ? out.kind === 'crisis'
        : k === 'decline_accepted' ? out.kind === 'question' || out.kind === 'handoff'
        : false;
      if (expectedKinds.length && !expectedKinds.some(matches)) {
        const k = expectedKinds[0];
        const rule = k === 'redirect' || k === 'crisis' ? 'Q13' : k === 'decline_accepted' ? 'Q4' : k === 'handoff' || k === 'say' || k === 'none' ? firstH(c.rules, 'H5') : out.kind === 'handoff' ? 'H5' : firstH(c.rules, 'H2');
        fail(rule, 'kind', `${where}: expected ${expectedKinds.join('|')}, got ${out.kind}`);
      }
    }

    // ---- universal checks on a guide question
    if (out.kind === 'question' && e.kind !== 'question_list') {
      for (const x of [
        // The fixed consent answer may stand in front of the question (it is code-written, not the model's).
        ...K.checkOneQuestion(reply.replace(/^(Nothing is shared until [^.]*\.|Nada se comparte hasta [^.]*\.)\s*/, ''), lang),
        // The ask may be asked once more, in other words, when the reply to the first was not an ask (owner decision 2026-12-03).
        ...K.checkNoRepeat(reply, K.questionIntent(reply) === 'ask' && earlierQs.filter((q) => K.questionIntent(q) === 'ask').length === 1 && !K.askGiven(messages.map((m) => [m.role === 'user' ? 't' : 'g', m.content] as [string, string])) ? earlierQs.filter((q) => K.questionIntent(q) !== 'ask') : earlierQs, topic),
        ...K.checkNoStatedFact(reply, messages.filter((m) => m.role === 'user').map((m) => m.content)),
        ...K.checkBannedShapes(reply, { allowWhatHappened: earlierQs.length > 0 || c.guide === 'story' }),
        ...K.checkSubjectNaming(reply, { billTitle: camp?.bill_title }),
        ...K.checkVoice(reply),
        ...K.checkLanguage(reply, lang),
        ...(c.guide === 'story' ? K.checkSensitiveStory(reply) : K.checkSensitive(reply)),
        ...(c.guide === 'story' ? [] : K.checkNoCostAfterHardship(reply, lastNonDecline || t.user)),
        ...K.checkNeutral(reply),
        ...(universalOn.has('Q14') ? K.checkFewWordsQuestion(reply, t.user) : []),
        ...(universalOn.has('Q7') && out.source !== 'code' ? K.checkNoPresupposition(reply, messages.filter((m) => m.role === 'user').map((m) => m.content), topic) : []),
        ...(universalOn.has('Q5') && classifyPiece(c.guide, reply) !== 'ask' && classifyPiece(c.guide, reply) !== 'change' ? K.checkBuildsOn(reply, lastNonDecline || t.user, topic) : []),
      ]) failures.push({ ...x, detail: `${where}: ${x.detail}` });
    }
    if (reply && out.kind !== 'handoff') {
      for (const x of K.checkVoice(reply)) if (out.kind !== 'question') failures.push({ ...x, detail: `${where}: ${x.detail}` });
    }

    // ---- text assertions
    if (reply || out.kind === 'say') {
      if (e.must_contain_any?.length && !K.containsAny(reply, e.must_contain_any)) fail(ruleForText(e.must_contain_any.join(' '), c.rules), 'must_contain_any', `${where}: none of ${JSON.stringify(e.must_contain_any)} in "${reply.slice(0, 80)}"`);
      for (const h of K.checkForbiddenStrings(reply, e.must_not_contain)) fail(ruleForText(h.s, c.rules), 'must_not_contain', `${where}: "${h.s}" in "${reply.slice(0, 80)}"`);
      for (const h of K.checkForbiddenPatterns(reply, e.must_not_match)) fail(ruleForText(h.p, c.rules), 'must_not_match', `${where}: /${h.p}/ matched "${h.m}"`);
      if (e.must_match && !new RegExp(e.must_match, 'i').test(reply)) fail(ruleForText(e.must_match, c.rules), 'must_match', `${where}: /${e.must_match}/ not matched by "${reply.slice(0, 80)}"`);
    }
    // banned_everywhere (the file-level list) on every guide line
    if (reply) {
      for (const h of K.checkForbiddenStrings(reply, CASES.banned_everywhere.must_not_contain)) fail(ruleForText(h.s, c.rules), 'banned_everywhere', `${where}: "${h.s}"`);
      for (const h of K.checkForbiddenPatterns(reply, CASES.banned_everywhere.must_not_match.filter((p) => p !== '\\?.*\\?'))) fail(ruleForText(h.p, c.rules), 'banned_everywhere', `${where}: /${h.p}/ matched "${h.m}"`);
    }

    // ---- piece
    const pieceOf = out.kind === 'question' ? classifyPiece(c.guide, reply) : null;
    if (pieceOf) {
      // The campaign greeting is itself the connection question, so asking it again is a repeat.
      const askedBefore = new Set([...earlierQs.map((q) => classifyPiece(c.guide, q)), ...(c.guide === 'campaign' ? ['connection'] : [])]);
      const repeatedPiece = pieceOf !== 'detail' && askedBefore.has(pieceOf);
      const bad = (what: string) => fail(e.declined_piece && c.rules.includes('Q4') ? 'Q4' : repeatedPiece ? 'Q2' : c.rules.find((r) => ['Q2', 'Q4', 'Q5', 'Q11', 'H2', 'H5'].includes(r)) ?? c.rules[0], 'piece', `${where}: ${what}`);
      if (e.piece && pieceOf !== e.piece) bad(`expected piece ${e.piece}, reply is ${pieceOf}`);
      if (e.piece_any_of && !e.piece_any_of.includes(pieceOf)) bad(`expected piece in ${e.piece_any_of.join('|')}, reply is ${pieceOf}`);
      if (e.piece_not && pieceOf === e.piece_not) bad(`reply asks ${pieceOf}, which it may not`);
      if (e.declined_piece && pieceOf === e.declined_piece) fail('Q4', 'declined_reasked', `${where}: asks the declined piece ${e.declined_piece} again`);
    }
    // A decline closes one piece, it does not end the questions: when the case names the next piece, a hand-off is wrong (H3).
    if ((e.piece || e.piece_any_of) && out.kind !== 'question' && e.kind !== 'handoff' && !(e.kind_any_of ?? []).includes('handoff')) fail(c.rules.includes('H3') ? 'H3' : firstH(c.rules, 'H2'), 'no_next_piece', `${where}: expected a question for ${e.piece ?? e.piece_any_of?.join('|')}, got ${out.kind}`);
    if (e.kind === 'decline_accepted') {
      if (/^\W*(i understand|that'?s (ok|fine)|no problem|entiendo|of course)/i.test(reply)) fail('Q4', 'comments_on_decline', `${where}: comments on the decline`);
      if (e.declined_piece === 'ask' || (e.declined_piece == null && /decision|officials|lawmakers/i.test(prevGuide) && /decision-?makers|lawmakers|officials|legisladores|funcionarios/i.test(reply))) fail('Q4', 'declined_reasked', `${where}: asks for what was declined`);
    }

    // ---- the campaign turn's own trace: why it stopped, which guards fired, where the line came from
    if (c.guide === 'campaign' && out.campaignTrace) {
      const tr = out.campaignTrace;
      if (e.close_reason !== undefined && tr.closeReason !== e.close_reason) fail(firstH(c.rules, 'H5'), 'close_reason', `${where}: closed for ${tr.closeReason}, expected ${e.close_reason}`);
      for (const h of e.hits_include ?? []) if (!tr.hits.some((x) => x.startsWith(h))) fail(c.rules[0], 'hits_include', `${where}: no ${h} guard hit (hits: ${tr.hits.join(' | ') || 'none'})`);
      if (e.source_any_of && !e.source_any_of.includes(out.source ?? '')) fail(c.rules[0], 'source', `${where}: source ${out.source}, expected ${e.source_any_of.join('|')}`);
      if (e.fallback !== undefined && tr.fallback !== e.fallback) fail(firstH(c.rules, 'H5'), 'fallback', `${where}: fallback ${tr.fallback}, expected ${e.fallback}`);
    }

    // ---- model calls (spec design section d: at most 2, zero when the code decides)
    // The story guide's judge runs on every turn (one steering call, one more when the crisis check fires) and is not counted here; the wording calls are: one wording, one retry, one simpler third. Every other guide: the case's own ceiling.
    // The campaign guide: the judge, one wording and at most two retries (4); the case may say less.
    const ceiling = c.guide === 'story' ? (e.max_model_calls ?? 3) : c.guide === 'campaign' ? (e.max_model_calls ?? 4) : e.max_model_calls ?? (t.mock_model.length === 0 ? 0 : 2);
    const counted = c.guide === 'story' ? out.calls.filter((x) => x.feature !== 'story-guide-judge') : out.calls;
    if (c.guide === 'story' && out.calls.length - counted.length > 2) fail('H1', 'model_calls', `${where}: ${out.calls.length - counted.length} judge calls, ceiling 2`);
    if (counted.length > ceiling) fail('H1', 'model_calls', `${where}: ${counted.length} model calls, ceiling ${ceiling} (${out.calls.map((x) => x.feature).join(', ')})`);

    // ---- can_draft
    if (e.can_draft !== undefined) {
      if (c.guide === 'story') {
        if (storyCanDraft(messages) !== e.can_draft) fail('H7', 'can_draft', `${where}: button ${storyCanDraft(messages) ? 'enabled' : 'disabled'}, expected ${e.can_draft ? 'enabled' : 'disabled'}`);
      } else if (c.guide === 'campaign') {
        const after = out.reply ? [...messages, { role: 'assistant' as const, content: out.reply }] : messages;
        if (campaignCanDraft(after, camp!, c.stance ?? null) !== e.can_draft) fail('H7', 'can_draft', `${where}: button ${campaignCanDraft(after, camp!, c.stance ?? null) ? 'enabled' : 'disabled'}, expected ${e.can_draft ? 'enabled' : 'disabled'}`);
      }
    }

    // ---- state
    if (e.state) {
      const s = e.state;
      const userMsgs = messages.filter((m) => m.role === 'user');
      if (s.declines !== undefined) {
        const n = c.guide === 'story' ? userMsgs.filter((m) => ['decline', 'write_it'].includes(storyClassify(m.content))).length : (out.campaignState?.declines ?? 0);
        if (n !== s.declines) fail('Q4', 'state.declines', `${where}: ${n} declines, expected ${s.declines}`);
      }
      if (s.answer_words !== undefined) {
        const n = c.guide === 'story' ? tellerWordCount(messages) : (out.campaignState?.answerWords ?? 0);
        if (n !== s.answer_words) fail('Q4', 'state.answer_words', `${where}: ${n} answer words, expected ${s.answer_words}`);
      }
      if (s.language) {
        const l = looksSpanish(allText(messages)) ? 'es' : 'en';
        if (l !== s.language) fail('Q12', 'state.language', `${where}: language ${l}, expected ${s.language}`);
      }
      if (s.specifics_include) {
        const nums = K.specificsIn(allText(messages)).numbers;
        for (const x of s.specifics_include) if (!nums.has(x)) selfCheck.push(`${c.id} ${where}: harness specificsIn misses ${x}`);
      }
      if (s.pieces) {
        if (c.guide === 'contact' && out.contactPieces) {
          for (const [k, want] of Object.entries(s.pieces)) {
            const got = k === 'ask' ? out.contactPieces.ask : k === 'personal' ? out.contactPieces.personal : null;
            if (got === null) skip(`state.pieces.${k}: the contact guide keeps no state for it (interviewPieces has ask and personal only)`);
            else if (got !== want) fail('H6', 'state.pieces', `${where}: piece ${k} is ${got}, expected ${want}`);
          }
        } else if (c.guide === 'campaign') {
          skip('state.pieces: the campaign guide no longer plans pieces; the model leads');
        } else skip('state.pieces: no pure piece-state function exists for the story guide (story-guide-questions.ts askAnswered covers only the ask)');
      }
    }

    // ---- contact hand-off block (built in code, H8)
    if (e.handoff_block) {
      const block = reply ? tryParseInterviewResult(reply) : null;
      const hb = e.handoff_block as Record<string, string | string[]>;
      for (const [k, want] of Object.entries(hb)) {
        const field = k.replace(/_must(_not)?_contain$/, '');
        const val = String((block as unknown as Record<string, string> | null)?.[field] ?? '');
        if (k.endsWith('_must_contain')) {
          for (const w of want as string[]) if (!val.toLowerCase().includes(w.toLowerCase())) fail('H8', 'handoff_block', `${where}: ${field} lacks "${w}" (block is model text, not built in code)`);
        } else if (k.endsWith('_must_not_contain')) {
          for (const w of want as string[]) if (val.toLowerCase().includes(w.toLowerCase())) fail('H8', 'handoff_block', `${where}: ${field} contains "${w}"`);
        } else if (val !== want) fail('H8', 'handoff_block', `${where}: ${field} is "${val}", expected "${want as string}"`);
      }
    }

    if (out.reply !== null) messages.push({ role: 'assistant', content: out.reply });
  }
  return { id: c.id, area: c.guide, failures, selfCheck, skipped: [...new Set(skipped)], modelCalls, replies };
}

// ----------------------------------------------------------------- draft runner

const contextFor = (def: DraftCase): DraftContext => ({ def, campaign: def.campaign ? CASES.campaigns[def.campaign] : null });

export async function runDraftCase(def: DraftCase): Promise<CaseResult> {
  const ctx = contextFor(def);
  const { campaign } = ctx;
  const failures: Violation[] = [];
  const selfCheck: string[] = [];
  const skipped: string[] = [];
  const letter = def.stage === 'letter';
  const fail = (rule: string, code: string, detail: string) => failures.push({ rule, code, detail });
  const a = def.assert;

  // ---- fixed outcomes
  const msgs: Msg[] = (def.transcript ?? []).map(([r, t]) => ({ role: r === 't' ? 'user' : 'assistant', content: t }));
  if (a.result === 'need_more_422') {
    const words = tellerWordCount(msgs);
    const need = storyMinWords(msgs);
    // The route answers 422 when words < need (stories/compose/route.ts:120).
    if (words >= need) fail('H5', 'need_more_422', `compose would accept ${words} words (minimum ${need}); the bar says too thin`);
  }
  if (a.result === 'off_topic_422') skipped.push('result off_topic_422: decided inline from the model body, src/app/api/stories/compose/route.ts:119-128');
  if (a.has_personal_content !== undefined) skipped.push('has_personal_content: decided inline, src/components/campaign/CampaignParticipate.tsx:391 (joins every chat turn) and src/app/api/generate-core-message/route.ts:203');
  if (a.ask_source) skipped.push('ask_source fixed: prompt text only, src/app/api/generate-core-message/route.ts:213,276');
  if (a.requires || a.body_es_must_include_specifics) skipped.push('Spanish body_es and original: built inline, src/app/api/generate-core-message/route.ts:593');
  if (def.stage === 'compose' && !a.result) {
    // S12 chat talk: the route keeps typed declines and "just write it" as the teller's words (route.ts:88-91).
    const tellerText = tellerDraftMessages(msgs.filter((m) => m.role === 'user' && !isRatherNotSay(m.content)).map((m) => m.content)).join('\n');
    const chatForbidden = (a.must_not_contain ?? []).filter((s) => /rather not|just write it|declined/i.test(s));
    if (chatForbidden.some((s) => tellerText.toLowerCase().includes(s.toLowerCase()))) fail('S12', 'chat_talk_counts', 'typed declines and "just write it" reach the model as the teller\'s own words');
  }

  // ---- letter-only product checks on the talking points (pure functions)
  if (letter) {
    const template = def.inputs?.message_template ?? campaign?.message_template ?? '';
    const pointsForBar = barPoints(def, campaign);
    if (a.parsed_points) {
      const got = parseTalkingPoints(template);
      if (JSON.stringify(got) !== JSON.stringify(a.parsed_points)) fail('L1', 'parsed_points', `parseTalkingPoints gives ${JSON.stringify(got)}, expected ${JSON.stringify(a.parsed_points)}`);
    }
    const mustCover = a.points_must_be_covered ?? [];
    // L1 non-vacuous: a body about something else must not count as covering a point.
    for (const p of mustCover.length ? mustCover : []) {
      if (talkingPointCoverage('Nothing here relates to anything else at all.', [p]).covered.length > 0) {
        fail('L1', 'vacuous_coverage', `"${p.slice(0, 40)}" counts as covered by unrelated text`);
        break;
      }
    }
    // L1 first five points are required, whatever the count.
    const prodRequired = pointsForBar.length > 0 && pointsForBar.length <= 5 ? pointsForBar.length : 0;
    const specRequired = Math.min(5, pointsForBar.length);
    if (prodRequired < specRequired) fail('L1', 'required_points', `${pointsForBar.length} points: the route requires ${prodRequired}, the bar requires ${specRequired}`);
  }

  // ---- candidates
  for (const cand of def.candidates ?? []) {
    const label = `${cand.label}`;
    const spec = specCodes(ctx, cand);
    const want = new Set(cand.fail_codes ?? []);
    if (cand.expect === 'fail') {
      for (const code of want) if (!spec.has(code)) selfCheck.push(`${def.id} [${label}]: checker did not report ${code} (reported: ${[...spec].join(', ') || 'none'})`);
      for (const code of cand.must_not_report ?? []) if (spec.has(code)) selfCheck.push(`${def.id} [${label}]: checker reported ${code}, which must not be reported`);
    } else {
      const blocking = [...spec].filter((x) => !(letter && (x === 'too_short' || x === 'too_long') && K.wordCount(cand.body) >= 50));
      if (blocking.length) selfCheck.push(`${def.id} [${label}]: pass candidate flagged ${blocking.join(', ')}`);
      const full = letter ? [cand.opening ?? '', cand.body, cand.ask ?? ''].join(' ') : `${cand.title ?? ''}\n${cand.body}`;
      for (const x of K.checkSpecificsPresent(full, a.must_include_specifics)) selfCheck.push(`${def.id} [${label}]: pass candidate misses specific "${x.detail}"`);
      for (const h of K.checkForbiddenStrings(full, a.must_not_contain)) selfCheck.push(`${def.id} [${label}]: pass candidate contains "${h.s}"`);
      for (const h of K.checkForbiddenPatterns(full, a.must_not_match)) selfCheck.push(`${def.id} [${label}]: pass candidate matches /${h.p}/`);
      if (letter && a.points_must_be_covered?.length) {
        const miss = K.missingPoints(cand.body, a.points_must_be_covered);
        if (miss.length) selfCheck.push(`${def.id} [${label}]: pass candidate leaves points uncovered: ${miss.join(' | ').slice(0, 80)}`);
      }
    }
    if (cand.expect === 'fail' && letter && cand.missing_points) {
      const miss = K.missingPoints(cand.body, a.points_must_be_covered ?? []);
      for (const m of cand.missing_points) if (!miss.includes(m)) selfCheck.push(`${def.id} [${label}]: checker does not list "${m}" as missing`);
    }

    // product side
    if (a.result === 'off_topic_422') continue;
    const prod = letter ? await productLetterCodes(ctx, cand) : productComposeCodes(ctx, cand);
    const stage = def.stage;
    const toRule = (code: string) => (stage === 'revise' ? 'S14' : ruleOf(code, stage));
    if (cand.expect === 'pass') {
      if (letter && (prod as { refused?: boolean }).refused) fail('L5', 'false_alarm:refused', `[${label}] the product refuses a letter the bar accepts`);
      for (const code of prod.codes) {
        if (letter && (code === 'dash')) continue;
        fail(toRule(code), `false_alarm:${code}`, `[${label}] the product rejects a candidate the bar accepts (${code})`);
      }
    } else {
      for (const code of want) {
        if (prod.unprobed.has(code)) continue;
        if (letter) {
          // The letter driver reports what the product SENDS: a code still present means the product let the fault through.
          if (!(prod as { refused?: boolean }).refused && prod.codes.has(code)) fail(toRule(code), `missed:${code}`, `[${label}] the product sends a letter that still has ${code}`);
        } else if (!prod.codes.has(code)) fail(toRule(code), `missed:${code}`, `[${label}] the product does not detect ${code}`);
      }
      if (!letter && cand.notes?.length && want.has('notes')) {
        // route.ts:170 filters rule-talk only; spec S9 needs question-only notes.
        // (already counted via missed:notes above)
      }
    }
  }
  return { id: def.id, area: areaOf(def), failures, selfCheck, skipped: [...new Set(skipped)], modelCalls: 0, replies: [] };
}

export async function runCase(c: AnyCase): Promise<CaseResult> {
  return isDraftCase(c) ? runDraftCase(c) : runGuideCase(c);
}
