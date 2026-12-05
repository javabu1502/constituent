import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { generateCampaignInsights, getCachedInsights, MIN_SOURCES, type InsightKind } from '@/lib/insights';
import { generateLimiter, getClientIp } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Storytelling campaigns theme their stories; everything else themes the
 * constituent messages sent through the campaign. */
function kindFor(campaignType: unknown): InsightKind {
  return campaignType === 'storytelling' ? 'stories' : 'messages';
}

async function loadOwnedCampaign(slug: string) {
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, creator_id, org_user_id, campaign_type')
    .eq('slug', slug)
    .single();
  if (!campaign) return { error: 'not_found' as const };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'unauthorized' as const };
  if (!(await canActForCampaign(user.id, campaign))) return { error: 'forbidden' as const };
  return { campaign };
}

/** GET — return the cached insights snapshot (fast, no LLM call). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await loadOwnedCampaign(slug);
  if ('error' in res) {
    const status = res.error === 'not_found' ? 404 : res.error === 'unauthorized' ? 401 : 403;
    return NextResponse.json({ error: res.error }, { status });
  }
  const kind = kindFor(res.campaign.campaign_type);
  const cached = await getCachedInsights(res.campaign.id, kind);
  return NextResponse.json({ insights: cached?.insights ?? null, stale: cached?.stale ?? false, kind });
}

/** POST — (re)generate insights on demand. Owner-only; runs one LLM pass.
 * Rate limited: owner-gating alone lets a held-down button bill a full model
 * pass per press. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await loadOwnedCampaign(slug);
  if ('error' in res) {
    const status = res.error === 'not_found' ? 404 : res.error === 'unauthorized' ? 401 : 403;
    return NextResponse.json({ error: res.error }, { status });
  }

  const ip = getClientIp(request);
  const { success, retryAfter } = generateLimiter.check(ip);
  if (!success) {
    return NextResponse.json(
      {
        error: 'rate_limited',
        reason: `You have run this a few times in a row. Wait ${retryAfter} seconds and generate again.`,
      },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }

  const kind = kindFor(res.campaign.campaign_type);
  const insights = await generateCampaignInsights(res.campaign.id, kind);
  if (!insights) {
    return NextResponse.json(
      { insights: null, kind, reason: kind === 'stories' ? `Need at least ${MIN_SOURCES} stories to generate insights.` : `Need at least ${MIN_SOURCES} shared letters to generate insights.` },
      { status: 200 },
    );
  }
  return NextResponse.json({ insights, kind });
}
