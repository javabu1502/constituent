/**
 * One campaign-guide turn, as one exported function. The route calls it; the
 * quality harness calls it directly. It builds the guide's context from the
 * campaign, lets the engine plan and validate the turn, and supplies the one
 * thing the engine cannot: the model call that words a planned question.
 *
 * Model calls per turn: 0 when code sends a fixed line or the hand-off, 1 for
 * a normal question, 2 when the first wording fails a validator, and never
 * more (a second failure falls to the code-built generator).
 */
import { isNeutralAction } from '@/lib/action-bill';
import { campaignGuideCtx, campaignGuideDef, isContraryToCampaign, type GuideSurface } from './campaign-guide-state';
import {
  buildCampaignInterviewBlocks,
  campaignLeavesPositionOpen,
  type CampaignInterviewContext,
} from './campaign-interview-prompt';
import { ackAllowed, guideLanguage, runTurn, type TurnResult } from './guide-engine';
import { guideSubject, openingQuestion, titleGuards } from './opening-question';
import type { SystemBlock } from './system-blocks';

/** The sufficiency judge's call: the default generation model, JSON back as text. */
export type CampaignJudge = (system: string, user: string) => Promise<string>;

export type Stance = 'support' | 'oppose' | 'undecided' | null | undefined;

export interface CampaignGuideCampaign extends CampaignInterviewContext {
  campaign_type?: string | null;
  story_prompt?: string | null;
  /** The organization's talking points, when it wrote any. */
  message_template?: string | null;
  /** The organization's name, as the campaign stores it. */
  org_name?: string | null;
}

export interface Transcript {
  role: 'user' | 'assistant';
  content: string;
}

/** What the caller supplies: put these blocks and messages to the model, return its text. */
export type CampaignComplete = (system: SystemBlock[], messages: Transcript[]) => Promise<string>;

/** The engine context for a campaign and a transcript: language, subject, and the two facts the plan depends on. */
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

export async function campaignGuideTurn(opts: {
  campaign: CampaignGuideCampaign;
  stance: Stance;
  topic: string | null | undefined;
  messages: ReadonlyArray<Transcript>;
  complete: CampaignComplete;
  /** Omit to decide by the code rule alone. */
  judge?: CampaignJudge;
  /** Where the guide runs; decided by the server component, passed through the client. */
  surface?: GuideSurface;
}): Promise<TurnResult> {
  const { campaign, stance, topic, messages, complete, judge } = opts;
  const ctx = campaignGuideContext(campaign, stance, topic, messages, opts.surface ?? 'page');
  const withOpening = { ...campaign, topic, opening_question: openingQuestion(campaign) };
  const ask = campaign.is_official
    ? 'An official weigh-in: the organization asks a yes or no question and takes no side.'
    : isNeutralAction(campaign)
    ? 'This action takes no position on the bill. The constituent says where they stand.'
    : `The organization asks officials to ${campaign.direction === 'oppose' ? 'OPPOSE' : 'SUPPORT'} it${campaign.bill_ref ? ` (${campaign.bill_ref})` : ''}.`;
  const judgeContext = `## CAMPAIGN
Policy: ${ctx.subject ?? 'unnamed'}. Headline: ${campaign.headline}. ${campaign.description}
${ask}
Position: ${campaign.is_official || isNeutralAction(campaign) ? `the constituent's stance is ${stance ?? 'not given'}` : 'the constituent chose to take part'}.
The organization's own talking points: ${campaign.message_template?.trim() ? 'yes, they will be added to the letter' : 'none'}.`;
  return runTurn({
    def: campaignGuideDef,
    ctx,
    messages,
    judgeContext,
    judge: judge ? (req) => judge(req.system, req.user) : undefined,
    complete: (req) =>
      complete(
        buildCampaignInterviewBlocks(withOpening, stance, { plan: req.plan, state: req.state, correction: req.correction, ack: ackAllowed(campaignGuideDef, req.state, messages) }),
        [...messages],
      ),
  });
}
