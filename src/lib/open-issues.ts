import { createAdminClient } from '@/lib/supabase';

/**
 * The open official weigh-ins, in the order /issues shows them. Used by
 * /llms.txt so it lists what the index lists.
 */
export async function listOpenIssues(): Promise<{ slug: string; headline: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('campaigns')
    .select('slug, headline')
    .eq('status', 'active')
    .eq('approval_status', 'approved')
    .eq('visibility', 'public')
    .eq('campaign_type', 'advocacy')
    .eq('is_official', true)
    .order('created_at', { ascending: false })
    .limit(500);
  return (data ?? []) as { slug: string; headline: string }[];
}
