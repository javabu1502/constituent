import { fetchGeneralAction } from '@/lib/general-action-server';
import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { STAGE_GOAL_LABELS, stageOrder, type StageGoal } from '@/lib/stages';
import { getCommittee } from '@/lib/committees';
import { getStateCommittee } from '@/lib/state-committees';
import { getCountsIndex } from '@/lib/campaign-counts';
import { fetchAllRowsIn } from '@/lib/paged';
import { actionKind, actionCountLine, ownAction, campaignLegislatureState, ACTION_KIND_LABELS } from '@/lib/campaign-actions';
import { actionBill } from '@/lib/action-bill';
import { BillOutcomeControl } from '@/components/campaign/BillOutcomeControl';

interface StageCampaign {
  id: string;
  slug: string;
  headline: string;
  stage_goal: string | null;
  campaign_type: string | null;
  target_filter: { type?: string; committee_id?: string; state?: string } | null;
  status: string | null;
  created_at: string;
  parent_campaign_id?: string | null;
  bill_level: string | null;
  bill_state: string | null;
  bill_ref: string | null;
  outcome: string | null;
}

/**
 * Owner-facing actions panel on the campaign hub. For a parent campaign:
 * lists its actions (letter steps and story collections) with each one's own
 * count and an "Add an action" entry point. For an action: links back to the
 * parent. Server component. Owner gating is the page's job.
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
    campaign_type?: string | null;
    /** An official weigh-in never takes actions. */
    is_official?: boolean | null;
    /** Carried into an added step, which writes to the same officials. */
    target_level?: string | null;
    bill_level?: string | null;
    bill_state?: string | null;
    bill_ref?: string | null;
    /** A campaign with no position asks each letter action for one. */
    direction?: string | null;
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
        This is an action in{' '}
        <Link href={`/campaign/${parent.slug}/analytics`} className="font-semibold underline hover:no-underline">
          {parent.headline}
        </Link>
        . Its results count toward that campaign.
      </div>
    );
  }

  const { data } = await admin
    .from('campaigns')
    .select('id, slug, headline, stage_goal, campaign_type, target_filter, status, created_at, parent_campaign_id, bill_level, bill_state, bill_ref, outcome')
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
    return own
      ? { people: own.participants, count: actionCountLine(actionKind(s.campaign_type), own) }
      : { people: null, count: null };
  });

  // The campaign's own flow is its first action: same link as the campaign,
  // its own rows only, so the rows add up to the header totals.
  // A campaign made of actions has no flow of its own, so it has no row here.
  const hasOwnAction = ownAction({ campaign_type: campaign.campaign_type ?? null }) !== null;
  const ownKind = actionKind(campaign.campaign_type);
  const ownCounts = index?.own(campaign.id);
  const ownRow = {
    kind: ownKind,
    people: ownCounts ? ownCounts.participants : null,
    count: ownCounts ? actionCountLine(ownKind, ownCounts) : null,
  };

  const ordered = stages
    .map((s, i) => ({ ...s, ...counts[i], ownBill: actionKind(s.campaign_type) !== 'story' && actionBill(s, campaign).own }))
    .sort((a, b) => stageOrder(a.stage_goal) - stageOrder(b.stage_goal) || a.created_at.localeCompare(b.created_at));

  // Official weigh-ins and demos never take actions. The API refuses a child
  // under an official weigh-in as well.
  const canAdd = !isDemo && !campaign.is_official && ownKind === 'letter';
  const legislatureState = campaignLegislatureState(campaign);
  // The first letter action has to be one every supporter can use. The form
  // is told when the campaign has none yet. See general-action.ts.
  const general = await fetchGeneralAction(admin, campaign.id);
  const needsGeneral = canAdd && !general;
  const parentQuery = `parent=${campaign.id}&parent_slug=${campaign.slug}&parent_name=${encodeURIComponent(campaign.headline)}`;
  const letterHref = `/campaign/create?type=advocacy&${parentQuery}&target=${campaign.target_level ?? 'federal'}${
    legislatureState ? `&state=${legislatureState}` : ''
  }${needsGeneral ? '&general=0' : ''}${reachable > 0 ? `&supporters=${reachable}` : ''}${
    campaign.campaign_type === 'topic' && !campaign.direction ? '&needs_direction=1' : ''
  }`;
  const storyHref = `/campaign/create?type=storytelling&${parentQuery}`;
  // A sign-on action lists its signers by the same chambers as the campaign.
  const signonHref = `/campaign/create?type=signon&${parentQuery}&target=${campaign.target_level ?? 'federal'}${
    legislatureState ? `&state=${legislatureState}` : ''
  }`;

  return (
    <div className="mb-8 rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-5">
      <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Actions</h2>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
        An action is one way to take part in this campaign, and each has its own link. The general action is the one every supporter can use. Open an action to see who took part in it.
        {canAdd ? ' Add a letter action each time the bill moves, a story collection, or a sign-on letter.' : ''}
      </p>
      {canAdd && (
        <details className="mb-4">
          <summary className="inline-block list-none cursor-pointer text-sm font-medium px-3 py-1.5 rounded-lg border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors [&::-webkit-details-marker]:hidden">
            + Add an action
          </summary>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Link
              href={letterHref}
              className="bg-surface dark:bg-gray-800 rounded-2xl border-2 border-rule dark:border-gray-700 hover:border-purple-500 dark:hover:border-purple-500 p-5 transition-colors"
            >
              <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">{ACTION_KIND_LABELS.letter}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Supporters write to their own elected officials. Each action has its own list of officials.
              </p>
            </Link>
            <Link
              href={storyHref}
              className="bg-surface dark:bg-gray-800 rounded-2xl border-2 border-rule dark:border-gray-700 hover:border-purple-500 dark:hover:border-purple-500 p-5 transition-colors"
            >
              <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">{ACTION_KIND_LABELS.story}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Collect personal stories from your supporters. Each story is saved with the storyteller&apos;s permissions.
              </p>
            </Link>
            <Link
              href={signonHref}
              className="bg-surface dark:bg-gray-800 rounded-2xl border-2 border-rule dark:border-gray-700 hover:border-purple-500 dark:hover:border-purple-500 p-5 transition-colors"
            >
              <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">{ACTION_KIND_LABELS.signon}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Supporters sign one letter that you write. You send it to each office with its signers attached.
              </p>
            </Link>
          </div>
        </details>
      )}
      {!hasOwnAction && ordered.length === 0 && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          This campaign has no actions yet. Add one to give supporters something to do.
        </p>
      )}
      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {hasOwnAction && (
          <li className="py-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <div className="min-w-0">
              {/* A story collection's people are shown without names, so its
                  row opens the page where the stories are, not a list of
                  "A storyteller". */}
              <Link href={ownRow.kind === 'story' ? `/campaign/${campaign.slug}` : `/campaign/${campaign.slug}/people`} className="text-sm font-medium text-gray-900 dark:text-white hover:underline">
                {campaign.headline}
              </Link>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {general?.slug === campaign.slug
                  ? 'General action · each supporter writes to their own officials'
                  : `${ACTION_KIND_LABELS[ownRow.kind]} · the campaign's main page`}
              </p>
            </div>
            <div className="sm:shrink-0 sm:text-right text-xs text-gray-500 dark:text-gray-400">
              {ownRow.people === null || ownRow.count === null ? (
                <span>Counts unavailable</span>
              ) : (
                <>
                  <span className="font-semibold text-gray-900 dark:text-white">{ownRow.people.toLocaleString()}</span> {ownRow.people === 1 ? 'person' : 'people'} took part
                  <span className="mx-1">·</span>
                  <span className="font-semibold text-gray-900 dark:text-white">{ownRow.count.value.toLocaleString()}</span> {ownRow.count.unit}
                </>
              )}
            </div>
          </li>
          )}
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
                  <Link href={actionKind(s.campaign_type) === 'story' ? `/campaign/${s.slug}/analytics` : `/campaign/${s.slug}/people`} className="text-sm font-medium text-gray-900 dark:text-white hover:underline">
                    {s.headline}
                  </Link>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {general?.slug === s.slug ? 'General action · ' : ''}
                    {actionKind(s.campaign_type) === 'letter'
                      ? STAGE_GOAL_LABELS[(s.stage_goal ?? 'custom') as StageGoal] ?? 'Other action'
                      : ACTION_KIND_LABELS[actionKind(s.campaign_type)]}
                    {s.ownBill ? ` · ${s.bill_ref}` : ''}
                    {committee ? ` · ${committee.name}` : ''}
                    {s.status === 'pending' ? ' · being reviewed by My Democracy' : ''}
                  </p>
                  {s.ownBill && (
                    <div className="mt-1">
                      <BillOutcomeControl slug={s.slug} initialOutcome={s.outcome} isDemo={isDemo} label={`How ${s.bill_ref} ended:`} />
                    </div>
                  )}
                </div>
                <div className="sm:shrink-0 sm:text-right text-xs text-gray-500 dark:text-gray-400">
                  {s.people === null || s.count === null ? (
                    <span>Counts unavailable</span>
                  ) : (
                    <>
                      <span className="font-semibold text-gray-900 dark:text-white">{s.people.toLocaleString()}</span> {s.people === 1 ? 'person' : 'people'} took part
                      <span className="mx-1">·</span>
                      <span className="font-semibold text-gray-900 dark:text-white">{s.count.value.toLocaleString()}</span> {s.count.unit}
                    </>
                  )}
                </div>
              </li>
            );
          })}
      </ul>
    </div>
  );
}
