import type { Metadata } from 'next';
import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { CampaignFilters } from '@/components/campaign/CampaignFilters';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildIssuesItemList } from '@/lib/weigh-in-seo';

export const metadata: Metadata = {
  title: 'Weigh In | My Democracy',
  description:
    'Questions in front of Congress and your state. Read both sides and tell your officials where you stand.',
  alternates: {
    canonical: 'https://www.mydemocracy.app/issues',
  },
  openGraph: {
    title: 'Weigh In | My Democracy',
    description:
      'Questions in front of Congress and your state. Read both sides and tell your officials where you stand.',
  },
};

export default async function IssuesPage() {
  const admin = createAdminClient();
  const { data: issues } = await admin
    .from('campaigns')
    .select('id, slug, headline, description, issue_area, action_count, created_at, is_bill_specific, bill_type, bill_number, target_level, bill_state, bill_ref')
    .eq('status', 'active')
    .eq('approval_status', 'approved')
    .eq('visibility', 'public')
    .eq('campaign_type', 'advocacy')
    .eq('is_official', true) // user-created campaigns are link-only, never listed
    .order('created_at', { ascending: false })
    // The whole library, not the newest 50. Every filter on this page runs in
    // the browser over whatever arrives here, so a cap silently truncated the
    // set the filters could see: with 79 live weigh-ins, the 29 oldest were
    // invisible, and because the policy-level questions are all older than the
    // bill-specific ones, "Policy" matched nothing at all and said so.
    .limit(500);

  // Platform-wide social proof: total positions sent across all issues.
  const { data: totalsRows } = await admin
    .from('campaigns')
    .select('action_count')
    .eq('approval_status', 'approved')
    .eq('campaign_type', 'advocacy')
    .eq('is_official', true)
    .limit(2000);
  const totalActions = (totalsRows ?? []).reduce((sum, r) => sum + (Number(r.action_count) || 0), 0);

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {issues && issues.length > 0 && (
        <JsonLd data={buildIssuesItemList(issues as { slug: string; headline: string }[])} />
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Weigh In</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            The questions being decided in Washington and the states. Read both sides, pick your position,
            and send it to the people who represent you. My Democracy does not take a side.
          </p>
          {totalActions > 0 && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <span className="px-3 py-1 text-xs font-medium rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">
                {totalActions.toLocaleString()} {totalActions !== 1 ? 'people have' : 'person has'} weighed in
              </span>
            </div>
          )}
        </div>
        <Link
          href="/for-organizations"
          className="px-4 py-2.5 border-2 border-purple-600 text-purple-600 dark:text-purple-400 dark:border-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 text-sm font-medium rounded-lg transition-colors shrink-0 text-center"
        >
          Running a campaign? &rarr;
        </Link>
      </div>

      {!issues || issues.length === 0 ? (
        <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-12 text-center">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">No open questions right now</h3>
          <p className="text-gray-600 dark:text-gray-400">Check back soon. New issues are added as debates move in Washington.</p>
        </div>
      ) : (
        <CampaignFilters campaigns={issues} />
      )}
    </div>
  );
}
