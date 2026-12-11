import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { orgCampaignsFilter } from '@/lib/org-context';
import { fetchAllRowsIn } from '@/lib/paged';
import { countableRows, isLetterBucket, MESSAGE_COLUMNS, type MessageRow } from '@/lib/campaign-counts';
import {
  collectTrackedBills,
  summarizeStatus,
  trackedBillStatus,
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

  const bills = collectTrackedBills(campaigns, letters);
  const today = new Date().toISOString().slice(0, 10);
  const withStatus: Array<{ bill: TrackedBill; summary: BillSummary }> = await Promise.all(
    bills.map(async (bill) => ({ bill, summary: summarizeStatus(await trackedBillStatus(admin, bill), today) })),
  );
  // Bills that moved most recently first; bills with no record last.
  withStatus.sort((a, b) => (b.summary.latest?.date ?? '').localeCompare(a.summary.latest?.date ?? ''));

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
              <ul className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 divide-y divide-gray-100 dark:divide-gray-700">
                {changed.flatMap(({ bill, summary }) =>
                  summary.recent.map((a, i) => (
                    <li key={`${bill.key}-${i}`} className="px-4 py-3 text-sm">
                      <span className="font-medium text-gray-900 dark:text-white">{billName(bill)}</span>
                      <span className="text-gray-500 dark:text-gray-400"> · {formatDate(a.date)}</span>
                      <p className="text-gray-700 dark:text-gray-300 mt-0.5">{a.description}</p>
                    </li>
                  )),
                )}
              </ul>
            </section>
          )}

          <section>
            <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">All bills</h2>
            <ul className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 divide-y divide-gray-100 dark:divide-gray-700">
              {withStatus.map(({ bill, summary }) => (
                <li key={bill.key} className="px-4 py-4">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white">
                      {billName(bill)}
                      {bill.title && <span className="font-normal text-gray-600 dark:text-gray-400">: {bill.title}</span>}
                    </p>
                    <span className={`shrink-0 text-xs font-medium px-2 py-0.5 rounded-full ${summary.found ? 'bg-purple-50 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'}`}>
                      {summary.stage}
                    </span>
                  </div>
                  {summary.latest ? (
                    <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">
                      <span className="text-gray-500 dark:text-gray-400">Latest, {formatDate(summary.latest.date)}:</span> {summary.latest.description}
                    </p>
                  ) : (
                    <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                      No legislative record was found for this bill number in the current session.
                    </p>
                  )}
                  {summary.next && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{summary.next}</p>}
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {bill.campaigns.map((c) => (
                      <li key={c.id}>
                        <Link href={campaignHref(c.slug)} className="inline-block text-xs rounded-lg border border-rule dark:border-gray-700 px-2 py-1 text-gray-700 dark:text-gray-300 hover:bg-purple-50 dark:hover:bg-purple-900/20">
                          {c.headline} · {c.letters.toLocaleString()} {c.letters === 1 ? 'letter' : 'letters'}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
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
