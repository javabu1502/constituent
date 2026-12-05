import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { toCSV } from '@/lib/csv';
import { buildCountsIndex, fetchMessageRows, initiativeLinks, isMessageRow } from '@/lib/campaign-counts';
import { fetchSharedLetters } from '@/lib/shared-letters';
import { filterByPeriod, periodFileSuffix, periodFromSearchParams } from '@/lib/report-period';
import { deliveryMethodLabel, deliveryStatusLabel, officialChamberLabel, officialLevelLabel } from '@/lib/delivery-status';

/**
 * GET /api/campaigns/[slug]/messages/export
 * Download the constituent messages sent through an advocacy/weigh-in campaign
 * as CSV. Campaign owner only.
 *
 * Optional query params mirror the analytics message browser so
 * "Download CSV (filtered)" exports exactly what's on screen:
 *   q        free-text match on name / city / state / official (the letter text is not searched)
 *   state    two-letter state code
 *   official official (legislator) name
 *   status   delivery_status (the stored value, as the page filter sends it)
 *   from, to YYYY-MM-DD, inclusive, in US Pacific days (see report-period.ts).
 *            Anything invalid means all time. The file name carries the period.
 *
 * The Letter column is filled only for people who shared their letter with the
 * organization. Every other row leaves it empty.
 *
 * The file holds every counted row: letters, calls, copied text, opened forms
 * and failed deliveries, each with its own plain "What happened". Drafts and
 * our own test sends are left out. The number of rows is therefore larger than
 * "Letters sent" by the calls, copies and failures in it.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = createAdminClient();
  const { data: campaign } = await admin.from('campaigns').select('id, slug, creator_id, org_user_id').eq('slug', slug).single();
  if (!campaign) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  if (!(await canActForCampaign(user.id, campaign))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  // The same rows the campaign page counts: this campaign plus its steps,
  // through the shared source. Drafts and our own test sends are not in it, and
  // it is read a page at a time, so a large campaign is never cut short.
  const links = await initiativeLinks(admin, campaign.id as string);
  const raw = await fetchMessageRows(admin, links.map((l) => l.id));
  if (!raw) return NextResponse.json({ error: 'Could not read the letters' }, { status: 500 });
  const period = periodFromSearchParams(request.nextUrl.searchParams);
  const messages = buildCountsIndex(links, filterByPeriod(raw, period)).initiativeRows(campaign.id as string)
    .filter(isMessageRow)
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));

  const sp = request.nextUrl.searchParams;
  const q = (sp.get('q') || '').trim().toLowerCase();
  const state = (sp.get('state') || '').trim().toUpperCase();
  const official = (sp.get('official') || '').trim().toLowerCase();
  const status = (sp.get('status') || '').trim().toLowerCase();

  const filtered = messages.filter((m) => {
    if (state && (m.advocate_state || '').toUpperCase() !== state) return false;
    if (official && (m.legislator_name || '').toLowerCase() !== official) return false;
    if (status && (m.delivery_status || '').toLowerCase() !== status) return false;
    if (q) {
      const hay = `${m.advocate_name ?? ''} ${m.advocate_city ?? ''} ${m.advocate_state ?? ''} ${m.legislator_name ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // The Letter column is filled only for people who were shown that the
  // organization can read their letter and did not opt out. Every other row
  // leaves it empty.
  const shared = await fetchSharedLetters(admin, links.map((l) => l.id), true);
  const headers = ['Date sent', 'Supporter name', 'Supporter city', 'Supporter state', 'Official', 'Official\'s party', 'Level of government', 'Chamber', 'How it was sent', 'What happened', 'Letter'];
  const rows = filtered.map((m) => [
    m.created_at ? new Date(m.created_at).toISOString().slice(0, 10) : '',
    m.advocate_name ?? '',
    m.advocate_city ?? '',
    m.advocate_state ?? '',
    m.legislator_name ?? '',
    m.legislator_party ?? '',
    officialLevelLabel(m.legislator_level),
    officialChamberLabel(m.legislator_chamber),
    m.delivery_method ? deliveryMethodLabel(m.delivery_method) : '',
    m.delivery_status ? deliveryStatusLabel(m.delivery_status) : '',
    shared.get(String(m.id)) ?? '',
  ]);

  return new NextResponse(toCSV(headers, rows), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug}-letters-${periodFileSuffix(period)}.csv"`,
    },
  });
}
