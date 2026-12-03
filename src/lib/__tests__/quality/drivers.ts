/**
 * Turn drivers: one function per guide that does what its route does for one
 * request, with the model mocked.
 *
 *   story    storyGuideReply (src/lib/story-guide-turn.ts). This IS the route's
 *            own function; the route only adds auth, quota and the campaign
 *            lookup around it. Called directly.
 *
 *   campaign MIRROR of src/app/api/chat/campaign-interview/route.ts lines
 *            97-150. The route's decision glue is inline; every piece it calls
 *            is imported from product code. Needs extraction into one exported
 *            function (suggested: `campaignGuideTurn(campaign, stance, messages, deps)`).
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
import { storyGuideReply } from '@/lib/story-guide-turn';
import { storytellerCopy } from '@/lib/copy/storyteller';
import { participateCopy } from '@/lib/copy/participate';
import { assessGuideNeeds, assessContactNeeds, questionAlreadyAnswered } from '@/lib/campaign-guide-needs';
import {
  buildCampaignInterviewBlocks,
  campaignGuideFixedHandoff,
  campaignGuideMayHandOff,
  campaignGuideDecision,
  campaignGuideProgress,
  campaignGuideServerReply,
} from '@/lib/campaign-interview-prompt';
import { guardedGuideReply } from '@/lib/campaign-guide-reply';
import { campaignPieces, canDraftFromGuide, type CampaignPieces } from '@/lib/campaign-guide-state';
import { guideSubject, openingQuestion, titleGuards } from '@/lib/opening-question';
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
import { systemText } from '@/lib/system-blocks';
import { NEUTRAL, ScriptedModel, standInAlreadyAnswered, standInContactNeeds, standInGuideNeeds, type ModelCall } from './mock-model';

export interface Msg {
  role: 'user' | 'assistant';
  content: string;
}

export type TurnKind = 'question' | 'handoff' | 'say' | 'none' | 'statement' | 'question_list';

export interface TurnOutput {
  reply: string | null;
  kind: TurnKind;
  /** For question_list: the returned questions. */
  list?: string[];
  calls: ModelCall[];
  /** The contact guide's piece states for the transcript, when it computed them. */
  contactPieces?: InterviewPieces;
  /** The campaign guide's piece states for the transcript. */
  campaignPieces?: CampaignPieces;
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
const HANDOFF_RE = /Draft my letter|Redactar mi carta/i;

export function greetingFor(guide: 'story' | 'campaign' | 'contact' | 'follow_up_questions', c: CampaignDef | null): string {
  if (guide === 'contact' || !c) return INTERVIEW_GREETING;
  if (guide === 'story') {
    const t = storytellerCopy(c.language);
    return `${t.greetingLead}\n\n${t.toStart} ${c.story_prompt ?? ''}`;
  }
  return participateCopy(c.language).guideGreeting(c.topic ?? null, { openingQuestion: c.opening_question ?? null, billRef: c.bill_ref ?? null });
}

// ------------------------------------------------------------------ story

export async function storyTurn(c: CampaignDef, messages: Msg[], script: string[]): Promise<TurnOutput> {
  const model = new ScriptedModel(script, NEUTRAL.story);
  const turn = await storyGuideReply(
    { headline: c.headline, description: c.description, story_prompt: c.story_prompt ?? null, usage_statement: c.usage_statement ?? null, language: c.language },
    messages,
    async (_system, _msgs, _max, feature) => (feature === 'story-ask-check' ? model.check(feature, 'NO') : model.wording(feature ?? 'story-interview')),
  );
  const kind: TurnKind = CLOSING_RE.test(turn.reply) ? 'handoff' : NEED_MORE_RE.test(turn.reply) ? 'say' : /[?？]/.test(turn.reply) ? 'question' : 'statement';
  return { reply: turn.reply, kind, calls: model.calls };
}

// --------------------------------------------------------------- campaign

export async function campaignTurn(c: CampaignDef, stance: 'support' | 'oppose' | 'undecided' | null, messages: Msg[], script: string[]): Promise<TurnOutput> {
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
  const out = (reply: string, kind: TurnKind, needs: Parameters<typeof campaignPieces>[1] = null): TurnOutput => ({ reply, kind, calls: model.calls, campaignPieces: campaignPieces(messages, needs) });
  const fixed = campaignGuideServerReply(campaign, stance, messages);
  if (fixed) return out(fixed, HANDOFF_RE.test(fixed) ? 'handoff' : 'statement');

  // route.ts: `topic` is the cached topic phrase (null when that call failed);
  // the subject is the topic, else the short bill reference, else "this".
  const topic = c.topic ?? null;
  const subject = guideSubject({ topic, billRef: campaign.bill_ref }) || 'this';
  const progress = campaignGuideProgress(messages);
  const ownTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const ownWords = ownTurns.join(' ');
  const language: 'en' | 'es' = looksSpanish(ownWords) || (c.language === 'es' && !/\b(the|and|is|my|it|this|that)\b/i.test(ownWords)) ? 'es' : 'en';
  const needs = !progress.declined && progress.words >= 12 ? await assessGuideNeeds(subject, ownTurns, standInGuideNeeds(model)) : null;
  const decision = campaignGuideDecision(campaign, stance, messages, needs);
  if (decision.handoff) return out(campaignGuideFixedHandoff(language), 'handoff', needs);
  const system = buildCampaignInterviewBlocks({ ...campaign, topic, opening_question: openingQuestion(campaign) }, stance, messages, needs);
  void systemText(system);
  const earlier = messages.filter((m) => m.role === 'assistant').map((m) => m.content);
  const reply = await guardedGuideReply({
    handoffAllowed: campaignGuideMayHandOff(progress),
    earlier,
    subject,
    language,
    next: decision.next,
    ownTurns,
    forbidden: titleGuards(campaign.bill_title),
    call: async () => model.wording('campaign-interview'),
  });
  return out(reply, HANDOFF_RE.test(reply) ? 'handoff' : 'question', needs);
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

import { tellerWordCount, storyMinWords } from '@/lib/copy/storyteller';

/** MIRROR of src/components/campaign/StorytellerFlow.tsx:554-557. Needs extraction. */
export function storyCanDraft(messages: Msg[]): boolean {
  return tellerWordCount(messages) >= storyMinWords(messages);
}

/** The Draft button for the campaign guide is the product's own exported rule. */
export const campaignCanDraft = (messages: Msg[]): boolean => canDraftFromGuide(messages);
