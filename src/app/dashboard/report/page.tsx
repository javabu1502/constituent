import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveOrgContext } from '@/lib/org-context';
import { parsePeriod } from '@/lib/report-period';
import { OrgReportView } from '@/components/dashboard/OrgReportView';

export const metadata: Metadata = { title: 'All-campaign report | My Democracy', robots: { index: false } };

/**
 * Auth + org gate for the org-wide funder report; the report itself lives in
 * OrgReportView (shared with the public read-only demo).
 */
export default async function OrgReportPage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const admin = createAdminClient();
  // A teammate sees their organization's report, not their own empty one.
  const orgCtx = await resolveOrgContext(user.id);
  const { data: profile } = await admin.from('profiles').select('account_type, org_name').eq('user_id', orgCtx.orgUserId).single();
  if (profile?.account_type !== 'organization') redirect('/dashboard');

  // `org_name`, never `name`. `name` is the person who holds the account, so
  // the funder report was headed "Lela Gonzales · Organization Impact Report"
  // for The Children's Cabinet, with that same person named among the
  // storytellers further down the page.
  return <OrgReportView period={parsePeriod(sp.from, sp.to)} orgUserId={orgCtx.orgUserId} fallbackOrgName={(profile?.org_name as string) ?? null} />;
}
