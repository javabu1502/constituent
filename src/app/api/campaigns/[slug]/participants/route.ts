import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createAdminClient } from '@/lib/supabase';
import { createClient } from '@/lib/supabase/server';
import { toCSV } from '@/lib/csv';
import { initiativeCampaignIds } from '@/lib/campaign-counts';
import { fetchAllRowsIn } from '@/lib/paged';
import { isOperatorOrTestSender } from '@/lib/trends-filters';
import { isDemoSlug } from '@/lib/campaign-counts';
import { fetchSharedLetter } from '@/lib/shared-letters';
import { filterByPeriod, periodFileSuffix, periodFromSearchParams } from '@/lib/report-period';

export const runtime = 'nodejs';

/**
 * GET /api/campaigns/[slug]/participants — the people who acted, for the
 * organization that owns the campaign.
 *
 * An organization that mobilised somebody once needs to be able to tell them
 * what happened next. Until now the only way to reach a participant was the
 * supporters page on screen, which cannot be loaded into a mail tool.
 *
 * Consent is already in hand, and specifically so. Somebody acting on an
 * organization's campaign is told, next to the box they type it in, that the
 * organization will email them when the bill moves and that they can
 * unsubscribe. That promise is what this export delivers on.
 *
 * It is not the promise made on the platform's own campaigns, where the note
 * reads "Never shared or sold". Those never store an email at all: 89 of them
 * hold zero. The guard below is belt and braces on top of that.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { slug } = await params;
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, creator_id, org_user_id, headline, is_official')
    .eq('slug', slug)
    .maybeSingle();

  if (!campaign) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  if (!(await canActForCampaign(user.id, campaign))) return NextResponse.json({ error: 'Not yours' }, { status: 403 });
  if (campaign.is_official) {
    // People on a platform campaign were told their address is never shared.
    return NextResponse.json(
      { error: 'Participants on an official campaign were promised their email is never shared.' },
      { status: 403 },
    );
  }

  // ?own=1 is one action's people: this campaign's own rows, none of its actions'.
  const ownOnly = new URL(request.url).searchParams.get('own') === '1';
  const campaignIds = ownOnly ? [campaign.id as string] : await initiativeCampaignIds(admin, campaign.id as string);

  // One letter, for the "Read letter" control. Only a letter whose sender saw
  // the disclosure and did not opt out is returned, and only to the owner.
  const letterId = new URL(request.url).searchParams.get('letter');
  if (letterId) {
    const letter = await fetchSharedLetter(admin, campaignIds, letterId);
    if (letter === null) return NextResponse.json({ error: 'Not shared' }, { status: 404 });
    return NextResponse.json({ letter });
  }
  // Paged: a single select stops at 1,000 rows and would drop people from a
  // list the organization is about to write to. Ordered by time, then id, so
  // the first row for each person is still their first visit.
  const allRows = await fetchAllRowsIn<Record<string, unknown>>(campaignIds, (slice, from, to) =>
    admin
      .from('campaign_actions')
      .select('id, participant_name, participant_email, participant_city, participant_state, messages_sent, created_at')
      .in('campaign_id', slice)
      .order('created_at', { ascending: true })
      .order('id')
      .range(from, to),
  );
  if (!allRows) return NextResponse.json({ error: 'Could not read the participants' }, { status: 500 });
  // Optional ?from=&to= (US Pacific days, inclusive). Only visits in the period are read, so
  // "First took part" and the letter counts are for the period too.
  const period = periodFromSearchParams(new URL(request.url).searchParams);
  const rows = filterByPeriod(allRows as Array<Record<string, unknown> & { created_at?: string | null }>, period);

  // One row per person, not per visit. campaign_actions holds a row per visit
  // that acted, so a returning supporter would otherwise be mailed twice.
  const byEmail = new Map<string, { name: string; email: string; city: string; state: string; messages: number; first: string }>();
  let withoutEmail = 0;
  // Our own test sends and the canary are not people who took part, by the
  // same rules every organization count uses. Demo campaigns keep theirs.
  const demo = isDemoSlug(slug);
  for (const r of rows) {
    if (!demo && isOperatorOrTestSender({ advocate_email: r.participant_email as string | null, advocate_name: r.participant_name as string | null })) continue;
    const email = String(r.participant_email ?? '').trim().toLowerCase();
    if (!email) { withoutEmail += 1; continue; }
    const existing = byEmail.get(email);
    if (existing) {
      existing.messages += Number(r.messages_sent ?? 0);
      continue;
    }
    byEmail.set(email, {
      name: String(r.participant_name ?? ''),
      email,
      city: String(r.participant_city ?? ''),
      state: String(r.participant_state ?? ''),
      messages: Number(r.messages_sent ?? 0),
      first: String(r.created_at ?? '').slice(0, 10),
    });
  }
  const people = [...byEmail.values()];

  if (new URL(request.url).searchParams.get('format') === 'csv') {
    const csv = toCSV(
      ['Name', 'Email', 'City', 'State', 'Letters (as reported when they took part)', 'First took part'],
      people.map((p) => [p.name, p.email, p.city, p.state, p.messages, p.first]),
    );
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slug}-people-${periodFileSuffix(period)}.csv"`,
      },
    });
  }

  return NextResponse.json({
    campaign: { slug, headline: campaign.headline },
    people: people.length,
    // Acted without leaving an address, so there is nobody to write to.
    withoutEmail,
  });
}
