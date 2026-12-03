import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createAdminClient } from '@/lib/supabase';
import { createClient } from '@/lib/supabase/server';
import { groupByOffice, rollCsv, rollLabel, allSignaturesCsv, type OfficeLevel, type Signature } from '@/lib/signon';
import { filterByPeriod, periodFileSuffix, periodFromSearchParams } from '@/lib/report-period';

export const runtime = 'nodejs';

/**
 * GET /api/campaigns/[slug]/signatures — the signatory rolls, for the
 * organization that owns the letter.
 *
 * Owner only, and never public. Every row carries a home address, which the
 * signer gave so an office could see they live in the district, not so the
 * internet could read it.
 *
 * `?level=` picks which office the rolls are cut for, and `?format=csv`
 * returns one office's rows ready to paste under the letter. The letter goes
 * out one office at a time, so that is the shape to send. `&office=all`
 * returns every signature in one file, for the campaign report and for the
 * organization's own records, with the letter each person signed.
 *
 * A top-level campaign covers the sign-on letters among its actions, its own
 * included. `?from=&to=` (US Pacific days, inclusive) limits the signatures to
 * the period; anything invalid means all time.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { slug } = await params;
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, creator_id, org_user_id, campaign_type, headline, parent_campaign_id')
    .eq('slug', slug)
    .maybeSingle();

  if (!campaign) return NextResponse.json({ error: 'Letter not found' }, { status: 404 });
  if (!(await canActForCampaign(user.id, campaign))) return NextResponse.json({ error: 'Not yours' }, { status: 403 });
  // A top-level campaign has no letter of its own unless it is one: the roll
  // covers its own letter, if it is a sign-on, and the sign-on letters among
  // its actions. An action is covered only when it is a sign-on letter.
  let letters: Array<{ id: string; headline: string }> = campaign.campaign_type === 'signon'
    ? [{ id: campaign.id as string, headline: campaign.headline as string }]
    : [];
  if (!campaign.parent_campaign_id) {
    const { data: kids } = await admin
      .from('campaigns')
      .select('id, headline')
      .eq('parent_campaign_id', campaign.id)
      .eq('campaign_type', 'signon')
      .order('created_at', { ascending: true });
    letters = [...letters, ...(kids ?? []).map((k) => ({ id: k.id as string, headline: k.headline as string }))];
  }
  if (letters.length === 0) {
    return NextResponse.json({ error: 'This campaign is not a sign-on letter' }, { status: 400 });
  }
  const signatureCampaignIds = letters.map((l) => l.id);

  const url = new URL(request.url);
  const levelParam = url.searchParams.get('level') ?? 'federal';
  const level: OfficeLevel =
    levelParam === 'state_upper' || levelParam === 'state_lower' ? levelParam : 'federal';

  const { data } = await admin
    .from('campaign_signatures')
    .select('campaign_id, created_at, name, email, street, city, state, zip, congressional_district, state_upper_district, state_lower_district, district_resolved, personal_note, show_name_publicly')
    .in('campaign_id', signatureCampaignIds)
    .is('withdrawn_at', null)
    .order('created_at', { ascending: true });

  const period = periodFromSearchParams(url.searchParams);
  const signatures = filterByPeriod((data ?? []) as Array<Signature & { campaign_id: string; created_at: string }>, period);
  const rolls = groupByOffice(signatures, level);

  if (url.searchParams.get('format') === 'csv' && url.searchParams.get('office') === 'all') {
    const headlineOf = new Map(letters.map((l) => [l.id, l.headline]));
    return new NextResponse(
      allSignaturesCsv(signatures.map((sg) => ({ ...sg, letter: headlineOf.get(sg.campaign_id) ?? '' }))),
      {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${slug}-signatures-${periodFileSuffix(period)}.csv"`,
        },
      },
    );
  }

  if (url.searchParams.get('format') === 'csv') {
    const wanted = url.searchParams.get('office');
    const roll = wanted ? rolls.find((r) => rollLabel(r) === wanted) : rolls[0];
    if (!roll) return NextResponse.json({ error: 'No signatures for that office' }, { status: 404 });
    return new NextResponse(rollCsv(roll), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slug}-${rollLabel(roll).replace(/[^A-Za-z0-9-]+/g, '-')}.csv"`,
      },
    });
  }

  return NextResponse.json({
    campaign: { slug, headline: campaign.headline },
    level,
    total: signatures.length,
    offices: rolls.map((r) => ({
      office: rollLabel(r),
      state: r.state,
      district: r.district,
      signers: r.signers.length,
      placed: r.district !== null,
    })),
  });
}
