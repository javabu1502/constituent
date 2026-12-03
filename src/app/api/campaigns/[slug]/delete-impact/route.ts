import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { getInitiativeCounts } from '@/lib/campaign-counts';

/**
 * GET /api/campaigns/[slug]/delete-impact
 * What deleting this campaign would remove, for the delete dialog. Same people
 * who may delete may ask. Numbers come from the shared counts source, so they
 * match what the organization sees everywhere else.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, creator_id, org_user_id, parent_campaign_id')
    .eq('slug', slug)
    .single();
  if (!campaign) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  if (!(await canActForCampaign(user.id, campaign))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const counts = await getInitiativeCounts(admin, campaign.id as string);
    const isAction = !!campaign.parent_campaign_id;
    return NextResponse.json({
      actions: isAction ? 0 : Math.max(0, counts.campaignIds.length - 1),
      letters: counts.messages,
      stories: counts.stories,
      signatures: counts.signatures,
      isAction,
    });
  } catch {
    return NextResponse.json({ error: 'Could not count what this campaign holds.' }, { status: 500 });
  }
}
