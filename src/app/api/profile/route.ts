import { resolveOrgContext } from '@/lib/org-context';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { profileUpdateSchema, parseBody } from '@/lib/schemas';
import { profileLimiter, getClientIp } from '@/lib/rate-limit';

/**
 * GET /api/profile
 * Returns the authenticated user's profile (address + cached representatives)
 */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: profile, error } = await admin
    .from('profiles')
    .select('*')
    .eq('user_id', user.id)
    .single();

  if (error || !profile) {
    return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
  }

  return NextResponse.json(profile);
}

/** Fields that describe the organization, shown on every campaign. */
const ORG_FIELDS = ['org_name', 'org_url', 'org_about', 'org_logo_url', 'brand_color'] as const;

/**
 * PATCH /api/profile
 * Updates the authenticated user's profile (address and/or representatives)
 */
export async function PATCH(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ip = getClientIp(request);
  const { success, retryAfter } = profileLimiter.check(ip);
  if (!success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = parseBody(profileUpdateSchema, raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  // Filter out undefined values
  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value !== undefined) {
      updates[key] = value;
    }
  }

  // The org logo must live in OUR storage bucket (same rule as campaigns).
  if (typeof updates.org_logo_url === 'string' && updates.org_logo_url) {
    const logoPrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/campaign-logos/`;
    if (!updates.org_logo_url.startsWith(logoPrefix)) {
      return NextResponse.json({ error: 'Logo must be uploaded through the logo uploader' }, { status: 400 });
    }
  }

  const admin = createAdminClient();

  // The organization's name, website, description, logo and color belong to
  // the organization. A teammate saving them changes the organization's
  // profile, not their own personal one. Before this, a teammate's save
  // wrote these onto their own profile and the organization never changed.
  const orgUpdates: Record<string, unknown> = {};
  const ownUpdates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates)) {
    if ((ORG_FIELDS as readonly string[]).includes(key)) orgUpdates[key] = value;
    else ownUpdates[key] = value;
  }
  const orgCtx = Object.keys(orgUpdates).length > 0 ? await resolveOrgContext(user.id) : null;
  const orgTarget = orgCtx?.onTeam && orgCtx.orgUserId !== user.id ? orgCtx.orgUserId : null;

  let profile: unknown = null;
  if (orgTarget) {
    const { data, error } = await admin
      .from('profiles')
      .update(orgUpdates)
      .eq('user_id', orgTarget)
      .eq('account_type', 'organization')
      .select()
      .single();
    if (error) {
      console.error('[profile] organization update failed:', error.code, error.message);
      return NextResponse.json({ error: 'Your changes were not saved. Try again in a minute.' }, { status: 500 });
    }
    profile = data;
  }

  const forSelf = orgTarget ? ownUpdates : updates;
  if (Object.keys(forSelf).length > 0) {
    const { data, error } = await admin
      .from('profiles')
      .update(forSelf)
      .eq('user_id', user.id)
      .select()
      .single();
    if (error) {
      console.error('[profile] update failed:', error.code, error.message);
      return NextResponse.json({ error: 'Your changes were not saved. Try again in a minute.' }, { status: 500 });
    }
    if (!orgTarget) profile = data;
  }

  return NextResponse.json(profile);
}
