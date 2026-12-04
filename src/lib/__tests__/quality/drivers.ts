/**
 * Turn drivers: one function per guide that does what its route does for one
 * request, with the model mocked.
 *
 *   story    storyGuideTurn (src/lib/story-guide-turn.ts). This IS the route's
 *            own function; the route only adds auth, quota, the campaign
 *            lookup and the model call around it. Called directly, with the
 *            model mocked.
 *
 *   campaign campaignGuideTurn (src/lib/campaign-guide-turn.ts). This IS the
 *            route's own function; the route only adds auth, quota, the campaign
 *            lookup and the model call. Called directly, with the model mocked.
 *
 *   contact  contactGuideTurn (src/lib/contact-guide-turn.ts). This IS the
 *            route's own function; the route only adds auth and quota around
 *            it. Called directly, with only the model mocked.
 *
 *   follow   MIRROR of src/app/api/follow-up-questions/route.ts lines 72-80.
 *
 * A mirror drifts if the route changes and the mirror does not. The harness
 * header in docs/quality-harness.md lists the extractions still to do.
 */
import { storyGuideTurn } from '@/lib/story-guide-turn';
import { storyCanDraft as engineStoryCanDraft } from '@/lib/story-guide-state';
import { storytellerCopy } from '@/lib/copy/storyteller';
import { participateCopy } from '@/lib/copy/participate';
import { campaignGuideTurn } from '@/lib/campaign-guide-turn';
import { canDraftFromGuide, isContraryToCampaign } from '@/lib/campaign-guide-state';
import { openingQuestion } from '@/lib/opening-question';
import { INTERVIEW_GREETING } from '@/lib/interview-system-prompt';
import { contactGuideTurn } from '@/lib/contact-guide-turn';
import { capFollowUpQuestions } from '@/lib/follow-up-questions';
import { deDash, extractJSON } from '@/lib/claude';
import { NEUTRAL, ScriptedModel, type ModelCall } from './mock-model';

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
  /** The contact guide's piece states for the transcript (the engine's own state). */
  contactPieces?: Record<string, string>;
  /** The campaign guide's piece states and counters for the transcript (the engine's own state). */
  campaignState?: { pieces: Record<string, string>; declines: number; answerWords: number };
  /** Where the line came from: the code, the model's wording, the retry, or the generator. */
  source?: string;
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

const CLOSING_RE = /Turn this into my story|Convertir esto en mi historia/i;
const NEED_MORE_RE = /not enough here yet|Todavía no hay suficiente/i;

export function greetingFor(guide: 'story' | 'campaign' | 'contact' | 'follow_up_questions', c: CampaignDef | null): string {
  if (guide === 'contact' || !c) return INTERVIEW_GREETING;
  if (guide === 'story') {
    const t = storytellerCopy(c.language);
    return `${t.greetingLead}\n\n${t.specifics}\n\n${t.toStart} ${c.story_prompt ?? ''}`;
  }
  return participateCopy(c.language).guideGreeting(c.topic ?? null, { openingQuestion: c.opening_question ?? null, billRef: c.bill_ref ?? null });
}

// ------------------------------------------------------------------ story

export async function storyTurn(c: CampaignDef, messages: Msg[], script: string[], judge?: string): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.story);
  // The real function the route calls. Only the model is mocked: the wording call is scripted, and the sufficiency judge answers the case's raw text (absent: no judge, the code rule decides).
  const turn = await storyGuideTurn({
    campaign: { headline: c.headline, description: c.description, story_prompt: c.story_prompt ?? null, usage_statement: c.usage_statement ?? null, language: c.language },
    topic: c.topic ?? null,
    messages,
    complete: async () => model.wording('story-interview'),
    judge: judge === undefined ? undefined : async () => model.check('story-guide-judge', judge),
  });
  const kind: TurnKind =
    turn.kind === 'handoff' ? 'handoff'
    : turn.kind === 'say' ? (turn.plan.kind === 'say' && turn.plan.line === 'redirect' ? 'redirect' : turn.plan.kind === 'say' && turn.plan.line === 'crisis' ? 'crisis' : 'say')
    : 'question';
  return { reply: turn.reply, kind, calls: model.calls, source: turn.source, contactPieces: turn.state.pieces, campaignState: { pieces: turn.state.pieces, declines: turn.state.counters.declines, answerWords: turn.state.counters.answerWords } };
}

// --------------------------------------------------------------- campaign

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
  };
  // The real function the route calls. Only the model is mocked.
  const turn = await campaignGuideTurn({
    campaign,
    stance,
    topic: c.topic ?? null,
    messages,
    complete: async () => model.wording('campaign-interview'),
    // The sufficiency judge, mocked per case: the case's raw response text (a truncated one proves the fallback).
    judge: judge === undefined ? undefined : async () => model.check('campaign-guide-judge', judge),
  });
  const kind: TurnKind =
    turn.kind === 'handoff' ? 'handoff'
    : turn.kind === 'say' ? (turn.plan.kind === 'say' && turn.plan.line === 'redirect' ? 'redirect' : turn.plan.kind === 'say' && turn.plan.line === 'crisis' ? 'crisis' : 'say')
    : 'question';
  return {
    reply: turn.reply,
    kind,
    calls: model.calls,
    source: turn.source,
    campaignState: { pieces: turn.state.pieces, declines: turn.state.counters.declines, answerWords: turn.state.counters.answerWords },
  };
}

// ---------------------------------------------------------------- contact

export async function contactTurn(messages: Msg[], script: string[], judge?: string): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.contact);
  // The real function the route calls. Only the model is mocked: the wording call is scripted, and the sufficiency judge answers the case's raw text (absent: no judge, the code rule decides).
  const turn = await contactGuideTurn({
    messages,
    complete: async () => model.wording('contact-interview'),
    judge: judge === undefined ? undefined : async () => model.check('contact-guide-judge', judge),
  });
  const kind: TurnKind =
    turn.kind === 'handoff' ? 'handoff'
    : turn.kind === 'none' ? 'none'
    : turn.kind === 'say' ? (turn.plan?.kind === 'say' && turn.plan.line === 'redirect' ? 'redirect' : turn.plan?.kind === 'say' && turn.plan.line === 'crisis' ? 'crisis' : 'say')
    : 'question';
  return { reply: turn.reply, kind, calls: model.calls, source: turn.source, contactPieces: turn.state?.pieces };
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
export const storyCanDraft = (messages: Msg[], lang: 'en' | 'es' = 'en'): boolean => engineStoryCanDraft(messages, { lang });

/** The Draft button for the campaign guide is the product's own exported rule, called as the component calls it. */
export const campaignCanDraft = (messages: Msg[], c: CampaignDef, stance: 'support' | 'oppose' | 'undecided' | null): boolean =>
  canDraftFromGuide(messages, {
    open: !!c.is_official && !c.direction && stance !== 'support' && stance !== 'oppose',
    contrary: isContraryToCampaign(messages, c),
    openingQuestion: !!openingQuestion({ campaign_type: c.campaign_type, story_prompt: c.opening_question ?? null }),
  });
