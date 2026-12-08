import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveOrgContext } from '@/lib/org-context';
import { AdvocacyView } from '@/components/dashboard/AdvocacyView';

export const metadata: Metadata = { title: 'Advocacy | My Democracy', robots: { index: false } };

/** Sign-in and organization check for the Advocacy page; the view is shared with the read-only demo. */
export default async function AdvocacyPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent('/dashboard/advocacy')}`);

  const admin = createAdminClient();
  const orgCtx = await resolveOrgContext(user.id);
  const { data: profile } = await admin.from('profiles').select('account_type').eq('user_id', orgCtx.orgUserId).single();
  if (profile?.account_type !== 'organization') redirect('/dashboard');

  return <AdvocacyView orgUserId={orgCtx.orgUserId} />;
}
