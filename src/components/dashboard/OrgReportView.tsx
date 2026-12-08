import { Fragment } from 'react';
import { outcomeMatchesPosition, ownBillOutcomes } from '@/lib/action-bill';
import { getCountsIndex, lettersBreakdownLine } from '@/lib/campaign-counts';
import { orgCampaignsFilter } from '@/lib/org-context';
import { fetchAllRowsIn } from '@/lib/paged';
import { titleWithBill } from '@/lib/bill-title';
import { outcomeLabel } from '@/lib/campaign-phase';
import Link from 'next/link';
import { createAdminClient } from '@/lib/supabase';
import { PrintReportButton } from '@/components/campaign/PrintReportButton';
import { counted } from '@/lib/plural';
import { HowWeCount } from '@/components/campaign/HowWeCount';
import { ReportPeriodControl } from '@/components/campaign/ReportPeriodControl';
import { ALL_TIME, createdLine, filterByPeriod, formatReportDay, isAllTime, pacificDay, periodLine, type ReportPeriod } from '@/lib/report-period';
import { emptyWhipTally, isSupportive, type WhipPosition } from '@/lib/whip';

/**
 * The org-wide funder report — every campaign, one narrative: the record,
 * the grassroots reach, the direct advocacy (touchpoints + lobbying hours +
 * whip standing), per-campaign outcomes. Print-to-PDF for the grant renewal.
 * Rendered by the authenticated /dashboard/report page and the public
 * read-only /demo/report page; access control is the page's job.
 */

const OUTCOME_LABELS: Record<string, string> = {
  passed: 'Passed', failed: 'Failed', died_committee: 'Died in committee', vetoed: 'Vetoed', withdrawn: 'Withdrawn',
};

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-xl border border-rule dark:border-gray-700 p-4 print:border-gray-300">
      <p className="text-xs text-gray-500 dark:text-gray-400">{label}</p>
      <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">{value}</p>
      {sub && <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">{sub}</p>}
    </div>
  );
}

export async function OrgReportView({
  orgUserId,
  fallbackOrgName,
  backHref = '/dashboard',
  period = ALL_TIME,
}: {
  orgUserId: string;
  fallbackOrgName: string | null;
  backHref?: string;
  period?: ReportPeriod;
}) {
  const now = Date.now();
  const limited = !isAllTime(period);
  const admin = createAdminClient();

  const { data: campaigns } = await admin
    .from('campaigns')
    .select('id, slug, headline, bill_ref, bill_level, bill_state, bill_title, outcome_note, direction, outcome, action_count, story_count, parent_campaign_id, campaign_type, org_name, created_at')
    .or(orgCampaignsFilter(orgUserId))
    .order('created_at', { ascending: true });
  const all = campaigns ?? [];
  const topLevel = all.filter((c) => !c.parent_campaign_id && c.campaign_type !== 'storytelling');
  const storytelling = all.filter((c) => !c.parent_campaign_id && c.campaign_type === 'storytelling');
  const allIds = all.map((c) => c.id as string);
  const topOf = new Map(all.map((c) => [c.id as string, (c.parent_campaign_id as string | null) ?? (c.id as string)]));

  // Every read below can pass 1,000 rows on a large organization, and a
  // single select stops there without saying so, so each is paged.
  const pageOf = async <T,>(table: string, columns: string, extra?: (q: any) => any): Promise<T[]> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (allIds.length === 0) return [];
    const rows = await fetchAllRowsIn<T>(allIds, (slice, from, to) => {
      let q = admin.from(table).select(`id, ${columns}`).in('campaign_id', slice);
      if (extra) q = extra(q);
      return q.order('id').range(from, to);
    });
    // A report with a section silently left out is worse than an error.
    if (!rows) throw new Error(`Could not read ${table} for this report.`);
    return rows;
  };
  const [noteRows, posRows, stakeRows, storyRows] = await Promise.all([
    pageOf<{ campaign_id: string; hours: number | null }>('campaign_notes', 'campaign_id, hours'),
    pageOf<{ campaign_id: string; position: string }>('legislator_positions', 'campaign_id, position'),
    pageOf<{ campaign_id: string; side: string }>('campaign_stakeholders', 'campaign_id, side'),
    pageOf<Record<string, unknown>>('stories', 'campaign_id, attribution_level, consent_usage_snapshot, state, language, storyteller_email, created_at', (q) => q.eq('status', 'active')),
  ]);

  // A storytelling organization's portfolio is its stories. Counting only
  // bill campaigns meant the one customer who ran a bilingual storytelling
  // campaign opened their funder report and read "0 campaigns" with zeros
  // across every tile, with their eight stories listed in two lines at the
  // bottom. These are the figures that describe that work.
  const stories = filterByPeriod(storyRows as Array<{
    created_at?: string | null;
    campaign_id?: string | null;
    attribution_level?: string | null;
    consent_usage_snapshot?: { granted_uses?: string[] } | null;
    state?: string | null;
    language?: string | null;
    storyteller_email?: string | null;
  }>, period);
  const grantedOf = (s: { consent_usage_snapshot?: { granted_uses?: string[] } | null }) =>
    s.consent_usage_snapshot?.granted_uses ?? [];
  // Real rows per initiative, so the per-campaign line and the totals above
  // it come from the same place. Rolled up to the parent the way messages and
  // meetings are, or a story collected on a step would not appear at all.
  const storiesByCampaign = new Map<string, number>();
  for (const st of stories) {
    const cid = st.campaign_id ?? '';
    if (!cid) continue;
    const top = topOf.get(cid) ?? cid;
    storiesByCampaign.set(top, (storiesByCampaign.get(top) ?? 0) + 1);
  }
  const storyStats = {
    total: stories.length,
    named: stories.filter((s) => s.attribution_level === 'named').length,
    firstNameOnly: stories.filter((s) => s.attribution_level === 'first_name_only').length,
    anonymous: stories.filter((s) => s.attribution_level === 'anonymous').length,
    quotableInReports: stories.filter((s) => grantedOf(s).includes('included_in_reports')).length,
    shareableWithOfficials: stories.filter((s) => grantedOf(s).includes('shared_with_legislators')).length,
    pressReady: stories.filter((s) => grantedOf(s).includes('shared_with_media')).length,
    openToFollowUp: stories.filter((s) => grantedOf(s).includes('contact_me_followup') && !!s.storyteller_email).length,
    // Every story that HAS a state counts, anonymous included. An anonymous
    // story is unattributed, not placeless, and many carry one. Excluding
    // them here disagreed with report.ts, which counts them, so the same
    // organization saw two different reach figures. A state is not
    // identifying on its own; the row carries no name either way.
    states: new Set(stories.map((s) => s.state).filter(Boolean)).size,
    languages: new Set(stories.map((s) => s.language || 'en')).size,
  };

  const meetingsByTop = new Map<string, number>();
  const hoursByTop = new Map<string, number>();
  for (const n of noteRows) {
    const top = topOf.get(n.campaign_id as string) ?? (n.campaign_id as string);
    meetingsByTop.set(top, (meetingsByTop.get(top) || 0) + 1);
    hoursByTop.set(top, (hoursByTop.get(top) || 0) + (Number(n.hours) || 0));
  }
  const whip = emptyWhipTally();
  let supportiveRelationships = 0;
  for (const p of posRows) {
    if ((p.position as string) in whip) whip[p.position as WhipPosition] += 1;
    if (isSupportive(p.position as string)) supportiveRelationships += 1;
  }
  const supporterOrgs = stakeRows.filter((s) => s.side === 'support').length;
  const opponentOrgs = stakeRows.filter((s) => s.side === 'oppose').length;

  let wins = 0;
  let losses = 0;
  let ongoing = 0;
  // A campaign about more than one bill has more than one outcome. Each
  // distinct bill an action holds for itself counts once, besides the
  // campaign's own.
  const ownBillsOf = new Map(
    topLevel.map((c) => [c.id as string, ownBillOutcomes(c as never, all.filter((k) => k.parent_campaign_id === c.id) as never[])]),
  );
  for (const c of topLevel) {
    // Only a campaign about a bill has an outcome to wait for. A story
    // collection or a general ask with no bill was counted as "no outcome
    // recorded", which read as something left undone.
    if (!c.outcome) { if (c.bill_ref) ongoing += 1; } else {
      const met = c.direction === 'oppose' ? c.outcome !== 'passed' : c.outcome === 'passed';
      if (met) wins += 1; else losses += 1;
    }
    for (const b of ownBillsOf.get(c.id as string) ?? []) {
      if (!b.result) { ongoing += 1; continue; }
      // An action that takes no position on its bill is neither a win nor a loss.
      if (!b.direction) continue;
      if (outcomeMatchesPosition(b.result, b.direction)) wins += 1; else losses += 1;
    }
  }
  // People, letters, officials, and every part of the delivery line come from
  // one source, so the per-campaign rows and the totals cannot disagree.
  // People are counted once across every campaign. If the rows cannot be read
  // the report says so rather than printing zeros or a stored counter.
  const counts = await getCountsIndex(
    admin,
    all.map((c) => ({ id: c.id as string, slug: c.slug as string, parent_campaign_id: (c.parent_campaign_id as string | null) ?? null })),
    period,
  );
  if (!counts) throw new Error('Could not read the letters for this report.');
  const portfolio = counts.portfolio;
  const totalMeetings = noteRows.length;
  const totalHours = Math.round(noteRows.reduce((n, r) => n + (Number(r.hours) || 0), 0) * 4) / 4;
  // A caller-supplied name wins, so the demo cannot borrow a real
  // organization's name out of a seeded row.
  const orgName = fallbackOrgName || (all.find((c) => c.org_name)?.org_name as string) || 'Your organization';
  const campaignWord = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const portfolioLabel = [
    topLevel.length ? campaignWord(topLevel.length, 'campaign') : null,
    storytelling.length ? campaignWord(storytelling.length, 'story collection') : null,
  ].filter(Boolean).join(' · ') || 'No campaigns yet';
  // An organization that only collects stories has no bills to win or lose,
  // so the record and the legislative tiles would be five zeros.
  const hasLegislative = topLevel.length > 0;
  // Signatures are shown when the organization has a sign-on letter, as a
  // campaign or as an action, or has any signature to count.
  const hasSignatures = portfolio.signatures > 0 || all.some((c) => c.campaign_type === 'signon');
  // A column is shown only when some campaign has a number to put in it.
  const showStoriesCol = portfolio.stories > 0;
  const showSignaturesCol = portfolio.signatures > 0;
  const today = pacificDay(now);
  const WHOLE = 'These figures are for the whole campaigns. They do not change with the period.';

  return (
    <div className="report-print max-w-4xl mx-auto px-4 py-8 print:py-0 print:max-w-none">
      <div className="flex items-center justify-between gap-3 mb-6 no-print">
        <Link href={backHref} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">&larr; Campaigns</Link>
        <PrintReportButton />
      </div>

      <ReportPeriodControl period={period} today={today} />

      <div className="bg-surface dark:bg-gray-800 print:bg-white rounded-xl border border-rule dark:border-gray-700 print:border-0 print:shadow-none p-8 print:p-0 space-y-8 text-gray-900 dark:text-white print:text-black">
        <div className="border-b border-rule dark:border-gray-700 pb-5">
          <p className="text-sm font-semibold text-purple-700 dark:text-purple-400">{orgName}</p>
          <h1 className="text-2xl font-bold mt-1">Report</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
            {portfolioLabel}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{periodLine(period, now)}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">{createdLine(now)}</p>
        </div>

        {/* The record */}
        {hasLegislative && (
        <section>
          <h2 className="text-base font-semibold mb-1">How the bills ended</h2>
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">Outcomes show how each bill ended. Many things affect a bill, and this report does not measure them.</p>
          {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 -mt-2 mb-3">{WHOLE}</p>}
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Ended as the organization asked" value={wins} sub="bills it supported that passed, and bills it opposed that did not" />
            <Stat label="Did not" value={losses} />
            <Stat label="Still open" value={ongoing} sub="bills with no outcome recorded yet" />
          </div>
        </section>
        )}

        {/* Grassroots + direct advocacy */}
        {hasLegislative && (
        <section>
          <h2 className="text-base font-semibold mb-3">Activity</h2>
          {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 -mt-2 mb-3">People and letters are counted in the period. The three figures after them are recorded by {orgName} for the whole campaigns.</p>}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Stat label="People who took part" value={portfolio.participants.toLocaleString()} sub="Each person is counted once, even if they took part in several campaigns." />
            <Stat
              label="Letters sent"
              value={portfolio.messages.toLocaleString()}
              sub={[`${counted(portfolio.officials, 'official')} written to.`, lettersBreakdownLine(portfolio)].filter(Boolean).join(' ')}
            />
            {hasSignatures && <Stat label="Signatures" value={portfolio.signatures.toLocaleString()} sub="On sign-on letters. A person who signed and wrote a letter is counted once as a person." />}
            <Stat label="Meetings and conversations recorded" value={totalMeetings.toLocaleString()} sub={totalHours > 0 ? `${counted(totalHours, 'hour')} recorded` : undefined} />
            <Stat label="Yes and leaning-yes positions recorded" value={supportiveRelationships.toLocaleString()} sub={`${whip.yes} yes · ${whip.leaning_yes} leaning yes, across all bills. One official can be counted on several bills. These are the organization's own notes.`} />
            <Stat label="Supporting organizations listed" value={supporterOrgs.toLocaleString()} sub={`${counted(opponentOrgs, 'opposing organization')} listed. An organization listed on several campaigns is counted each time.`} />
          </div>
        </section>
        )}

        {/* Story collection — the qualitative arm of the portfolio.
            Gated on the stories themselves. Gating on a storytelling campaign
            hid stories collected through an advocacy campaign: those rows
            were counted into the figures above and then never shown. */}
        {(storyStats.total > 0 || storytelling.length > 0) && (
          <section>
            <h2 className="text-base font-semibold mb-3">Stories collected</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
              <Stat
                label="Stories shared"
                value={storyStats.total.toLocaleString()}
                sub={storyStats.languages > 1 ? `in ${storyStats.languages} languages` : undefined}
              />
              <Stat
                label="Stories with a full name"
                value={storyStats.named.toLocaleString()}
                sub={`${storyStats.firstNameOnly} first name only · ${storyStats.anonymous} anonymous`}
              />
              <Stat
                label="Can be quoted in reports"
                value={storyStats.quotableInReports.toLocaleString()}
                sub="storytellers who allowed this use"
              />
              <Stat
                label="Can be shared with officials"
                value={storyStats.shareableWithOfficials.toLocaleString()}
              />
              <Stat label="Can be shared with the press" value={storyStats.pressReady.toLocaleString()} />
              <Stat
                label="Agreed to be contacted"
                value={storyStats.openToFollowUp.toLocaleString()}
                sub="and gave an email address"
              />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              Each count shows how many storytellers gave that permission. The organization can read every story. It can quote only the ones whose storyteller allowed it.
            </p>
            <div className="space-y-1.5">
              {storytelling.map((c) => (
                <div key={c.id as string} className="flex items-center justify-between gap-3 text-sm border-b border-gray-100 dark:border-gray-700 pb-1.5">
                  <span className="font-medium min-w-0">{c.headline}</span>
                  <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                    {/* Live rows, not `campaigns.story_count`. The two
                        disagreed in the same block of the same page: one
                        campaign read 3 against 1 real story, because the
                        counter was bumped before the insert was confirmed. */}
                    {counted(storiesByCampaign.get(c.id as string) ?? 0, 'story', 'stories')} collected
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Per-campaign table */}
        {hasLegislative && (
        <section>
          <h2 className="text-base font-semibold mb-3">Campaign by campaign</h2>
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3 no-print">Open a campaign to see its own report.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500 dark:text-gray-400 border-b border-rule dark:border-gray-700">
                  <th className="py-2 pr-3 font-semibold">Campaign</th>
                  <th className="py-2 px-2 font-semibold text-right">People</th>
                  <th className="py-2 px-2 font-semibold text-right">Letters</th>
                  {showStoriesCol && <th className="py-2 px-2 font-semibold text-right">Stories</th>}
                  {showSignaturesCol && <th className="py-2 px-2 font-semibold text-right">Signatures</th>}
                  <th className="py-2 px-2 font-semibold text-right">Meetings</th>
                  <th className="py-2 pl-2 font-semibold">Outcome</th>
                </tr>
              </thead>
              <tbody>
                {topLevel.map((c) => {
                  const met = c.outcome ? (c.direction === 'oppose' ? c.outcome !== 'passed' : c.outcome === 'passed') : null;
                  const n = counts.initiative(c.id as string);
                  const num = 'py-2 px-2 text-right tabular-nums text-gray-700 dark:text-gray-300';
                  return (
                    <Fragment key={c.id as string}>
                      <tr className="border-b border-gray-100 dark:border-gray-700 align-top">
                        <td className="py-2 pr-3">
                          <Link href={`/campaign/${c.slug}/report`} className="font-medium text-gray-900 dark:text-white hover:underline print:no-underline">
                            {titleWithBill(c.bill_ref as string | null, String(c.headline))}
                          </Link>
                          {(ownBillsOf.get(c.id as string) ?? []).map((b) => (
                            <p key={b.ref} className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                              Also about {b.ref}{b.title ? `: ${b.title}` : ''}.{' '}
                              <span className="font-semibold">
                                {b.result ? outcomeLabel(b.result, b.direction) ?? OUTCOME_LABELS[b.result] ?? b.result : 'Still open'}
                              </span>
                            </p>
                          ))}
                        </td>
                        <td className={num}>{n.participants.toLocaleString()}</td>
                        <td className={num}>{n.messages.toLocaleString()}</td>
                        {showStoriesCol && <td className={num}>{n.stories > 0 ? n.stories.toLocaleString() : ''}</td>}
                        {showSignaturesCol && <td className={num}>{n.signatures > 0 ? n.signatures.toLocaleString() : ''}</td>}
                        <td className={num}>{(meetingsByTop.get(c.id as string) ?? 0).toLocaleString()}</td>
                        <td className="py-2 pl-2">
                          {c.outcome ? (
                            <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${
                              met
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
                            }`}>
                              {outcomeLabel(c.outcome as string, c.direction as string | null) ?? OUTCOME_LABELS[c.outcome as string] ?? c.outcome}
                            </span>
                          ) : c.bill_ref ? (
                            <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">Still open</span>
                          ) : null}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-3">People and letters are counted in the period. Meetings and outcomes are for the whole campaign.</p>}
        </section>
        )}

        <HowWeCount limited={limited} stories={storyStats.total > 0 || storytelling.length > 0} signatures={hasSignatures} />

        <p className="text-[11px] text-gray-400 dark:text-gray-500 border-t border-rule dark:border-gray-700 pt-4">
          Generated by My Democracy on {formatReportDay(now)}. People and letter counts come from My Democracy&apos;s records. Positions, meetings and listed organizations were recorded by {orgName}.
        </p>
      </div>
    </div>
  );
}
