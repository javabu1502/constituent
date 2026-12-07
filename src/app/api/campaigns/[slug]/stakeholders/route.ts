import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { isDemoCampaign } from '@/lib/demo';
import { dbErr } from '@/lib/safe-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Coalition map for a campaign (owner-only): which organizations support or
 * oppose, their public statements, and the org's conversation notes with them.
 */

const stakeholderSchema = z.object({
  name: z.string().min(1).max(200),
  side: z.enum(['support', 'oppose', 'neutral']),
  statement: z.string().max(2000).nullish(),
});

async function loadOwned(slug: string, opts?: { allowDemoRead?: boolean }) {
  const admin = createAdminClient();
  const { data: campaign } = await admin.from('campaigns').select('id, creator_id, org_user_id').eq('slug', slug).single();
  if (!campaign) return { error: 'not_found' as const };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // A teammate gets the organization's board, not an empty one of their own,
  // so the id that scopes notes and targets is the organization's.
  if (user && (await canActForCampaign(user.id, campaign))) {
    return { campaign, admin, userId: (campaign.org_user_id as string) ?? (campaign.creator_id as string) };
  }
  // Public demo: reads only. Writes never take this path.
  if (opts?.allowDemoRead && isDemoCampaign({ slug, creator_id: campaign.creator_id })) {
    return { campaign, admin, userId: campaign.creator_id as string };
  }
  if (!user) return { error: 'unauthorized' as const };
  return { error: 'forbidden' as const };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await loadOwned(slug, { allowDemoRead: true });
  if ('error' in res) {
    const status = res.error === 'not_found' ? 404 : res.error === 'unauthorized' ? 401 : 403;
    return NextResponse.json({ error: res.error }, { status });
  }
  const [{ data: stakeholders }, { data: notes }] = await Promise.all([
    res.admin
      .from('campaign_stakeholders')
      .select('id, name, side, statement, created_at')
      .eq('campaign_id', res.campaign.id)
      .order('created_at', { ascending: true }),
    res.admin
      .from('campaign_notes')
      .select('id, stakeholder_id, body, created_at')
      .eq('campaign_id', res.campaign.id)
      .not('stakeholder_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(500),
  ]);
  return NextResponse.json({ stakeholders: stakeholders ?? [], notes: notes ?? [] });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await loadOwned(slug);
  if ('error' in res) {
    const status = res.error === 'not_found' ? 404 : res.error === 'unauthorized' ? 401 : 403;
    return NextResponse.json({ error: res.error }, { status });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = stakeholderSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid stakeholder' }, { status: 400 });

  const { data, error } = await res.admin
    .from('campaign_stakeholders')
    .insert({
      creator_id: res.userId,
      campaign_id: res.campaign.id,
      name: parsed.data.name.trim(),
      side: parsed.data.side,
      statement: parsed.data.statement?.trim() || null,
    })
    .select('id, name, side, statement, created_at')
    .single();
  if (error) {
    console.error('[stakeholders] insert failed:', dbErr(error));
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 });
  }
  return NextResponse.json({ stakeholder: data });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await loadOwned(slug);
  if ('error' in res) {
    const status = res.error === 'not_found' ? 404 : res.error === 'unauthorized' ? 401 : 403;
    return NextResponse.json({ error: res.error }, { status });
  }
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  const { error } = await res.admin.from('campaign_stakeholders').delete().eq('id', id).eq('campaign_id', res.campaign.id);
  if (error) return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
