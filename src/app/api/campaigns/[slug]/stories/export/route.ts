import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { toCSV } from '@/lib/csv';
import { usageLabels } from '@/lib/story-usage';
import { findSenators } from '@/lib/legislators';
import { US_STATES } from '@/lib/constants';
import { initiativeCampaignIds } from '@/lib/campaign-counts';
import { withOptionalColumns, STORY_EXTRA_COLUMNS } from '@/lib/optional-columns';

interface StoryExportRow {
  created_at: string | null;
  attribution_level: string;
  storyteller_name: string | null;
  city: string | null;
  state: string | null;
  storyteller_email: string | null;
  title: string | null;
  summary?: string | null;
  pull_quote?: string | null;
  body: string | null;
  body_en: string | null;
  consent_usage_snapshot: unknown;
  shared_reps: unknown;
}
import { filterByPeriod, periodFileSuffix, periodFromSearchParams } from '@/lib/report-period';
import { dbErr } from '@/lib/safe-log';

/** Normalize "NV" / "Nevada" (any case) to a two-letter code. */
function stateCodeOf(raw: string | null): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  const match = US_STATES.find((s) => s.name.toLowerCase() === t.toLowerCase());
  return match?.code ?? null;
}

/**
 * GET /api/campaigns/[slug]/stories/export
 * Download active stories as CSV: a story action's own, or every story collected by
 * all the actions of a top-level campaign. Campaign owner
 * only. Anonymous stories are stored without identity, so their Name / City /
 * State / Contact cells come out blank automatically.
 *
 * Optional query params mirror the analytics story browser's filters, so
 * "Download CSV (filtered)" exports exactly what's on screen:
 *   q           free-text match on name/title/body/city/state/email/officials
 *   state       two-letter state code
 *   city        exact city (case-insensitive)
 *   attribution named | first_name_only | anonymous
 *   use         raw granted-use value (e.g. shared_with_media)
 *   official    official name (from shared reps, or senators inferred by state)
 *   from, to    YYYY-MM-DD, inclusive, in US Pacific days (see report-period.ts).
 *               Anything invalid means all time. The file name carries the period.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: campaign, error: campaignError } = await admin
    .from('campaigns')
    .select('id, slug, creator_id, org_user_id, campaign_type, parent_campaign_id')
    .eq('slug', slug)
    .single();

  if (campaignError || !campaign) {
    return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  }
  if (!(await canActForCampaign(user.id, campaign))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // A top-level campaign covers the stories collected by all of its actions,
  // its own included. An action covers only its own.
  const storyCampaignIds = campaign.parent_campaign_id ? null : await initiativeCampaignIds(admin, campaign.id as string);

  // The summary and quote columns arrive with a migration; read without them
  // until it has run.
  const { data: storyData, error: storiesError } = await withOptionalColumns((withExtra) => {
    const base = admin
      .from('stories')
      .select(`created_at, attribution_level, storyteller_name, city, state, storyteller_email, title, body, body_en, consent_usage_snapshot, shared_reps${withExtra ? ', ' + STORY_EXTRA_COLUMNS : ''}`);
    return (storyCampaignIds ? base.in('campaign_id', storyCampaignIds) : base.eq('campaign_id', campaign.id))
      .eq('status', 'active')
      .order('created_at', { ascending: false });
  });
  const stories = storyData as unknown as StoryExportRow[] | null;

  if (storiesError) {
    console.error('[stories/export] query error:', dbErr(storiesError));
    return NextResponse.json({ error: 'Failed to load stories' }, { status: 500 });
  }

  const sp = request.nextUrl.searchParams;
  const q = (sp.get('q') || '').trim().toLowerCase();
  const stateFilter = (sp.get('state') || '').trim().toUpperCase();
  const cityFilter = (sp.get('city') || '').trim().toLowerCase();
  const attributionFilter = (sp.get('attribution') || '').trim();
  const useFilter = (sp.get('use') || '').trim();
  const officialFilter = (sp.get('official') || '').trim();

  // Same officials logic as the analytics page: exact shared reps when the
  // storyteller consented at submit time, else senators inferred from state.
  const senatorCache = new Map<string, string[]>();
  const senatorsFor = (code: string): string[] => {
    let cached = senatorCache.get(code);
    if (!cached) {
      try {
        cached = findSenators(code).map((o) => o.name);
      } catch {
        cached = [];
      }
      senatorCache.set(code, cached);
    }
    return cached;
  };

  const period = periodFromSearchParams(sp);
  const filtered = filterByPeriod(stories ?? [], period).filter((s) => {
    const isAnon = s.attribution_level === 'anonymous';
    const snapshot = (s.consent_usage_snapshot ?? {}) as { granted_uses?: string[] };
    const grantedValues = snapshot.granted_uses ?? [];
    const shared = s.shared_reps as Array<{ name?: string }> | null;
    const officials =
      Array.isArray(shared) && shared.length > 0
        ? shared.map((r) => r?.name).filter((n): n is string => typeof n === 'string' && !!n)
        : (() => {
            const code = stateCodeOf(isAnon ? null : s.state ?? null);
            return code ? senatorsFor(code) : [];
          })();

    if (stateFilter && stateCodeOf(isAnon ? null : s.state ?? null) !== stateFilter) return false;
    if (cityFilter && (isAnon ? '' : (s.city ?? '').trim().toLowerCase()) !== cityFilter) return false;
    if (attributionFilter && s.attribution_level !== attributionFilter) return false;
    if (useFilter && !grantedValues.includes(useFilter)) return false;
    if (officialFilter && !officials.includes(officialFilter)) return false;
    if (q) {
      // Search the FULL text, including a row whose text is withheld from the
      // file. Blanking the haystack dropped those rows from a filtered export
      // altogether, which contradicts the rule below: a restricted row stays
      // in the export, it just travels without its text. The organization can
      // read the story on screen, so a search that matches it on screen has
      // to match it here too.
      const haystack = [
        isAnon ? '' : s.storyteller_name ?? '',
        s.title ?? '',
        s.body ?? '',
        s.body_en ?? '',
        s.summary ?? '',
        s.pull_quote ?? '',
        isAnon ? '' : s.city ?? '',
        isAnon ? '' : s.state ?? '',
        isAnon ? '' : s.storyteller_email ?? '',
        ...officials,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  // A storyteller who grants no use at all has told us the campaign may read
  // their story but not use it elsewhere, and a file is the thing that
  // travels. Those rows stay in the export so the organization can see the
  // story exists and why it is restricted, but NOTHING that identifies the
  // storyteller or carries their words leaves the dashboard in a spreadsheet.
  //
  // That means the identifying columns go too, not just the text. Withholding
  // the body while still emitting the name, city, state, contact email and
  // the nine officials the story was shared with hands over the person and
  // the fact that they told this campaign a story, which is the part they
  // declined to let travel.
  const headers = ['Date shared', 'How to credit them', 'Name', 'City', 'State', 'Email', 'Their officials', 'Story title', 'Summary', 'Quote', 'Story', 'Story in English', 'What the storyteller allowed', 'Can you use it'];
  const rows = filtered.map((s) => {
    const isAnon = s.attribution_level === 'anonymous';
    const snapshot = (s.consent_usage_snapshot ?? {}) as { granted_uses?: string[] };
    const granted = snapshot.granted_uses ?? [];
    const uses = usageLabels(granted).join('; ');
    const restricted = granted.length === 0;
    const shared = s.shared_reps as Array<{ name?: string; title?: string | null }> | null;
    const reps =
      !isAnon && Array.isArray(shared)
        ? shared
            .filter((r) => typeof r?.name === 'string' && r.name)
            .map((r) => (r.title ? `${r.name} (${r.title})` : r.name))
            .join('; ')
        : '';
    // Identity is emitted only for a row that is neither anonymous nor
    // consent-restricted.
    const withholdIdentity = isAnon || restricted;
    return [
      s.created_at ? new Date(s.created_at).toISOString().slice(0, 10) : '',
      s.attribution_level,
      // Safety net: never emit identity for anonymous rows even if columns held data.
      withholdIdentity ? '' : s.storyteller_name ?? '',
      withholdIdentity ? '' : s.city ?? '',
      withholdIdentity ? '' : s.state ?? '',
      withholdIdentity ? '' : s.storyteller_email ?? '',
      restricted ? '' : reps,
      restricted ? '' : s.title ?? '',
      restricted ? '' : s.summary ?? '',
      restricted ? '' : s.pull_quote ?? '',
      restricted ? 'Withheld. This storyteller granted no uses.' : s.body ?? '',
      restricted ? '' : s.body_en ?? '',
      restricted ? 'None' : uses,
      restricted ? 'No. Read only.' : 'Yes, for the uses listed',
    ];
  });

  const csv = toCSV(headers, rows);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug}-stories-${periodFileSuffix(period)}.csv"`,
    },
  });
}
