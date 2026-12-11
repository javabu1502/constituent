import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveOrgContext } from '@/lib/org-context';
import { BillsView } from '@/components/dashboard/BillsView';

export const metadata: Metadata = { title: 'Bills | My Democracy', robots: { index: false } };

/**
 * Sign-in and organization check for the Bills page; the view is shared with the read-only demo.
 * Not in the navigation yet: built 2026-12-11 and held until the owner launches it.
 */
export default async function BillsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent('/dashboard/bills')}`);

  const admin = createAdminClient();
  const orgCtx = await resolveOrgContext(user.id);
  const { data: profile } = await admin.from('profiles').select('account_type').eq('user_id', orgCtx.orgUserId).single();
  if (profile?.account_type !== 'organization') redirect('/dashboard');

  return <BillsView orgUserId={orgCtx.orgUserId} />;
}
