import { actionPosition } from '@/lib/action-bill';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyTurnstile } from '@/lib/turnstile';
import { captchaStrictFor } from '@/lib/campaign-captcha';
import { getClientIp } from '@/lib/rate-limit';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';
import { coreSchema, draftCoreMessage, type CoreCampaign } from '@/lib/core-draft';

export const runtime = 'nodejs';
// Drafting is one model call of roughly twelve seconds, twice if the first
// reply comes back as prose instead of JSON. Stated rather than inherited, so
// a change to the platform default cannot quietly cut a draft off mid-write.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = coreSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const ip = getClientIp(request);
  const identity = await resolveUsageIdentity(ip);
  if (process.env.TURNSTILE_SECRET_KEY) {
    // Bot check stays on for the general website, off for an organization's
    // campaign (see src/lib/campaign-captcha.ts).
    const strict = await captchaStrictFor({ userId: identity.userId, campaignSlug: parsed.data.campaignSlug });
    const valid = await verifyTurnstile(parsed.data.turnstileToken || '', { strict });
    if (!valid) return NextResponse.json({ error: 'We could not confirm you are a person. Reload the page and try again.' }, { status: 403 });
  }
  const { allowed } = await enforceDailyQuota(ip, 'generate_message', identity);
  if (!allowed) {
    return NextResponse.json({ error: 'Daily message limit reached. Try again tomorrow.' }, { status: 429 });
  }

  let campaign: CoreCampaign | null = null;
  if (parsed.data.campaignSlug) {
    const admin = createAdminClient();
    const { data } = await admin
      .from('campaigns')
      .select('headline, description, direction, message_template, is_official, bill_ref, bill_title, issue_area, stage_goal, bill_level, bill_state, target_level, talking_points_coverage, ask, parent_campaign_id')
      .in('slug', campaignSlugCandidates(parsed.data.campaignSlug))
      .eq('approval_status', 'approved')
      .single();
    if (!data) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
    // An action on its campaign's bill takes the campaign's position as it is
    // now; one on its own bill keeps its own, which may be none.
    if (data.parent_campaign_id) {
      const { data: parentRow } = await admin
        .from('campaigns')
        .select('direction, bill_level, bill_state, bill_ref')
        .eq('id', data.parent_campaign_id)
        .maybeSingle();
      if (parentRow) data.direction = actionPosition(data, parentRow).direction;
    }
    campaign = data;
  }

  return draftCoreMessage(parsed.data, campaign);
}
