import type { Metadata } from 'next';
import { canActForCampaign } from '@/lib/org-context';
import Link from 'next/link';
import { SignatoryRolls } from '@/components/campaign/SignatoryRolls';
import { redirect, notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { STAGE_GOAL_LABELS, stageOrder, type StageGoal } from '@/lib/stages';
import { getCommittee } from '@/lib/committees';
import { getStateCommittee } from '@/lib/state-committees';
import { CopyLinkButton } from '@/components/campaign/CopyLinkButton';
import { EmbedCodeButton } from '@/components/campaign/EmbedCodeButton';
import { QrCodeButton } from '@/components/campaign/QrCodeButton';
import { DeleteCampaignButton } from '@/components/campaign/DeleteCampaignButton';
import { CloseCampaignButton } from '@/components/campaign/CloseCampaignButton';
import { isCampaignClosed } from '@/lib/campaign-close';
import { getInitiativeCounts, getCountsIndex } from '@/lib/campaign-counts';
import { decidedLabel } from '@/lib/campaign-phase';

export const metadata: Metadata = {
  title: 'Manage Campaign | My Democracy',
  description: 'Your campaign and the advocacy actions that feed into it, in one place.',
};

interface ActionCampaign {
  id: string;
  slug: string;
  headline: string;
  stage_goal: string | null;
  target_filter: { type?: string; committee_id?: string; state?: string } | null;
  approval_status: string | null;
  status: string | null;
  action_count: number | null;
  created_at: string;
}

// pending / needs changes / live, same vocabulary as the dashboard cards.
function approvalBadge(approval: string) {
  if (approval === 'pending') {
    return { label: 'Pending review', cls: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300' };
  }
  if (approval === 'rejected') {
    return { label: 'Needs changes', cls: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300' };
  }
  return { label: 'Live', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' };
}

/** "211 people took part · 344 messages sent": the same two numbers every screen shows. */
function participationLine(counts: { participants: number; messages: number }): string {
  const { participants: p, messages: m } = counts;
  return `${p.toLocaleString()} ${p === 1 ? 'person' : 'people'} took part · ${m.toLocaleString()} message${m === 1 ? '' : 's'} sent`;
}

export default async function ManageCampaignPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?redirectTo=${encodeURIComponent(`/campaign/${slug}/manage`)}`);
  }

  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('*')
    .eq('slug', slug)
    .single();

  if (!campaign) {
    notFound();
  }
  if (!(await canActForCampaign(user.id, campaign))) {
    redirect('/dashboard');
  }

  // Actions are managed from their parent: this page IS the parent's view.
  if (campaign.parent_campaign_id) {
    const { data: parent } = await admin
      .from('campaigns')
      .select('slug')
      .eq('id', campaign.parent_campaign_id)
      .single();
    redirect(parent ? `/campaign/${parent.slug}/manage` : '/dashboard');
  }

  // Storytelling campaigns get the same toolbar; they just have no report
  // and no advocacy actions.
  const isStory = campaign.campaign_type === 'storytelling';
  const isSignOn = campaign.campaign_type === 'signon';

  const { data: childRows } = await admin
    .from('campaigns')
    .select('id, slug, headline, stage_goal, target_filter, approval_status, status, action_count, created_at')
    .eq('parent_campaign_id', campaign.id);
  const actions = ((childRows ?? []) as ActionCampaign[]).sort(
    (a, b) => stageOrder(a.stage_goal) - stageOrder(b.stage_goal) || a.created_at.localeCompare(b.created_at)
  );

  // An approved campaign whose bill has passed or died is not "Live". The
  // outcome replaces the badge; a pending or rejected review still shows.
  const approval = String(campaign.approval_status || 'approved');
  const finished = approval === 'approved' ? decidedLabel(campaign) : null;
  const badge = finished
    ? { label: finished, cls: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200' }
    : approvalBadge(approval);
  const closed = isCampaignClosed(campaign.status);
  const count = isStory ? Number(campaign.story_count) || 0 : 0;
  const counts = isStory ? null : await getInitiativeCounts(admin, campaign.id);
  const stepCounts = await getCountsIndex(
    admin,
    actions.map((a) => ({ id: a.id })),
  );
  const directionLabel =
    campaign.direction === 'support' ? 'Supporting' : campaign.direction === 'oppose' ? 'Opposing' : null;

  const addActionHref = `/campaign/create?type=advocacy&parent=${campaign.id}&parent_slug=${campaign.slug}&parent_name=${encodeURIComponent(
    campaign.headline
  )}&target=${campaign.target_level ?? 'federal'}${campaign.bill_level === 'state' && campaign.bill_state ? `&state=${campaign.bill_state}` : ''}`;

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-6">
        <Link href="/dashboard" className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
          &larr; Dashboard
        </Link>
        <div className="mt-2 flex items-start justify-between gap-3">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{campaign.headline}</h1>
          <div className="shrink-0 mt-1 flex items-center gap-1.5">
            {closed && (
              <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-gray-200 text-gray-700 dark:bg-gray-600 dark:text-gray-100">
                Closed
              </span>
            )}
            <span className={`px-2.5 py-1 text-xs font-medium rounded-full ${badge.cls}`}>
              {badge.label}
            </span>
          </div>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
          {isStory
            ? `${count.toLocaleString()} stor${count === 1 ? 'y' : 'ies'} collected`
            : participationLine({ participants: counts?.participants ?? 0, messages: counts?.messages ?? 0 })}
          {directionLabel && campaign.bill_ref
            ? ` · ${directionLabel} ${campaign.bill_ref}`
            : directionLabel
              ? ` · ${directionLabel}`
              : campaign.bill_ref
                ? ` · ${campaign.bill_ref}`
                : ''}
        </p>
        {isSignOn && (
          <div className="mt-6">
            <SignatoryRolls slug={campaign.slug} />
          </div>
        )}

        {/* Reaching the people who already acted. They were told, next to the
            box they typed it in, that this organization would email them when
            the bill moved. */}
        {/* Explicitly false, not merely falsy. If this column ever stops
            being selected, `!undefined` would offer the download on a
            platform campaign, whose participants were told their address is
            never shared. Missing data should hide the link, not reveal it. */}
        {!isStory && campaign.is_official === false && (
          <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">
            <a
              href={`/api/campaigns/${campaign.slug}/participants?format=csv`}
              className="text-purple-700 dark:text-purple-300 hover:underline"
            >
              Download everyone who acted
            </a>
            {' '}with their email, city and district, one row per person. They agreed to hear from you
            about this.
          </p>
        )}
        {closed && (
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
            {isStory
              ? 'This campaign is closed. It is no longer collecting stories.'
              : 'This campaign is closed. It is no longer collecting messages.'}{' '}
            Everything it collected is still here.
          </p>
        )}
      </div>

      {/* Toolbar */}
      <div className="mb-8 flex flex-wrap items-center gap-2">
        <Link
          href={`/campaign/${campaign.slug}`}
          className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors"
        >
          View Campaign
        </Link>
        <Link
          href={`/campaign/${campaign.slug}/analytics`}
          className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium rounded-lg transition-colors"
        >
          Analytics
        </Link>
        {!isStory && (
          <Link
            href={`/campaign/${campaign.slug}/report`}
            className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium rounded-lg transition-colors"
          >
            Impact report
          </Link>
        )}
        <CopyLinkButton slug={campaign.slug} />
        <EmbedCodeButton slug={campaign.slug} />
        <QrCodeButton slug={campaign.slug} />
        <Link
          href={`/campaign/${campaign.slug}/edit`}
          className="p-2 text-gray-400 hover:text-purple-600 dark:text-gray-500 dark:hover:text-purple-400 transition-colors rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20"
          title="Edit campaign"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
          </svg>
        </Link>
        <CloseCampaignButton
          slug={campaign.slug}
          headline={campaign.headline}
          closed={closed}
          stepCount={actions.length}
          isStory={isStory}
        />
        <DeleteCampaignButton
          slug={campaign.slug}
          headline={campaign.headline}
          closed={closed}
          stepCount={actions.length}
        />
      </div>

      {/* Actions (advocacy only) */}
      {!isStory && (
      <section>
        <div className="flex items-center justify-between gap-3 mb-1">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Actions</h2>
          <Link
            href={addActionHref}
            className="text-sm font-medium px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors"
          >
            + Add an action
          </Link>
        </div>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
          Break your campaign into actions, like a cosponsor push or a committee vote. Each action has its own targets and share link.
        </p>

        {actions.length === 0 ? (
          <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-8 text-center">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-2">No actions yet</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4 max-w-md mx-auto">
              Start with a cosponsor push or a committee vote. When the bill moves, add the next action and your past
              supporters get invited back.
            </p>
            <Link
              href={addActionHref}
              className="inline-block px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors"
            >
              + Add an action
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {actions.map((a) => {
              const committee =
                a.target_filter?.type === 'committee' && a.target_filter.committee_id
                  ? a.target_filter.state
                    ? getStateCommittee(a.target_filter.state, a.target_filter.committee_id)
                    : getCommittee(a.target_filter.committee_id)
                  : null;
              const childBadge = approvalBadge(String(a.approval_status || 'approved'));
              const childCounts = stepCounts?.own(a.id) ?? { participants: 0, messages: 0 };
              const childClosed = isCampaignClosed(a.status);
              return (
                <div
                  key={a.id}
                  className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5"
                >
                  <div className="flex items-start justify-between gap-3 mb-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-purple-600 dark:text-purple-400">
                      {STAGE_GOAL_LABELS[(a.stage_goal ?? 'custom') as StageGoal] ?? 'Action'}
                      {committee ? ` · ${committee.name}` : ''}
                    </p>
                    <span className={`shrink-0 px-2.5 py-1 text-xs font-medium rounded-full ${
                      childClosed
                        ? 'bg-gray-200 text-gray-700 dark:bg-gray-600 dark:text-gray-100'
                        : childBadge.cls
                    }`}>
                      {childClosed ? 'Closed' : childBadge.label}
                    </span>
                  </div>
                  <h3 className="font-semibold text-gray-900 dark:text-white mb-1 line-clamp-2">{a.headline}</h3>
                  <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                    {participationLine(childCounts)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/campaign/${a.slug}`}
                      className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors"
                    >
                      View
                    </Link>
                    <Link
                      href={`/campaign/${a.slug}/analytics`}
                      className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium rounded-lg transition-colors"
                    >
                      Analytics
                    </Link>
                    <CopyLinkButton slug={a.slug} />
                    <QrCodeButton slug={a.slug} />
                    <CloseCampaignButton slug={a.slug} headline={a.headline} closed={childClosed} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
