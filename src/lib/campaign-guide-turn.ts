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
import { campaignGuideCtx, campaignGuideDef } from './campaign-guide-state';
import {
  buildCampaignInterviewBlocks,
  campaignLeavesPositionOpen,
  type CampaignInterviewContext,
} from './campaign-interview-prompt';
import { guideLanguage, runTurn, type TurnResult } from './guide-engine';
import { guideSubject, openingQuestion, titleGuards } from './opening-question';
import type { SystemBlock } from './system-blocks';

export type Stance = 'support' | 'oppose' | 'undecided' | null | undefined;

export interface CampaignGuideCampaign extends CampaignInterviewContext {
  campaign_type?: string | null;
  story_prompt?: string | null;
}

export interface Transcript {
  role: 'user' | 'assistant';
  content: string;
}

/** What the caller supplies: put these blocks and messages to the model, return its text. */
export type CampaignComplete = (system: SystemBlock[], messages: Transcript[]) => Promise<string>;

/** The engine context for a campaign and a transcript: language, subject, and the two facts the plan depends on. */
export function campaignGuideContext(campaign: CampaignGuideCampaign, stance: Stance, topic: string | null | undefined, messages: ReadonlyArray<Transcript>) {
  const own = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  return campaignGuideCtx({
    lang: guideLanguage(own, campaign.language === 'es' ? 'es' : 'en'),
    // The topic phrase, else the short bill reference, else "this". Never the long bill title.
    subject: guideSubject({ topic, billRef: campaign.bill_ref }),
    flags: { positionOpen: campaignLeavesPositionOpen(campaign, stance), openingQuestion: !!openingQuestion(campaign) },
    forbidden: titleGuards(campaign.bill_title),
  });
}

export async function campaignGuideTurn(opts: {
  campaign: CampaignGuideCampaign;
  stance: Stance;
  topic: string | null | undefined;
  messages: ReadonlyArray<Transcript>;
  complete: CampaignComplete;
}): Promise<TurnResult> {
  const { campaign, stance, topic, messages, complete } = opts;
  const ctx = campaignGuideContext(campaign, stance, topic, messages);
  const withOpening = { ...campaign, topic, opening_question: openingQuestion(campaign) };
  return runTurn({
    def: campaignGuideDef,
    ctx,
    messages,
    complete: (req) =>
      complete(
        buildCampaignInterviewBlocks(withOpening, stance, { plan: req.plan, state: req.state, correction: req.correction }),
        [...messages],
      ),
  });
}
