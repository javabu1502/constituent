import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { orgCampaignsFilter } from '@/lib/org-context';
import { fetchAllRowsIn } from '@/lib/paged';
import { countableRows, isLetterBucket, MESSAGE_COLUMNS, type MessageRow } from '@/lib/campaign-counts';
import { buildAdvocacyOverview, type NoteRow, type OverviewCampaign, type PositionRow, type RosterEntry } from '@/lib/advocacy-overview';
import { WHIP_LABELS, WHIP_POSITIONS, WHIP_STYLES } from '@/lib/whip';
import { AdvocacyOfficials } from '@/components/dashboard/AdvocacyOfficials';
import { getStateLegislators } from '@/lib/state-legislators';
import { getAllFederalLegislators } from '@/lib/legislators';

/**
 * Every legislator in the states the organization's campaigns are about:
 * the state legislature and that state's members of Congress. Lets the page
 * list people nobody has written yet. A roster that fails to load is left out.
 */
function rosterFor(campaigns: OverviewCampaign[]): RosterEntry[] {
  const states = [...new Set(campaigns.map((c) => (c.bill_state ?? '').toUpperCase()).filter((s) => /^[A-Z]{2}$/.test(s)))];
  if (states.length === 0) return [];
  const out: RosterEntry[] = [];
  for (const st of states) {
    try {
      for (const l of getStateLegislators(st)) {
        out.push({ id: l.id, name: l.name, party: l.party ?? null, chamber: l.chamber ?? null, level: 'state', state: st });
      }
    } catch {
      // Skip this state.
    }
  }
  try {
    for (const l of getAllFederalLegislators()) {
      const st = String((l as { state?: string }).state ?? '').toUpperCase();
      if (states.includes(st)) out.push({ id: l.id, name: l.name, party: l.party ?? null, chamber: l.chamber ?? null, level: 'federal', state: st });
    }
  } catch {
    // Skip Congress.
  }
  return out;
}

/**
 * Advocacy: the organization's work with officials across all its campaigns.
 * Every official its supporters wrote or its team counted or met, and the
 * vote count for each campaign that has one. Replaces the all-actions page
 * (Jared, 2026-12-08). Rendered by /dashboard/advocacy and the read-only
 * /demo/advocacy; access control is the page's job.
 */
export async function AdvocacyView({
  orgUserId,
  isDemo = false,
}: {
  orgUserId: string;
  isDemo?: boolean;
}) {
  const admin = createAdminClient();
  const { data: campaignRows } = await admin
    .from('campaigns')
    .select('id, slug, headline, bill_ref, bill_state, parent_campaign_id, campaign_type, outcome, status')
    .or(orgCampaignsFilter(orgUserId));
  const campaigns = ((campaignRows ?? []) as OverviewCampaign[]).filter((c) => !isDemo || (c.slug ?? '').startsWith('demo-'));
  const ids = campaigns.map((c) => c.id);
  const scoped = ids.length ? ids : ['00000000-0000-0000-0000-000000000000'];

  const [messages, positions, notes] = await Promise.all([
    ids.length
      ? fetchAllRowsIn<MessageRow>(ids, (slice, from, to) =>
          admin.from('messages').select(MESSAGE_COLUMNS).in('campaign_id', slice).order('id').range(from, to),
        )
      : Promise.resolve([] as MessageRow[]),
    fetchAllRowsIn<PositionRow>(scoped, (slice, from, to) =>
      admin
        .from('legislator_positions')
        .select('campaign_id, legislator_id, legislator_name, legislator_party, legislator_chamber, position, updated_at')
        .in('campaign_id', slice)
        .order('id')
        .range(from, to),
    ),
    fetchAllRowsIn<NoteRow>(scoped, (slice, from, to) =>
      admin
        .from('campaign_notes')
        .select('campaign_id, legislator_id, legislator_name, hours, created_at')
        .in('campaign_id', slice)
        .order('id')
        .range(from, to),
    ),
  ]);

  const failed = messages === null || positions === null || notes === null;
  const overview = failed
    ? null
    : buildAdvocacyOverview({
        campaigns,
        letters: countableRows(messages!, campaigns.map((c) => ({ id: c.id, slug: c.slug }))).filter((m) => isLetterBucket(m.bucket)),
        positions: positions!,
        notes: notes!,
        roster: rosterFor(campaigns),
      });

  const base = isDemo ? '/demo' : '/dashboard';

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Advocacy</h1>
      <p className="text-gray-600 dark:text-gray-400 mt-1 mb-6">
        Your work with officials across all your campaigns. Open a row to see that official on each campaign.
      </p>

      {!overview ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">We could not load this page just now. Try again in a minute.</p>
      ) : overview.officials.length === 0 ? (
        <div className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-6 text-sm text-gray-700 dark:text-gray-300">
          No officials yet. They appear here once supporters send letters, or once you record a position on a campaign&apos;s Vote count tab.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
            {([
              ['Officials', overview.totals.officials],
              ['Letters sent', overview.totals.letters],
              ['Meetings logged', overview.totals.meetings],
              ['Hours logged', Math.round(overview.totals.hours * 10) / 10],
            ] as const).map(([label, n]) => (
              <div key={label} className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-4">
                <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white tabular-nums">{n.toLocaleString()}</p>
              </div>
            ))}
          </div>

          {overview.voteCounts.length > 0 && (
            <section className="mb-8">
              <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Vote counts</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                Where the officials you have counted stand on each campaign. Open one to update it.
              </p>
              <ul className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 divide-y divide-gray-100 dark:divide-gray-700">
                {overview.voteCounts.map((c) => (
                  <li key={c.id} className="px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <Link href={`/campaign/${c.slug}/analytics?tab=whip`} className="text-sm font-medium text-gray-900 dark:text-white hover:underline">
                        {c.title}
                      </Link>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {c.counted.toLocaleString()} counted{c.closed ? ' · closed or decided' : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 sm:justify-end">
                      {WHIP_POSITIONS.filter((p) => c.tally[p] > 0).map((p) => (
                        <span key={p} className={`px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${WHIP_STYLES[p]}`}>
                          {c.tally[p]} {WHIP_LABELS[p]}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Officials</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              Everyone your supporters wrote, and everyone you counted or met. Position is your most recent read of them on any campaign. Filter by state, chamber, party or position.
            </p>
            <AdvocacyOfficials rows={overview.officials} recordHref={`${base}/legislator`} />
          </section>
        </>
      )}
    </div>
  );
}
