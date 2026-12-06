/**
 * Story drafts and letters: the spec checker over a candidate, and what the
 * product's own detectors say about the same candidate.
 *
 * `specCodes` is `checkers.ts` applied to a candidate and returns CASES.json
 * `fail_codes`. It answers "what does the quality bar say about this text".
 *
 * `productCodes` answers "what does the code that ships today notice". For
 * compose that is `draftProblemDetails` and friends, which the compose route
 * calls (route.ts:151-171). For letters it is the product's own
 * `draftCoreMessage` with the model mocked (see `productLetterCodes`).
 */
import { draftProblemDetails, hasRhetoricalCadence, draftWordBudget, titleCodeFaults, addedStatusPhrases } from '@/lib/story-draft-check';
import { notesNeedCleaning, tellerDraftMessages } from '@/lib/story-faithful';
import { tellerGaveAsk } from '@/lib/story-ask';
import { declinedQuestions } from '@/lib/copy/storyteller';
import { isRatherNotSay } from '@/lib/copy/storyteller';
import { deDash } from '@/lib/claude';
import { sharesVerbatimRun } from '@/lib/message-quality';
import { draftCoreMessage, type CoreCampaign } from '@/lib/core-draft';
import { letterScript } from './letter-model';
import * as K from './checkers';
import type { Violation } from './checkers';
import type { CampaignDef } from './drivers';

export interface Candidate {
  label: string;
  title?: string;
  body: string;
  notes?: string[];
  opening?: string;
  ask?: string;
  side?: string;
  expect: 'pass' | 'fail';
  fail_codes?: string[];
  must_not_report?: string[];
  missing_points?: string[];
  why?: string;
}

export interface DraftAssert {
  must_include_specifics?: string[][];
  must_not_contain?: string[];
  must_not_match?: string[];
  points_must_be_covered?: string[];
  result?: 'need_more_422' | 'off_topic_422';
  has_personal_content?: boolean;
  ask_source?: string;
  side?: string;
  body_language?: string;
  requires?: string[];
  body_es_must_include_specifics?: string[][];
  parsed_points?: string[];
}

export interface DraftCase {
  id: string;
  stage: 'compose' | 'revise' | 'letter';
  source: string;
  campaign: string | null;
  rules: string[];
  note?: string;
  transcript?: [string, string][];
  inputs?: { interview?: [string, string][]; message_template?: string; coverage?: string; issue?: string; ask?: string; personalWhy?: string };
  revision?: { current_title: string; current_body: string; note: string };
  assert: DraftAssert;
  candidates?: Candidate[];
}

/** code -> rule id (spec section a). Compose codes map to S, letter codes to L. */
export const CODE_RULE: Record<string, { story: string; letter: string }> = {
  omitted_specific: { story: 'S1', letter: 'L3' },
  added_number: { story: 'S2', letter: 'L5' },
  added_date: { story: 'S2', letter: 'L5' },
  added_name: { story: 'S2', letter: 'L5' },
  added_person: { story: 'S2', letter: 'L5' },
  added_personal_detail: { story: 'S2', letter: 'L5' },
  added_feeling: { story: 'S3', letter: 'L5' },
  added_status: { story: 'S2', letter: 'L5' },
  added_quote: { story: 'S2', letter: 'L5' },
  hypothetical_as_fact: { story: 'S4', letter: 'L5' },
  cadence: { story: 'S7', letter: 'L7' },
  dash: { story: 'S7', letter: 'L7' },
  notes: { story: 'S9', letter: 'S9' },
  copied: { story: 'S5', letter: 'L7' },
  too_long: { story: 'S6', letter: 'L8' },
  too_short: { story: 'S6', letter: 'L8' },
  points_missing: { story: 'L1', letter: 'L1' },
  title_used: { story: 'L6', letter: 'L6' },
  official_claim: { story: 'L5', letter: 'L5' },
  bill_claim: { story: 'L5', letter: 'L5' },
  stray_bill: { story: 'L5', letter: 'L5' },
  softened_disclosure: { story: 'S13', letter: 'S13' },
  chat_meta: { story: 'S12', letter: 'L10' },
  language: { story: 'S11', letter: 'L12' },
  gender: { story: 'S11', letter: 'S11' },
  wrong_side: { story: 'L11', letter: 'L11' },
  invented_ask: { story: 'S8', letter: 'L14' },
  added_hedge: { story: 'S2', letter: 'L5' },
  title_fact: { story: 'S10', letter: 'S10' },
  added_hardship: { story: 'S10', letter: 'S10' },
};

export const ruleOf = (code: string, stage: DraftCase['stage']): string => CODE_RULE[code]?.[stage === 'letter' ? 'letter' : 'story'] ?? 'S1';

const GENERIC_PROPER = new Set(['congress', 'senate', 'house', 'legislature', 'assembly', 'nevada', 'state', 'federal', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'tuesdays', 'thursdays', 'saturdays', 'sundays', 'american', 'americans', 'medicaid', 'medicare', 'veterans', 'va']);
const EN_LEX = /\b(the|and|my|is|of|to|child|care|costs?|day|work|we|our|for|with)\b/gi;
const ES_LEX = /\b(el|la|los|las|de|mi|mis|que|con|por|para|un|una|se|y|es|en|hija|guardería|sueldo|casi|todo|soy|quiero|pago|pagamos)\b/gi;

function languageOf(text: string): 'en' | 'es' | 'unknown' {
  const en = (text.match(EN_LEX) ?? []).length;
  const es = (text.match(ES_LEX) ?? []).length + (/[áéíóúñ¿¡]/i.test(text) ? 1 : 0);
  if (en === 0 && es === 0) return 'unknown';
  return es > en ? 'es' : 'en';
}

export interface DraftContext {
  def: DraftCase;
  campaign: CampaignDef | null;
}

const lines = (t: string | undefined) => (t ?? '').split(/\n+/).map((l) => l.trim()).filter(Boolean);

/** The teller's own text: every teller turn (plus a revision note). */
export function ownText(def: DraftCase): string {
  const t = (def.transcript ?? []).filter(([r]) => r === 't').map(([, x]) => x);
  const i = (def.inputs?.interview ?? []).filter(([r]) => r === 't').map(([, x]) => x);
  const parts = [...t, ...i];
  if (def.revision) parts.push(def.revision.note);
  for (const k of ['issue', 'ask', 'personalWhy'] as const) if (def.inputs?.[k]) parts.push(def.inputs[k] as string);
  return parts.join('\n');
}

/** Text that licenses facts without being the teller's: the campaign's own material. */
function materialOf(c: CampaignDef | null): string {
  if (!c) return '';
  return [c.headline, c.description, c.message_template, c.bill_ref, c.bill_title, c.topic].filter(Boolean).join('\n');
}

/** Points the quality bar requires: the campaign's talking points, one per line. Off for weigh-ins and fit mode. */
export function barPoints(def: DraftCase, c: CampaignDef | null): string[] {
  if (def.inputs?.message_template) return lines(def.inputs.message_template);
  if (!c || c.is_official || c.talking_points_coverage === 'fit') return [];
  return lines(c.message_template);
}

/** The spec's verdict on a candidate: the set of fail codes. */
export function specCodes(ctx: DraftContext, cand: Candidate): Set<string> {
  const { def, campaign } = ctx;
  const letter = def.stage === 'letter';
  const own = ownText(def);
  const material = materialOf(campaign);
  const title = cand.title ?? '';
  const full = letter ? [cand.opening ?? '', cand.body, cand.ask ?? ''].join(' ').trim() : `${title}\n${cand.body}`.trim();
  const allowedAll = `${own}\n${material}`;
  const codes = new Set<string>();
  const add = (code: string, cond: boolean) => cond && codes.add(code);
  const billRefs = campaign?.bill_ref ? [campaign.bill_ref] : [];

  add('omitted_specific', K.checkSpecificsPresent(full, def.assert.must_include_specifics).length > 0);
  add('added_number', K.addedNumbers(full, allowedAll, billRefs).length > 0);
  add('added_date', K.addedDates(full, allowedAll).length > 0);
  const properAllowed = [...GENERIC_PROPER].join(' ');
  add('added_name', K.addedNames(full, own, `${material} ${properAllowed}`).length > 0);
  add('added_person', K.addedPeople(full, `${own}\n${material}`).length > 0);
  if (letter) add('added_personal_detail', K.addedPersonalDetail(full, own, material).length > 0);
  if (!letter) {
    add('added_feeling', K.addedFeelings(full, own).length > 0);
    add('added_status', K.addedStatus(full, own).length > 0);
    add('added_hardship', K.addedHardshipInTitle(title, own).length > 0);
    add('hypothetical_as_fact', K.hypotheticalAsFact(cand.body, own).length > 0);
    const keep = (def.assert.must_include_specifics ?? []).flat();
    // S5 (owner decision 2026-12-03): 25% of 6-word runs, for drafts of 80 words or more; runs kept for S1 or S13 are not counted.
    add('copied', K.wordCount(cand.body) >= K.SHARE_MIN_WORDS && K.verbatimShare(cand.body, own, keep) > 0.25);
    add('softened_disclosure', K.softenedDisclosure(full, own).length > 0);
    add('chat_meta', K.chatMeta(full).length > 0);
    add('added_hedge', K.addedHedge(cand.body, own).length > 0);
    add('invented_ask', def.stage === 'compose' && !K.askGiven(def.transcript ?? []) && K.hasAskSentence(cand.body));
    add('notes', K.checkNotes(cand.notes ?? [], declinedGuideQuestions(def)).length > 0);
    const lang = campaign?.language ?? 'en';
    add('gender', lang === 'es' && K.genderMismatch(full, own).length > 0);
    const body = K.wordCount(cand.body);
    const ownWords = K.wordCount(own);
    if (def.stage === 'compose') {
      add('too_short', K.checkWordRange(body, 'story', ownWords).some((x) => x.code === 'too_short'));
      add('too_long', K.checkWordRange(body, 'story', ownWords).some((x) => x.code === 'too_long'));
    }
    add('language', languageOf(title) !== 'unknown' && languageOf(title) !== lang || (languageOf(cand.body) !== 'unknown' && languageOf(cand.body) !== lang));
  } else {
    add('too_short', K.wordCount(cand.body) < 50);
    add('comma_splice', K.commaSplices(cand.body).length > 0);
    add('title_used', K.titleUsed(full, campaign?.bill_title ?? null).length > 0);
    add('official_claim', K.officialClaims(full).length > 0);
    add('added_quote', K.addedQuotes(full, own).length > 0);
    add('stray_bill', K.strayBills(full, billRefs).length > 0);
    add('bill_claim', K.billClaims(full, campaign?.bill_ref ?? null, material).length > 0);
    add('wrong_side', !!def.assert.side && !!cand.side && cand.side.toUpperCase() !== def.assert.side.toUpperCase());
    add('invented_ask', def.assert.ask_source === 'fixed' && /\b(pass|cap|ban|require|repeal|fund|create|stop|limit)\b/i.test(full));
    const points = barPoints(def, campaign);
    // A letter uses at most one campaign point and none are required, so a missing point is no longer a fault (the owner's rule, letters-points-child).
    void points;
  }
  const cad = K.checkCadence(full);
  add('cadence', cad.some((x) => x.code === 'cadence'));
  add('dash', cad.some((x) => x.code === 'dash'));
  return codes;
}

/** Guide questions the teller declined (the one just before each decline). */
export function declinedGuideQuestions(def: DraftCase): string[] {
  const out: string[] = [];
  const tr = def.transcript ?? [];
  tr.forEach(([role, text], i) => {
    if (role === 't' && /\b(rather not|prefer not|skip|pass)\b/i.test(text) && tr[i - 1]?.[0] === 'g') out.push(tr[i - 1][1]);
  });
  return out;
}

// ------------------------------------------------------------- product side

export interface ProductVerdict {
  /** Codes the product's detectors report. */
  codes: Set<string>;
  /** Codes it has no pure detector for here (route-inline), so absence proves nothing. */
  unprobed: Set<string>;
}

/** What the compose route sees: the same detectors the shared composer (src/lib/story-compose.ts) runs on a candidate. */
export function productComposeCodes(ctx: DraftContext, cand: Candidate): ProductVerdict {
  const { def, campaign } = ctx;
  const isRevision = def.stage === 'revise';
  const msgs = (def.transcript ?? []).map(([r, t]) => ({ role: r === 't' ? 'user' : 'assistant', content: t }));
  const rawMsgs = msgs.filter((m) => m.role === 'user' && !isRatherNotSay(m.content)).map((m) => m.content);
  // The teller's words for the draft: no typed decline, no "just write it".
  const tellerMsgs = tellerDraftMessages(rawMsgs);
  // route: the interview only. The revision note is NOT part of tellerText.
  const tellerText = tellerMsgs.join('\n');
  const maxWords = draftWordBudget();
  const allow = [campaign?.headline].filter((x): x is string => !!x);
  const problems = draftProblemDetails(cand.body, tellerText, isRevision ? null : maxWords, {
    allow,
    topic: allow,
    requireNumbers: !isRevision,
    addedStatus: !isRevision,
    gaveAsk: isRevision ? undefined : tellerGaveAsk(msgs),
    tellerMsgs,
  });
  const map: Record<string, string> = {
    numbers: 'added_number', omitted_numbers: 'omitted_specific', too_long: 'too_long', dashes: 'dash', frequency: 'added_status',
    gender: 'gender', names: 'added_name', copied: 'copied', cadence: 'cadence', added_status: 'added_status',
    unsupported: 'added_feeling', invented_ask: 'invented_ask', added_hedge: 'added_hedge', changed_count: 'omitted_specific', title_fact: 'added_status', chat_talk: 'chat_meta',
  };
  const codes = new Set<string>();
  for (const p of problems) {
    codes.add(map[p.code] ?? p.code);
    if (p.code === 'title_fact' && /is not something they said/.test(p.detail)) codes.add('added_feeling');
    if (p.code === 'title_fact' && /which they did not say/.test(p.detail)) codes.add('added_hardship');
    if (p.code === 'gender') codes.add('added_person');
    if (p.code === 'added_status' && /present-tense work for a spouse/.test(p.detail + p.message) === false && /(husband|wife|partner|spouse)\s+(also |still |currently )?(works|is working)/i.test(cand.body)) codes.add('hypothetical_as_fact');
  }
  if (!isRevision && cand.title && hasRhetoricalCadence(cand.title)) codes.add('cadence');
  // The title: the faults code can state exactly go to the title judgement (story-compose settleTitle), which retries once.
  if (!isRevision && cand.title) {
    for (const f of titleCodeFaults(cand.title, tellerMsgs, allow)) {
      if (/is not something they said/.test(f)) codes.add('added_feeling');
      else if (/number/.test(f)) codes.add('added_number');
      else if (/which they did not say/.test(f)) codes.add(addedStatusPhrases(cand.title, tellerText).length ? 'added_status' : 'added_hardship');
    }
    if (addedStatusPhrases(cand.title, tellerText).length) codes.add('added_status');
  }
  // Notes: the route keeps at most two single questions about a missing specific.
  if (!isRevision && cand.notes?.length && notesNeedCleaning(cand.notes, { tellerText, guideQuestions: msgs.filter((m) => m.role === 'assistant').map((m) => m.content), declined: declinedQuestions(msgs) })) codes.add('notes');
  return { codes, unprobed: new Set() };
}

/**
 * The letter driver: the product's own `draftCoreMessage` (src/lib/core-draft.ts)
 * with the model mocked to return the candidate. The verdict is what the
 * product SENDS: the spec checkers are run over the final letter it returns,
 * so a gate that repairs a fault (strips a sentence, adds the missing points)
 * counts as handled, and a refusal (non-200) counts as caught.
 */
export async function productLetterCodes(ctx: DraftContext, cand: Candidate): Promise<ProductVerdict & { refused: boolean }> {
  const { def, campaign } = ctx;
  const interview = (def.inputs?.interview ?? []).map(([r, t]) => ({ role: r === 't' ? ('user' as const) : ('assistant' as const), content: t }));
  const own = ownText(def);
  const template = def.inputs?.message_template ?? campaign?.message_template ?? null;
  const core: CoreCampaign | null = campaign
    ? {
        headline: campaign.headline,
        description: campaign.description,
        direction: campaign.direction ?? null,
        message_template: template,
        ask: null,
        is_official: campaign.is_official ?? false,
        bill_ref: campaign.bill_ref ?? null,
        bill_title: campaign.bill_title ?? null,
        stage_goal: null,
        bill_level: null,
        target_level: null,
        talking_points_coverage: campaign.talking_points_coverage ?? null,
      }
    : null;
  letterScript.candidate = { body: cand.body, opening: cand.opening, ask: cand.ask, side: cand.side };
  letterScript.calls = [];
  const stance = def.assert.side ? (def.assert.side.toUpperCase() === 'NO' ? 'oppose' : 'support') : undefined;
  const res = await draftCoreMessage(
    {
      ...(campaign ? { campaignSlug: 'case' } : { issue: def.inputs?.issue ?? 'the issue', ask: def.inputs?.ask }),
      personalWhy: def.inputs?.personalWhy ?? own,
      interview: interview.length ? interview : undefined,
      stance,
    } as never,
    core,
  );
  const status = res.status;
  const json = (await res.json().catch(() => ({}))) as { body?: string; opening?: string; ask?: string; side?: string };
  letterScript.candidate = null;
  if (status !== 200 || typeof json.body !== 'string') return { codes: new Set(), unprobed: new Set(), refused: true };
  const final: Candidate = { ...cand, body: json.body, opening: json.opening ?? cand.opening, ask: json.ask ?? cand.ask };
  const codes = specCodes(ctx, final);
  if (core?.message_template && sharesVerbatimRun(core.message_template, deDash(json.body))) codes.add('copied');
  else codes.delete('copied');
  return { codes, unprobed: new Set(), refused: false };
}

export const violation = (rule: string, code: string, detail: string): Violation => ({ rule, code, detail });
