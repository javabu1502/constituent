import type { Metadata } from 'next';
import { redirect, notFound } from 'next/navigation';
import { canActForCampaign } from '@/lib/org-context';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';

export const metadata: Metadata = {
  title: 'Campaign hub | My Democracy',
  robots: { index: false },
};

/**
 * The campaign hub is the one home for a campaign. This path stays so links
 * and bookmarks made before that keep working.
 */
export default async function ManageCampaignPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?redirectTo=${encodeURIComponent(`/campaign/${slug}/analytics`)}`);
  }

  const admin = createAdminClient();
  const { data: campaign } = await admin.from('campaigns').select('*').eq('slug', slug).single();

  if (!campaign) {
    notFound();
  }
  if (!(await canActForCampaign(user.id, campaign))) {
    redirect('/dashboard');
  }

  redirect(`/campaign/${slug}/analytics`);
}
