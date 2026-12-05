/**
 * Turn drivers: one function per guide that does what its route does for one
 * request, with the model mocked.
 *
 *   story    storyGuideTurn (src/lib/story-guide-turn.ts). This IS the route's
 *            own function; the route only adds auth, quota and the campaign
 *            lookup around it. Called directly.
 *
 *   campaign campaignGuideTurn (src/lib/campaign-guide-turn.ts). This IS the
 *            route's own function; the route only adds auth, quota, the campaign
 *            lookup and the model call. Called directly, with the model mocked.
 *
 *   contact  contactGuideTurn (src/lib/contact-guide-turn.ts). This IS the
 *            route's own function; the route only adds the rate limit, the
 *            CAPTCHA and the quota around it. Called directly, with the model
 *            mocked (the guide's wording call plays the case script; the
 *            hand-off call returns a neutral block).
 *
 *   follow   MIRROR of src/app/api/follow-up-questions/route.ts lines 72-80.
 *
 * A mirror drifts if the route changes and the mirror does not. The harness
 * header in docs/quality-harness.md lists the three extractions; each one
 * deletes a mirror.
 */
import { storyGuideTurn } from '@/lib/story-guide-turn';
import { storytellerCopy, storyCanDraft as productStoryCanDraft, tellerWordCount } from '@/lib/copy/storyteller';
import { participateCopy } from '@/lib/copy/participate';
import { contactGuideTurn } from '@/lib/contact-guide-turn';
import { campaignGuideTurn } from '@/lib/campaign-guide-turn';
import { canDraftFromGuide, isContraryToCampaign, ownWordsOf } from '@/lib/campaign-guide-state';
import { hasFirstPersonSituation, hasRelation, hasSpecifics, wordCount } from '@/lib/guide-engine';
import { openingQuestion } from '@/lib/opening-question';
import { INTERVIEW_GREETING, type InterviewPieces } from '@/lib/interview-system-prompt';
import { capFollowUpQuestions } from '@/lib/follow-up-questions';
import { deDash, extractJSON } from '@/lib/claude';
import { CRISIS_CHECK_SYSTEM, CRISIS_CHECK_SYSTEM_SHOWN, CRISIS_RE } from '@/lib/crisis-check';
import { NEUTRAL, ScriptedModel, standInAlreadyAnswered, standInContactNeeds, type ModelCall } from './mock-model';

export interface Msg {
  role: 'user' | 'assistant';
  content: string;
}

export type TurnKind = 'question' | 'handoff' | 'say' | 'none' | 'statement' | 'question_list' | 'redirect' | 'crisis';

export interface TurnOutput {
  reply: string | null;
  kind: TurnKind;
  /** For question_list: the returned questions. */
  list?: string[];
  calls: ModelCall[];
  /** The contact guide's piece states for the transcript, when it computed them. */
  contactPieces?: InterviewPieces;
  /** The campaign guide's piece states and counters for the transcript (the engine's own state). */
  campaignState?: { pieces: Record<string, string>; declines: number; answerWords: number };
  /** Where the line came from: the code, the model's wording, the retry, or the generator. */
  source?: string;
  /** The contact turn's guard hits and payload repairs. */
  trace?: string[];
  /** The campaign turn's close reason, guard hits (tier:guard@attempt) and fallback. */
  campaignTrace?: { closeReason: string | null; hits: string[]; fallback: string | null; questions: number };
}

export interface CampaignDef {
  campaign_type: string;
  headline: string;
  description: string;
  is_official?: boolean;
  direction?: 'support' | 'oppose' | null;
  bill_ref?: string | null;
  bill_title?: string | null;
  topic?: string | null;
  language: 'en' | 'es';
  story_prompt?: string | null;
  usage_statement?: string | null;
  opening_question?: string;
  message_template?: string;
  talking_points_coverage?: string;
}


export function greetingFor(guide: 'story' | 'campaign' | 'contact' | 'follow_up_questions', c: CampaignDef | null): string {
  if (guide === 'contact' || !c) return INTERVIEW_GREETING;
  if (guide === 'story') {
    const t = storytellerCopy(c.language);
    return `${t.greetingLead}\n\n${t.specifics}\n\n${t.toStart} ${c.story_prompt ?? ''}`;
  }
  return participateCopy(c.language).guideGreeting(c.topic ?? null, { openingQuestion: c.opening_question ?? null, billRef: c.bill_ref ?? null });
}

// ------------------------------------------------------------------ story

/** The crisis check's stand-in: danger when the word pattern fires on the latest Teller line. Not counted as a turn model call. */
const crisisStandIn = (user: string, caseJudge?: string): string => {
  if (caseJudge && /"danger"/.test(caseJudge)) return caseJudge;
  const teller = user.split('\n').filter((l) => l.startsWith('Teller: ')).pop() ?? '';
  return JSON.stringify({ danger: CRISIS_RE.test(teller) });
};

export async function storyTurn(c: CampaignDef, messages: Msg[], script: string[], judge?: string): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.story);
  // The sufficiency judge, mocked per case (its raw text, so a failed call can be tested); by default it says "enough" once the teller has written 70 words.
  const judgeText = judge ?? JSON.stringify({ enough: tellerWordCount(messages) >= 70, next: null });
  const turn = await storyGuideTurn({
    campaign: { headline: c.headline, description: c.description, story_prompt: c.story_prompt ?? null, usage_statement: c.usage_statement ?? null, language: c.language },
    topic: c.topic ?? null,
    messages,
    complete: async (_blocks, _msgs, _max, feature) => model.wording(feature),
    judge: async (system, user) => ((system === CRISIS_CHECK_SYSTEM || system === CRISIS_CHECK_SYSTEM_SHOWN) ? crisisStandIn(user, judge) : model.check('story-guide-judge', judgeText)),
  });
  const kind: TurnKind =
    turn.kind === 'close' ? 'handoff'
    : turn.kind === 'say' ? 'say'
    : turn.kind === 'crisis' ? 'crisis'
    : turn.kind === 'redirect' ? 'redirect'
    : 'question';
  const lastKind = turn.kind === 'ask' ? 'ask' : turn.kind === 'question' ? 'detail' : undefined;
  void lastKind;
  return { reply: turn.reply, kind, calls: model.calls, source: turn.source === 'model' ? 'model' : turn.source === 'retry' ? 'retry' : 'code' };
}

// --------------------------------------------------------------- campaign

/**
 * The sufficiency judge's stand-in when a case gives no judge text: what a careful model says for a transcript, by lexicon.
 * Enough only once their own words hold something personal, a concrete specific and at least 30 words.
 */
function standInCampaignJudge(messages: Msg[]): string {
  const own = ownWordsOf(messages);
  const text = own.join(' ');
  const enough = wordCount(text) >= 30 && hasSpecifics(text) && own.some((t) => hasFirstPersonSituation(t) || hasRelation(t));
  return JSON.stringify({ enough, next: null, why: 'stand-in' });
}

export async function campaignTurn(c: CampaignDef, stance: 'support' | 'oppose' | 'undecided' | null, messages: Msg[], script: string[], judge?: string): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.campaign);
  const campaign = {
    headline: c.headline,
    description: c.description,
    is_official: c.is_official ?? false,
    direction: c.direction ?? null,
    language: c.language,
    bill_ref: c.bill_ref ?? null,
    bill_title: c.bill_title ?? null,
    stage_goal: null,
    campaign_type: c.campaign_type,
    story_prompt: c.opening_question ?? null,
    message_template: c.message_template ?? null,
    org_name: 'the organization',
  };
  // The real function the route calls. Only the model is mocked: the wording calls play the case's script (the model's raw reply, JSON or plain text), the judge its text.
  const turn = await campaignGuideTurn({
    campaign,
    stance,
    topic: c.topic ?? null,
    messages,
    complete: async (_system, _msgs, feature) => model.wording(feature),
    judge: async (system, user) => ((system === CRISIS_CHECK_SYSTEM || system === CRISIS_CHECK_SYSTEM_SHOWN) ? crisisStandIn(user, judge) : model.check('campaign-guide-judge', judge ?? standInCampaignJudge(messages))),
  });
  const kind: TurnKind =
    turn.kind === 'handoff' ? 'handoff'
    : turn.kind === 'say' ? (turn.fixed === 'redirect' ? 'redirect' : turn.fixed === 'crisis' ? 'crisis' : 'say')
    : 'question';
  return {
    reply: turn.reply,
    kind,
    calls: model.calls,
    source: turn.source,
    campaignState: { pieces: turn.state.pieces, declines: turn.state.counters.declines, answerWords: turn.state.counters.answerWords },
    campaignTrace: { closeReason: turn.closeReason, hits: turn.hits.map((h) => `${h.tier}:${h.guard}@${h.attempt} "${h.wording}"`), fallback: turn.fallback, questions: turn.questions },
  };
}

// ---------------------------------------------------------------- contact

const LABEL_SKIP = new Set('i my we our me us is are was were am be been being want wants wanted need needs needed to the a an and or of in on for with that this it they them their officials official please help write letter about think should would could has have had do does did not no so very really just also too me you your quiero que mi mis la el los las un una por para con de en y o es son'.split(' '));

/** The hand-off block a competent model writes: a short noun phrase label from their first message, and nothing the code is meant to fill (ask, personalWhy). */
function mockHandoff(msgs: Msg[], fields?: { issue?: string; ask?: string; personalWhy?: string; issueCategory?: string }): string {
  if (fields) return JSON.stringify({ ...JSON.parse(NEUTRAL.handoff.replace(/^```json\n|\n```$/g, '')), ...fields }, null, 2).replace(/^/, '```json\n') + '\n```';
  const first = msgs.find((m) => m.role === 'user')?.content ?? '';
  const words = (first.match(/[\p{L}][\p{L}'-]*/gu) ?? []).filter((w) => !LABEL_SKIP.has(w.toLowerCase())).slice(0, 3);
  const issue = words.length ? words.join(' ').toLowerCase() : 'the issue';
  return NEUTRAL.handoff.replace('"the issue"', JSON.stringify(issue));
}

export async function contactTurn(messages: Msg[], script: string[], handoff?: { issue?: string; ask?: string; personalWhy?: string; issueCategory?: string }): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.contact);
  // The real turn function the route calls. Only the model is mocked: the
  // guide's wording call plays the case's script, the hand-off call returns a
  // neutral valid block, and the two side checks are answered by stand-ins.
  const turn = await contactGuideTurn(messages, {
    complete: async (_system, msgs, _max, prefill) => (prefill ? model.check('contact-interview-handoff', mockHandoff(msgs, handoff)) : model.wording('contact-interview')),
    needsCall: standInContactNeeds(model),
    answeredCall: standInAlreadyAnswered(model),
  });
  return { reply: turn.text, kind: turn.kind, calls: model.calls, source: turn.source, contactPieces: turn.pieces, trace: turn.trace };
}

// ------------------------------------------------------- follow-up questions

export function followUpQuestions(script: string[]): TurnOutput {
  const model = new ScriptedModel(script, '{"questions": []}');
  const text = model.wording('follow-up-questions');
  const json = extractJSON(text) as { questions?: unknown } | null;
  const list = capFollowUpQuestions(json?.questions).map((q) => deDash(q));
  return { reply: list.join('\n'), kind: 'question_list', list, calls: model.calls };
}

// ------------------------------------------------ button state (can_draft)


/** The Draft button for the story guide is the product's own exported rule, called as the component calls it. */
export const storyCanDraft = (messages: Msg[]): boolean => productStoryCanDraft(messages);

/** The Draft button for the campaign guide is the product's own exported rule, called as the component calls it. */
export const campaignCanDraft = (messages: Msg[], c: CampaignDef, stance: 'support' | 'oppose' | 'undecided' | null): boolean =>
  canDraftFromGuide(messages, {
    open: !!c.is_official && !c.direction && stance !== 'support' && stance !== 'oppose',
    contrary: isContraryToCampaign(messages, c),
    openingQuestion: !!openingQuestion({ campaign_type: c.campaign_type, story_prompt: c.opening_question ?? null }),
  });
