import { createAdminClient } from '@/lib/supabase';
import Link from 'next/link';
import { stageOrder, type StageGoal } from '@/lib/stages';
import { campaignPageCopy, type CampaignPageCopy } from '@/lib/copy/campaign-page';
import { actionBill, sameBill, type BillFields } from '@/lib/action-bill';

/**
 * "Where the bill stands" — the parent campaign's public journey tracker.
 * The campaign's stages ARE the tracking: each stage marks a step of the
 * bill's path, the newest stage is where the fight is now, and a thank-you
 * stage means it passed.
 *
 * This is the NOVICE-facing view: plain-language step names and a one-line
 * "right now" explainer, no legislative jargon. The raw official record
 * (actions, dates, whip detail) lives on the org-side BillStatusPanel.
 */

interface JourneyProps {
  campaign: {
    id: string;
    bill_ref: string | null;
    bill_level: string | null;
    bill_state: string | null;
    bill_title: string | null;
  };
  /** The campaign's language; Spanish campaigns get the tracker in Spanish. */
  language?: string | null;
  /**
   * An action about a bill of its own shows that bill's journey: the id of the
   * campaign that holds it, whose actions on the same bill are its steps.
   * Without it, `campaign` is the campaign and its steps are the actions that
   * take the campaign's own bill.
   */
  holderId?: string;
}

type StageRow = {
  id: string;
  slug: string;
  headline: string;
  stage_goal: string | null;
  status: string | null;
  created_at: string;
} & BillFields;

// Plain-language step names + a "right now" sentence per stage, written for
// someone who has never followed a bill before.
function publicLabel(goal: StageGoal, isState: boolean, c: CampaignPageCopy): string {
  switch (goal) {
    case 'cosponsor': return c.stepCosponsor;
    case 'committee': return c.stepCommittee;
    case 'floor_house': return isState ? c.stepHouseState : c.stepHouse;
    case 'floor_senate': return c.stepSenate;
    case 'thank_you': return c.stepPassed;
    default: return c.stepDefault;
  }
}

function happeningNow(goal: StageGoal, c: CampaignPageCopy): string {
  switch (goal) {
    case 'cosponsor': return c.nowCosponsor;
    case 'committee': return c.nowCommittee;
    case 'floor_house': return c.nowHouse;
    case 'floor_senate': return c.nowSenate;
    case 'thank_you': return c.nowPassed;
    default: return c.nowDefault;
  }
}

export async function BillJourney({ campaign, language, holderId }: JourneyProps) {
  const c = campaignPageCopy(language);
  const admin = createAdminClient();
  const { data } = await admin
    .from('campaigns')
    .select('id, slug, headline, stage_goal, status, created_at, bill_level, bill_state, bill_ref')
    .eq('parent_campaign_id', holderId ?? campaign.id)
    // Letter steps only: a story collection is not a step on the bill.
    .eq('campaign_type', 'advocacy')
    .eq('approval_status', 'approved')
    .order('created_at', { ascending: true });
  // The steps of THIS bill. A campaign's journey leaves out the actions about
  // other bills; an action's own journey is the actions about its bill.
  const stages = ((data ?? []) as StageRow[])
    .filter((row) => (holderId ? !!row.bill_ref && sameBill(row, campaign) : !actionBill(row, campaign).own))
    .sort(
    (a, b) => stageOrder(a.stage_goal) - stageOrder(b.stage_goal) || a.created_at.localeCompare(b.created_at)
  );
  if (stages.length === 0) return null;

  const passed = stages.some((s) => s.stage_goal === 'thank_you');
  const currentIdx = passed ? -1 : stages.length - 1;
  const isState = campaign.bill_level === 'state';
  const currentGoal = ((passed ? 'thank_you' : stages[stages.length - 1]?.stage_goal) || 'custom') as StageGoal;

  return (
    <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8 mb-6">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
          {c.journeyTitle(campaign.bill_ref)}
        </h2>
        {passed && (
          <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
            {c.journeyPassed}
          </span>
        )}
      </div>
      {campaign.bill_title && <p className="text-sm text-gray-500 dark:text-gray-400 mb-3">{campaign.bill_title}</p>}

      <p className="text-sm text-gray-700 dark:text-gray-300 mb-5 p-3 rounded-lg bg-purple-50 dark:bg-purple-900/20 border border-purple-100 dark:border-purple-800">
        {happeningNow(currentGoal, c)}
      </p>

      <ol className="space-y-0">
        {stages.map((s, i) => {
          const done = passed || i < currentIdx;
          const current = i === currentIdx;
          return (
            <li key={s.id} className="relative flex gap-3 pb-4 last:pb-0">
              {i < stages.length - 1 && (
                <span className={`absolute left-[11px] top-6 bottom-0 w-0.5 ${done ? 'bg-emerald-400' : 'bg-gray-200 dark:bg-gray-700'}`} />
              )}
              <span
                className={`relative shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold ${
                  done
                    ? 'bg-emerald-500 text-white'
                    : current
                      ? 'bg-purple-600 text-white ring-4 ring-purple-100 dark:ring-purple-900/40'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                }`}
              >
                {done ? '✓' : i + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className={`text-sm font-medium ${current ? 'text-purple-700 dark:text-purple-300' : 'text-gray-900 dark:text-white'}`}>
                  {publicLabel(((s.stage_goal as string) || 'custom') as StageGoal, isState, c)}
                  {current && <span className="ml-2 text-xs font-semibold uppercase tracking-wide">{c.journeyHere}</span>}
                </p>
                {current && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    <Link href={`/campaign/${s.slug}`} className="text-purple-600 dark:text-purple-400 hover:underline">
                      {c.journeyTakeAction(s.headline)}
                    </Link>
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

    </div>
  );
}
