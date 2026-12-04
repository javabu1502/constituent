import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { planDelete } from '@/lib/delete-impact-load';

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
    const { keepIds: _keep, ...impact } = await planDelete(admin, {
      id: campaign.id as string,
      parent_campaign_id: campaign.parent_campaign_id as string | null,
    });
    return NextResponse.json(impact);
  } catch {
    return NextResponse.json({ error: 'Could not count what this campaign holds.' }, { status: 500 });
  }
}
