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
 *   contact  MIRROR of src/app/api/chat/interview/route.ts lines 76-132, the
 *            attempt loop. Same status: every callee is product code, the loop
 *            itself is inline. Needs extraction (`contactGuideTurn`).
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
import { assessContactNeeds, questionAlreadyAnswered } from '@/lib/contact-guide-needs';
import { campaignGuideTurn } from '@/lib/campaign-guide-turn';
import { campaignGuideProgress } from '@/lib/campaign-interview-prompt';
import { canDraftFromGuide, isContraryToCampaign } from '@/lib/campaign-guide-state';
import { openingQuestion } from '@/lib/opening-question';
import { guardedContactQuestion, templatedQuestion } from '@/lib/contact-guide-reply';
import { SAY_LINES, questionIntent as productIntent, hasRequest, type QuestionIntent } from '@/lib/guide-questions';
import { looksSpanish } from '@/lib/interview-handoff';
import {
  INTERVIEW_GREETING,
  contactNeedsCanMatter,
  interviewPieces,
  planInterviewReply,
  type InterviewPieces,
} from '@/lib/interview-system-prompt';
import { capFollowUpQuestions } from '@/lib/follow-up-questions';
import { deDash, extractJSON } from '@/lib/claude';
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

export async function storyTurn(c: CampaignDef, messages: Msg[], script: string[], judge?: string): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.story);
  // The sufficiency judge, mocked per case (its raw text, so a failed call can be tested); by default it says "enough" once the teller has written 70 words.
  const judgeText = judge ?? JSON.stringify({ enough: tellerWordCount(messages) >= 70, next: null });
  const turn = await storyGuideTurn({
    campaign: { headline: c.headline, description: c.description, story_prompt: c.story_prompt ?? null, usage_statement: c.usage_statement ?? null, language: c.language },
    topic: c.topic ?? null,
    messages,
    complete: async (_blocks, _msgs, _max, feature) => model.wording(feature),
    judge: async () => model.check('story-guide-judge', judgeText),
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

export async function contactTurn(messages: Msg[], script: string[]): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.contact);
  const ownTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const progress = campaignGuideProgress(messages);
  const needs = progress.words > 0 && contactNeedsCanMatter(messages) ? await assessContactNeeds(ownTurns, standInContactNeeds(model)) : null;
  const earlier = messages.slice(1).filter((m) => m.role === 'assistant').map((m) => m.content);
  const language: 'en' | 'es' = looksSpanish(ownTurns.join(' ')) ? 'es' : 'en';
  const discarded: QuestionIntent[] = [];
  const done = (o: Omit<TurnOutput, 'calls' | 'contactPieces'>): TurnOutput => ({ ...o, calls: model.calls, contactPieces: interviewPieces(messages, needs, discarded) });

  for (let attempt = 0; attempt < 3; attempt++) {
    const { decision } = planInterviewReply(messages, needs, discarded);
    if (decision.mode === 'say') {
      if (!decision.say) return done({ reply: null, kind: 'none' });
      return done({ reply: SAY_LINES[language][decision.say], kind: 'say' });
    }
    if (decision.mode === 'handoff') {
      // The route streams the model's block, seeded with the prefill. The mock
      // supplies a neutral valid block (never the case's question script).
      return done({ reply: model.check('contact-interview-handoff', NEUTRAL.handoff), kind: 'handoff' });
    }
    const reply = await guardedContactQuestion({
      earlier,
      facts: decision.facts,
      expect: ({ issue: 'topic', ask: 'ask', personal: 'personal', detail: 'detail', unknown: null } as const)[decision.missing ?? 'unknown'],
      call: async () => model.wording('contact-interview'),
      isAnswered: async (q) => (productIntent(q) === 'ask' && !hasRequest(ownTurns.join(' ')) ? false : questionAlreadyAnswered(q, ownTurns, standInAlreadyAnswered(model))),
    });
    if (reply !== null && typeof reply === 'object') {
      const intent = productIntent(reply.answered);
      if (intent && !discarded.includes(intent)) {
        discarded.push(intent);
        continue;
      }
      break;
    }
    if (typeof reply === 'string') return done({ reply, kind: 'question' });
    break;
  }
  const last = planInterviewReply(messages, needs, discarded);
  if (last.decision.mode === 'ask') {
    return done({ reply: templatedQuestion(last.decision.missing ?? 'unknown', last.decision.topic ?? null, language), kind: 'question' });
  }
  return done({ reply: model.check('contact-interview-handoff', NEUTRAL.handoff), kind: 'handoff' });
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
