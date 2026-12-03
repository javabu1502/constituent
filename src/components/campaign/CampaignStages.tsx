import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { STAGE_GOAL_LABELS, stageOrder, type StageGoal } from '@/lib/stages';
import { getCommittee } from '@/lib/committees';
import { getStateCommittee } from '@/lib/state-committees';
import { getCountsIndex } from '@/lib/campaign-counts';
import { fetchAllRowsIn } from '@/lib/paged';

interface StageCampaign {
  id: string;
  slug: string;
  headline: string;
  stage_goal: string | null;
  target_filter: { type?: string; committee_id?: string; state?: string } | null;
  status: string | null;
  created_at: string;
  parent_campaign_id?: string | null;
}

/**
 * Owner-facing steps panel on the campaign hub. For a parent campaign:
 * lists its stages with per-stage reach and an "Add a step" entry point.
 * For a stage: links back to the parent. Server component — owner gating is
 * the page's job.
 */
export async function CampaignStages({
  campaign,
  isDemo = false,
}: {
  isDemo?: boolean;
  campaign: {
    id: string;
    slug: string;
    headline: string;
    parent_campaign_id: string | null;
    /** Carried into an added step, which writes to the same officials. */
    target_level?: string | null;
    bill_level?: string | null;
    bill_state?: string | null;
  };
}) {
  const admin = createAdminClient();

  // A stage links back to its parent instead of listing children.
  if (campaign.parent_campaign_id) {
    const { data: parent } = await admin
      .from('campaigns')
      .select('slug, headline')
      .eq('id', campaign.parent_campaign_id)
      .single();
    if (!parent) return null;
    return (
      <div className="mb-6 p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-800 dark:text-blue-300">
        This is a step in{' '}
        <Link href={`/campaign/${parent.slug}/analytics`} className="font-semibold underline hover:no-underline">
          {parent.headline}
        </Link>
        . Its results count toward that campaign.
      </div>
    );
  }

  const { data } = await admin
    .from('campaigns')
    .select('id, slug, headline, stage_goal, target_filter, status, created_at, parent_campaign_id')
    .eq('parent_campaign_id', campaign.id)
    .order('created_at', { ascending: true });
  const stages = (data ?? []) as StageCampaign[];

  // How many past participants the advance-the-campaign email can reach.
  const initiativeIds = [campaign.id, ...stages.map((s) => s.id)];
  const emailRows = await fetchAllRowsIn<{ participant_email: string | null }>(initiativeIds, (slice, from, to) =>
    admin
      .from('campaign_actions')
      .select('id, participant_email')
      .in('campaign_id', slice)
      .not('participant_email', 'is', null)
      .order('id')
      .range(from, to),
  );
  const reachable = new Set((emailRows ?? []).map((r) => String(r.participant_email).toLowerCase())).size;

  // Each step's people and letters, from the same source and the same
  // definitions as the campaign page and both reports.
  const index = await getCountsIndex(admin, [
    { id: campaign.id, slug: campaign.slug },
    ...stages.map((s) => ({ id: s.id, slug: s.slug, parent_campaign_id: campaign.id })),
  ]);
  const counts = stages.map((s) => {
    const own = index?.own(s.id);
    return { people: own?.participants ?? null, messages: own?.messages ?? null };
  });

  const ordered = stages
    .map((s, i) => ({ ...s, ...counts[i] }))
    .sort((a, b) => stageOrder(a.stage_goal) - stageOrder(b.stage_goal) || a.created_at.localeCompare(b.created_at));

  return (
    <div className="mb-8 rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-5">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">Steps</h2>
        {!isDemo && (
          <Link
            href={`/campaign/create?type=advocacy&parent=${campaign.id}&parent_slug=${campaign.slug}&parent_name=${encodeURIComponent(campaign.headline)}&target=${campaign.target_level ?? 'federal'}${
              campaign.bill_level === 'state' && campaign.bill_state ? `&state=${campaign.bill_state}` : ''
            }${reachable > 0 ? `&supporters=${reachable}` : ''}`}
            className="text-sm font-medium px-3 py-1.5 rounded-lg border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
          >
            + Add a step
          </Link>
        )}
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
        Add a step each time the bill moves. Each step has its own link, and its letters go only to the officials you choose for that step.
      </p>
      {ordered.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">No steps yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {ordered.map((s) => {
            const committee =
              s.target_filter?.type === 'committee' && s.target_filter.committee_id
                ? s.target_filter.state
                  ? getStateCommittee(s.target_filter.state, s.target_filter.committee_id)
                  : getCommittee(s.target_filter.committee_id)
                : null;
            return (
              <li key={s.id} className="py-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <div className="min-w-0">
                  <Link href={`/campaign/${s.slug}/analytics`} className="text-sm font-medium text-gray-900 dark:text-white hover:underline">
                    {s.headline}
                  </Link>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {STAGE_GOAL_LABELS[(s.stage_goal ?? 'custom') as StageGoal] ?? 'Other step'}
                    {committee ? ` · ${committee.name}` : ''}
                    {s.status === 'pending' ? ' · being reviewed by My Democracy' : ''}
                  </p>
                </div>
                <div className="sm:shrink-0 sm:text-right text-xs text-gray-500 dark:text-gray-400">
                  {s.people === null || s.messages === null ? (
                    <span>Counts unavailable</span>
                  ) : (
                    <>
                      <span className="font-semibold text-gray-900 dark:text-white">{s.people.toLocaleString()}</span> {s.people === 1 ? 'person' : 'people'} took part
                      <span className="mx-1">·</span>
                      <span className="font-semibold text-gray-900 dark:text-white">{s.messages.toLocaleString()}</span> {s.messages === 1 ? 'letter' : 'letters'} sent
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
