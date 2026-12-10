import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { callClaude } from '@/lib/claude';
import { verifyTurnstile } from '@/lib/turnstile';
import { captchaStrictFor } from '@/lib/campaign-captcha';
import { getClientIp, generateLimiter, writeLimiter } from '@/lib/rate-limit';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';
import { draftSocial, socialDraftSchema, socialShareSchema, type SocialCampaign } from '@/lib/social-draft';

export const runtime = 'nodejs';
// Two short model calls at most (a draft and one retry).
export const maxDuration = 60;

/**
 * POST { action: 'draft', kind, reason, lang } writes a post or a video script
 * for a supporter to put on their own account.
 * POST { action: 'shared' } counts one press of a share or copy button.
 * Both only work on a campaign whose organization switched the toolkit on.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ip = getClientIp(request);
  const { slug } = await params;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const isShare = (raw as { action?: unknown } | null)?.action === 'shared';

  const limit = (isShare ? writeLimiter : generateLimiter).check(ip);
  if (!limit.success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } });
  }

  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, headline, ask, direction, message_template, social_toolkit, social_tag, status')
    .in('slug', campaignSlugCandidates(slug))
    .eq('approval_status', 'approved')
    .maybeSingle();
  if (!campaign || !campaign.social_toolkit || campaign.status !== 'active') {
    return NextResponse.json({ error: 'Not available for this campaign' }, { status: 404 });
  }

  if (isShare) {
    if (!socialShareSchema.safeParse(raw).success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const { error } = await admin.rpc('increment_campaign_social_count', { campaign_uuid: campaign.id, which: 'share' });
    if (error) console.error('[social-draft] share count failed:', error.message);
    return NextResponse.json({ ok: true });
  }

  const parsed = socialDraftSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const identity = await resolveUsageIdentity(ip);
  if (process.env.TURNSTILE_SECRET_KEY) {
    const strict = await captchaStrictFor({ userId: identity.userId, campaignSlug: slug });
    const valid = await verifyTurnstile(parsed.data.turnstileToken || '', { strict });
    if (!valid) return NextResponse.json({ error: 'We could not confirm you are a person. Reload the page and try again.' }, { status: 403 });
  }
  const { allowed } = await enforceDailyQuota(ip, 'social_draft', identity);
  if (!allowed) return NextResponse.json({ error: 'Daily limit reached. Try again tomorrow.' }, { status: 429 });

  try {
    const { text } = await draftSocial(
      { kind: parsed.data.kind, reason: parsed.data.reason, lang: parsed.data.lang, campaign: campaign as SocialCampaign },
      (system, user, maxTokens) => callClaude(system, user, maxTokens, { feature: `social_${parsed.data.kind}`, timeoutMs: 25_000 }),
    );
    if (!text) return NextResponse.json({ error: 'We could not write that. Try again.' }, { status: 502 });
    const { error } = await admin.rpc('increment_campaign_social_count', { campaign_uuid: campaign.id, which: 'draft' });
    if (error) console.error('[social-draft] draft count failed:', error.message);
    return NextResponse.json({ text });
  } catch (e) {
    console.error('[social-draft] failed:', (e as Error).message);
    return NextResponse.json({ error: 'We could not write that. Try again.' }, { status: 502 });
  }
}
