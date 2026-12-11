import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { orgCampaignsFilter } from '@/lib/org-context';
import { fetchAllRowsIn } from '@/lib/paged';
import { countableRows, isLetterBucket, MESSAGE_COLUMNS, type MessageRow } from '@/lib/campaign-counts';
import { WHIP_LABELS, WHIP_POSITIONS } from '@/lib/whip';
import {
  collectTrackedBills,
  summarizeStatus,
  trackedBillStatus,
  tallyBillWhips,
  type BillPosition,
  type BillSummary,
  type TrackedBill,
  type TrackerCampaign,
} from '@/lib/bill-tracker';

/**
 * Bills: every bill the organization's campaigns are about, where each one
 * stands, and what changed this week. Rendered by /dashboard/bills and the
 * read-only /demo/bills; access control is the page's job.
 *
 * Not linked from the navigation yet (built 2026-12-11, held until the
 * owner decides to launch it).
 */
/** Stages where the bill is done, one way or the other. */
const FINISHED = new Set(['Law', 'Vetoed', 'Stopped']);

export async function BillsView({ orgUserId, isDemo = false }: { orgUserId: string; isDemo?: boolean }) {
  const admin = createAdminClient();
  const { data: rows } = await admin
    .from('campaigns')
    .select('id, slug, headline, bill_level, bill_state, bill_ref, bill_title, bill_congress, bill_type, bill_number, parent_campaign_id')
    .or(orgCampaignsFilter(orgUserId));
  const campaigns = ((rows ?? []) as TrackerCampaign[]).filter((c) => !isDemo || (c.slug ?? '').startsWith('demo-'));
  const ids = campaigns.map((c) => c.id);

  const messages = ids.length
    ? await fetchAllRowsIn<MessageRow>(ids, (slice, from, to) =>
        admin.from('messages').select(MESSAGE_COLUMNS).in('campaign_id', slice).order('id').range(from, to),
      )
    : [];
  const letters = new Map<string, number>();
  if (messages) {
    for (const m of countableRows(messages, campaigns.map((c) => ({ id: c.id, slug: c.slug }))).filter((r) => isLetterBucket(r.bucket))) {
      letters.set(m.campaign_id, (letters.get(m.campaign_id) ?? 0) + 1);
    }
  }

  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  const bills = collectTrackedBills(campaigns, letters);
  const positions = ids.length
    ? await fetchAllRowsIn<BillPosition>(ids, (slice, from, to) =>
        admin.from('legislator_positions').select('campaign_id, legislator_id, position, updated_at').in('campaign_id', slice).order('id').range(from, to),
      )
    : [];
  const whips = tallyBillWhips(bills, positions ?? []);
  const today = new Date().toISOString().slice(0, 10);
  const withStatus: Array<{ bill: TrackedBill; summary: BillSummary }> = await Promise.all(
    bills.map(async (bill) => ({ bill, summary: summarizeStatus(await trackedBillStatus(admin, bill), today) })),
  );
  // Live bills first, then finished ones, then bills with no record; newest action first within each.
  const group = (x: BillSummary) => (!x.found ? 2 : FINISHED.has(x.stage) ? 1 : 0);
  withStatus.sort((a, b) => group(a.summary) - group(b.summary) || (b.summary.latest?.date ?? '').localeCompare(a.summary.latest?.date ?? ''));

  const changed = withStatus.filter((x) => x.summary.recent.length > 0);
  const campaignHref = (slug: string) => (isDemo ? `/campaign/${slug}` : `/campaign/${slug}/analytics`);
  const billName = (b: TrackedBill) => (b.level === 'state' ? `${b.state} ${b.ref}` : b.ref);

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Bills</h1>
      <p className="text-gray-600 dark:text-gray-400 mt-1 mb-6">
        Every bill your campaigns are about, where it stands, and what changed this week.
      </p>

      {withStatus.length === 0 ? (
        <div className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-6 text-sm text-gray-700 dark:text-gray-300">
          No bills yet. A bill appears here once one of your campaigns is about it.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-8">
            {([
              ['Bills followed', withStatus.length],
              ['Changed this week', changed.length],
              ['In committee', withStatus.filter((x) => x.summary.stage === 'In committee').length],
              ['Passed or law', withStatus.filter((x) => x.summary.stage === 'Passed' || x.summary.stage === 'Law').length],
              ['Stopped', withStatus.filter((x) => x.summary.stage === 'Stopped' || x.summary.stage === 'Vetoed').length],
            ] as const).map(([label, n]) => (
              <div key={label} className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-4">
                <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white tabular-nums">{n.toLocaleString()}</p>
              </div>
            ))}
          </div>

          {changed.length > 0 && (
            <section className="mb-8">
              <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">Changed this week</h2>
              <div className="overflow-x-auto rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-rule dark:border-gray-700">
                      <th scope="col" className="px-4 py-2.5 font-medium">Bill</th>
                      <th scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">Date</th>
                      <th scope="col" className="px-4 py-2.5 font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                    {changed.flatMap(({ bill, summary }) =>
                      summary.recent.map((a, i) => (
                        <tr key={`${bill.key}-${i}`} className="align-top">
                          <td className="px-4 py-3 font-semibold text-gray-900 dark:text-white whitespace-nowrap">{billName(bill)}</td>
                          <td className="px-4 py-3 whitespace-nowrap text-gray-600 dark:text-gray-400 tabular-nums">{formatDate(a.date)}</td>
                          <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{a.description}</td>
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section>
            <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">All bills</h2>
            <div className="overflow-x-auto rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-rule dark:border-gray-700">
                    <th scope="col" className="px-4 py-2.5 font-medium">Bill</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Stage</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Latest action</th>
                    <th scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">Vote count</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Campaigns</th>
                    <th scope="col" className="px-4 py-2.5 font-medium text-right">Letters</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {withStatus.map(({ bill, summary }) => {
                    const letterTotal = bill.campaigns.reduce((n, c) => n + c.letters, 0);
                    return (
                      <tr key={bill.key} className="align-top">
                        <td className="px-4 py-3 min-w-[11rem]">
                          <p className="font-semibold text-gray-900 dark:text-white whitespace-nowrap">{billName(bill)}</p>
                          {bill.title && <p className="text-xs text-gray-500 dark:text-gray-400">{bill.title}</p>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span title={summary.next ?? undefined} className={`text-xs font-medium px-2 py-0.5 rounded-full ${summary.found && !FINISHED.has(summary.stage) ? 'bg-purple-50 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
                            {summary.stage}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-gray-700 dark:text-gray-300 min-w-[14rem]">
                          <p className="line-clamp-2">{summary.latest?.description ?? 'No record found in the current session.'}</p>
                          {summary.latest && <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums mt-0.5">{formatDate(summary.latest.date)}</p>}
                        </td>
                        <td className="px-4 py-3 min-w-[9rem]">
                          <WhipCell whip={whips.get(bill.key)} href={isDemo ? null : `/campaign/${(bill.campaigns.find((c) => !campaignById.get(c.id)?.parent_campaign_id) ?? bill.campaigns[0]).slug}/analytics?tab=whip`} />
                        </td>
                        <td className="px-4 py-3">
                          <details>
                            <summary className="cursor-pointer whitespace-nowrap text-gray-700 dark:text-gray-300 hover:underline">
                              {bill.campaigns.length} {bill.campaigns.length === 1 ? 'campaign' : 'campaigns'}
                            </summary>
                            <ul className="mt-2 space-y-1">
                              {bill.campaigns.map((c) => (
                                <li key={c.id} className="text-xs">
                                  <Link href={campaignHref(c.slug)} className="text-purple-700 dark:text-purple-300 hover:underline">{c.headline}</Link>
                                  <span className="text-gray-500 dark:text-gray-400"> · {c.letters.toLocaleString()}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-gray-900 dark:text-white">{letterTotal.toLocaleString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <p className="text-xs text-gray-500 dark:text-gray-400 mt-6">
        Bill status from{' '}
        <a href="https://openstates.org" target="_blank" rel="noopener noreferrer" className="underline">Open States</a>{' '}
        and{' '}
        <a href="https://www.congress.gov" target="_blank" rel="noopener noreferrer" className="underline">Congress.gov</a>.
        Updated when you open this page, no more often than every 12 hours.
      </p>
    </div>
  );
}

function formatDate(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const WHIP_BAR: Record<(typeof WHIP_POSITIONS)[number], string> = {
  yes: 'bg-emerald-500',
  leaning_yes: 'bg-teal-300',
  uncommitted: 'bg-gray-300 dark:bg-gray-500',
  leaning_no: 'bg-orange-300',
  no: 'bg-rose-500',
};

/** "12 with you of 30 counted" over a bar split by position, or a dash when nobody is counted yet. */
function WhipCell({ whip, href }: { whip: ReturnType<typeof tallyBillWhips> extends Map<string, infer W> ? W | undefined : never; href: string | null }) {
  if (!whip || whip.counted === 0) return <span className="text-gray-400 dark:text-gray-500">Not counted</span>;
  const label = WHIP_POSITIONS.filter((p) => whip.tally[p] > 0).map((p) => `${WHIP_LABELS[p]} ${whip.tally[p]}`).join(', ');
  const body = (
    <>
      <span className="whitespace-nowrap text-gray-900 dark:text-white tabular-nums">
        {whip.withYou} <span className="text-gray-500 dark:text-gray-400">with you of {whip.counted}</span>
      </span>
      <span className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" title={label} aria-label={label}>
        {WHIP_POSITIONS.map((p) => (whip.tally[p] > 0 ? <span key={p} className={WHIP_BAR[p]} style={{ width: `${(whip.tally[p] / whip.counted) * 100}%` }} /> : null))}
      </span>
    </>
  );
  return href ? <Link href={href} className="block hover:underline">{body}</Link> : <span className="block">{body}</span>;
}
