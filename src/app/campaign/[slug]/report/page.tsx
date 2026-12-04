import { withCurrentBranding } from '@/lib/campaign-branding';
import type { Metadata } from 'next';
import { canActForCampaign } from '@/lib/org-context';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { buildCampaignReport } from '@/lib/report';
import { lettersBreakdownLine } from '@/lib/campaign-counts';
import { deliveryMethodLabel } from '@/lib/delivery-status';
import { isDemoCampaign } from '@/lib/demo';
import { DemoBanner } from '@/components/demo/DemoBanner';
import { PrintReportButton } from '@/components/campaign/PrintReportButton';
import { STAGE_GOAL_LABELS } from '@/lib/stages';
import { ACTION_KIND_LABELS } from '@/lib/campaign-actions';
import { counted, noun } from '@/lib/plural';
import { HowWeCount } from '@/components/campaign/HowWeCount';
import { ReportPeriodControl } from '@/components/campaign/ReportPeriodControl';
import { createdLine, formatReportDate, formatReportDay, isAllTime, pacificDay, parsePeriod, periodLine, periodQuery } from '@/lib/report-period';

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const admin = createAdminClient();
  const { data } = await admin.from('campaigns').select('headline').eq('slug', slug).single();
  return { title: data ? `Campaign report: ${data.headline}` : 'Campaign report', robots: { index: false } };
}

/** Shown under figures that are recorded for the whole campaign and cannot be limited to a period. */
const WHOLE_CAMPAIGN = 'This figure is for the whole campaign. It does not change with the period.';

const STAGE_LABELS: Record<string, string> = STAGE_GOAL_LABELS;

const OUTCOME_LABELS: Record<string, string> = {
  passed: 'Legislation passed',
  failed: 'Legislation failed',
  died_committee: 'Died in committee',
  vetoed: 'Vetoed',
  withdrawn: 'Withdrawn',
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

export default async function CampaignReportPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const sp = await searchParams;
  const period = parsePeriod(sp.from, sp.to);
  const limited = !isAllTime(period);

  const admin = createAdminClient();
  const { data: storedCampaign } = await admin
    .from('campaigns')
    .select('id, slug, headline, org_name, brand_color, is_official, direction, campaign_type, support_count, oppose_count, created_at, creator_id, org_user_id, outcome, outcome_note, bill_ref, bill_title, bill_level, bill_state')
    .eq('slug', slug)
    .single();
  if (!storedCampaign) notFound();
  // The organisation's branding as it is now, not as it was at creation.
  const campaign = await withCurrentBranding(admin, storedCampaign);

  // Owner sees the report as usual; anyone else may view demo campaigns only
  // (public org-backend demo).
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isOwner = !!user && (await canActForCampaign(user.id, campaign));
  const isDemo = !isOwner && isDemoCampaign(campaign);
  if (!isOwner && !isDemo) {
    if (!user) redirect('/login');
    redirect(`/campaign/${slug}`);
  }

  const now = Date.now();
  const report = await buildCampaignReport(campaign, now, period);
  // A campaign that only collects stories is described by its stories. Every
  // other campaign shows the figures of the kinds of action it has.
  const { kinds } = report;
  const isStorytelling = kinds.stories && !kinds.letters && !kinds.signatures;
  const accent = (campaign.brand_color as string) || '#7C3AED';
  const growthStart = formatReportDate(report.growthStart);
  const generated = formatReportDay(now);
  const today = pacificDay(now);
  const exportQuery = periodQuery(period);
  const csvQuery = periodQuery(period, { format: 'csv' });
  const totalGrowth = report.growth.length ? report.growth[report.growth.length - 1].cumulative : 0;
  const stanceTotal = report.stance ? report.stance.support + report.stance.oppose : 0;

  return (
    <div className="report-print max-w-4xl mx-auto px-4 py-8 print:py-0 print:max-w-none">

      {isDemo && <div className="no-print"><DemoBanner /></div>}

      <div className="flex items-center justify-between gap-3 mb-6 no-print">
        <Link href={`/campaign/${slug}/analytics`} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
          &larr; Campaign page
        </Link>
        <PrintReportButton />
      </div>

      <ReportPeriodControl period={period} today={today} />

      <div className="bg-surface dark:bg-gray-800 print:bg-white rounded-xl border border-rule dark:border-gray-700 print:border-0 print:shadow-none p-8 print:p-0 space-y-8 text-gray-900 dark:text-white print:text-black">
        {/* Header */}
        <div className="border-b border-rule dark:border-gray-700 pb-5" style={{ borderTopColor: accent, borderTopWidth: 4 }}>
          <p className="text-sm font-semibold" style={{ color: accent }}>
            {report.campaign.orgName || 'My Democracy'} · Campaign report
          </p>
          <h1 className="text-2xl font-bold mt-1">{report.campaign.headline}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
            {report.campaign.direction && (
              <span className="uppercase font-semibold mr-2" style={{ color: accent }}>
                {report.campaign.direction === 'oppose' ? 'Position: opposes the bill' : 'Position: supports the bill'}
              </span>
            )}
          </p>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{periodLine(period, now)}</p>
          <p className="text-sm text-gray-500 dark:text-gray-400">{createdLine(now)}</p>
        </div>

        {/* Download links carry the period, so the file matches the page. */}
        <div className="no-print print:hidden flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {kinds.letters && (
            <a href={`/api/campaigns/${slug}/messages/export${exportQuery}`} className="text-purple-600 dark:text-purple-400 hover:underline">Download letters (CSV)</a>
          )}
          {kinds.letters && !campaign.is_official && (
            <a href={`/api/campaigns/${slug}/participants${csvQuery}`} className="text-purple-600 dark:text-purple-400 hover:underline">Download people who took part (CSV)</a>
          )}
          {kinds.stories && (
            <a href={`/api/campaigns/${slug}/stories/export${exportQuery}`} className="text-purple-600 dark:text-purple-400 hover:underline">Download stories (CSV)</a>
          )}
          {kinds.signatures && (
            <a href={`/api/campaigns/${slug}/signatures${periodQuery(period, { format: 'csv', office: 'all' })}`} className="text-purple-600 dark:text-purple-400 hover:underline">Download signatures (CSV)</a>
          )}
        </div>

        {/* A campaign about more than one bill: each bill once, with how it ended */}
        {report.bills.length > 1 && (
          <section data-section="bills-ended">
            <h2 className="text-base font-semibold mb-1">How the bills ended</h2>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">Outcomes show how each bill ended. Many things affect a bill, and this report does not measure them.</p>
            <ul className="space-y-2">
              {report.bills.map((b) => (
                <li key={b.ref} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3 text-sm border-b border-gray-100 dark:border-gray-700 pb-2">
                  <span className="min-w-0">
                    <span className="font-medium">{b.ref}</span>
                    {b.title ? <span className="text-gray-600 dark:text-gray-400">: {b.title}</span> : null}
                  </span>
                  <span className="text-xs sm:shrink-0 text-gray-600 dark:text-gray-300">
                    {b.result
                      ? `${OUTCOME_LABELS[b.result] ?? b.result}.${b.goalMet === null ? '' : b.goalMet ? " This matches the campaign's position on this bill." : " This does not match the campaign's position on this bill."}`
                      : 'No outcome recorded'}
                  </span>
                </li>
              ))}
            </ul>
            {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">{WHOLE_CAMPAIGN}</p>}
          </section>
        )}

        {/* Outcome banner — judged against the campaign's goal */}
        {report.bills.length <= 1 && report.outcome && (
          <div className={`rounded-xl border-2 p-4 ${report.outcome.goalMet
            ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20'
            : 'border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-700/30'}`}>
            <p className={`text-sm font-bold uppercase tracking-wide ${report.outcome.goalMet ? 'text-emerald-700 dark:text-emerald-300' : 'text-gray-700 dark:text-gray-300'}`}>
              Outcome: {OUTCOME_LABELS[report.outcome.result] ?? report.outcome.result}. {report.outcome.goalMet ? 'This matches the campaign\'s position.' : 'This does not match the campaign\'s position.'}
            </p>
            {report.outcome.note && <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">{report.outcome.note}</p>}
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">Outcomes show how each bill ended. Many things affect a bill, and this report does not measure them.</p>
            {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{WHOLE_CAMPAIGN}</p>}
          </div>
        )}

        {/* Reach */}
        <section>
          <h2 className="text-base font-semibold mb-3">Participation</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Stat
              label={isStorytelling ? 'Stories shared' : 'People who took part'}
              value={report.reach.constituents.toLocaleString()}
              sub={isStorytelling ? undefined : 'Each person is counted once, matched by email address or, with none, by name and place.'}
            />
            {kinds.letters && (
              <Stat
                label="Letters sent"
                value={report.reach.messages.toLocaleString()}
                sub={lettersBreakdownLine(report.reach)}
              />
            )}
            {kinds.stories && !isStorytelling && (
              <Stat label="Stories shared" value={report.reach.stories.toLocaleString()} />
            )}
            {kinds.signatures && (
              <Stat label="Signatures" value={report.reach.signatures.toLocaleString()} />
            )}
            {kinds.letters && (
              <Stat
                label="Officials written to"
                value={report.reach.officialsContacted.toLocaleString()}
                sub={report.officialLevels ? [`${report.officialLevels.federal} in Congress`, `${report.officialLevels.state} state`, report.officialLevels.local ? `${report.officialLevels.local} local` : null].filter(Boolean).join(' · ') : undefined}
              />
            )}
            <Stat label={isStorytelling ? 'States stories came from' : 'States people took part from'} value={report.reach.statesReached.toLocaleString()} />
            {!isStorytelling && <Stat label="Cities people took part from" value={report.reach.citiesReached.toLocaleString()} />}
            <Stat
              label={`${isStorytelling ? 'Stories shared' : 'People who took part'}, ${limited ? 'last 30 days of the period' : 'last 30 days'}`}
              value={report.reach.last30Days.toLocaleString()}
              sub={report.reach.weekOverWeekPct !== null ? `${limited ? 'Last 7 days of the period' : 'Last 7 days'}: ${report.reach.weekOverWeekPct >= 0 ? '+' : ''}${report.reach.weekOverWeekPct}% compared with the 7 days before` : undefined}
            />
          </div>
        </section>

        {/* Growth — cumulative since launch, so the trajectory reads at any volume */}
        {totalGrowth > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-3">{isStorytelling ? (limited ? 'Story collection growth' : 'Story collection growth since launch') : 'Participation over time'}</h2>
            <div className="flex items-end gap-0.5 h-24">
              {report.growth.map((d) => (
                <div key={d.date} className="flex-1 rounded-t" style={{ height: `${(d.cumulative / totalGrowth) * 100}%`, minHeight: d.cumulative > 0 ? 2 : 0, backgroundColor: accent, opacity: 0.85 }} title={`${d.date}: ${d.cumulative.toLocaleString()} total`} />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-gray-400 dark:text-gray-500">
              <span>{limited ? 'Start' : 'Launch'} · {growthStart}</span>
              <span>{isStorytelling ? `${counted(totalGrowth, 'story', 'stories')} in total` : `${counted(totalGrowth, 'person', 'people')} took part`}</span>
            </div>
          </section>
        )}

        {/* Stance (neutral campaigns only) */}
        {report.stance && (
          <section>
            <h2 className="text-base font-semibold mb-1">Support and oppose</h2>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">{counted(stanceTotal, 'position')} chosen.</p>
            <div className="flex h-3 w-full overflow-hidden rounded-full">
              <div className="bg-emerald-500" style={{ width: `${Math.round((report.stance.support / stanceTotal) * 100)}%` }} />
              <div className="bg-rose-500" style={{ width: `${100 - Math.round((report.stance.support / stanceTotal) * 100)}%` }} />
            </div>
            <div className="mt-2 flex justify-between text-sm">
              <span>Support {report.stance.support.toLocaleString()} ({Math.round((report.stance.support / stanceTotal) * 100)}%)</span>
              <span>Oppose {report.stance.oppose.toLocaleString()} ({100 - Math.round((report.stance.support / stanceTotal) * 100)}%)</span>
            </div>
            {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{WHOLE_CAMPAIGN}</p>}
          </section>
        )}

        {/* One row per action, each with its own counts */}
        {report.actions && report.actions.length > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-1">Participation by action</h2>
            <p className="text-[11px] text-gray-400 dark:text-gray-500 mb-3">
              This campaign has several actions. A person who took part in more than one action is counted in each row and once in the totals above.
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-rule dark:border-gray-700">
                  <th className="py-1.5 pr-3 font-medium">Action</th>
                  <th className="py-1.5 pr-3 font-medium">Kind</th>
                  {report.bills.length > 1 && <th className="py-1.5 pr-3 font-medium">Bill</th>}
                  <th className="py-1.5 pr-3 font-medium text-right">People</th>
                  {kinds.letters && <th className="py-1.5 pr-3 font-medium text-right">Letters</th>}
                  {kinds.stories && <th className="py-1.5 pr-3 font-medium text-right">Stories</th>}
                  {kinds.signatures && <th className="py-1.5 font-medium text-right">Signatures</th>}
                </tr>
              </thead>
              <tbody>
                {report.actions.map((a) => (
                  <tr key={a.slug} className="border-b border-gray-100 dark:border-gray-700 align-top">
                    <td className="py-1.5 pr-3">
                      <span className="font-medium">{a.headline}</span>
                      {a.kind === 'letter' && a.goal && (
                        <span className="block text-xs text-gray-500 dark:text-gray-400">{STAGE_LABELS[a.goal] ?? 'Other action'}</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 text-gray-500 dark:text-gray-400">{ACTION_KIND_LABELS[a.kind]}</td>
                    {report.bills.length > 1 && <td className="py-1.5 pr-3 text-gray-500 dark:text-gray-400">{a.bill ?? '–'}</td>}
                    <td className="py-1.5 pr-3 text-right">{a.people.toLocaleString()}</td>
                    {kinds.letters && <td className="py-1.5 pr-3 text-right">{a.kind === 'letter' || a.letters > 0 ? a.letters.toLocaleString() : '–'}</td>}
                    {kinds.stories && <td className="py-1.5 pr-3 text-right">{a.kind === 'story' || a.stories > 0 ? a.stories.toLocaleString() : '–'}</td>}
                    {kinds.signatures && <td className="py-1.5 text-right">{a.kind === 'signon' || a.signatures > 0 ? a.signatures.toLocaleString() : '–'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* Cross-party reach — funders read this as credibility, not politics */}
        {report.parties && (
          <section>
            <h2 className="text-base font-semibold mb-3">Letters by the official&apos;s party</h2>
            {(() => {
              const total = report.parties.democratic + report.parties.republican + report.parties.other;
              const pct = (n: number) => Math.round((n / total) * 100);
              return (
                <>
                  <div className="flex h-3 w-full overflow-hidden rounded-full">
                    {report.parties.democratic > 0 && <div className="bg-blue-500" style={{ width: `${pct(report.parties.democratic)}%` }} />}
                    {report.parties.republican > 0 && <div className="bg-red-500" style={{ width: `${pct(report.parties.republican)}%` }} />}
                    {report.parties.other > 0 && <div className="bg-gray-400" style={{ width: `${pct(report.parties.other)}%` }} />}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <span>To Democratic officials: {counted(report.parties.democratic, 'letter')} ({pct(report.parties.democratic)}%)</span>
                    <span>To Republican officials: {counted(report.parties.republican, 'letter')} ({pct(report.parties.republican)}%)</span>
                    {report.parties.other > 0 && <span>To independent or other officials: {counted(report.parties.other, 'letter')} ({pct(report.parties.other)}%)</span>}
                  </div>
                </>
              );
            })()}
          </section>
        )}

        {/* Story impact (storytelling campaigns) */}
        {report.storyImpact && report.storyImpact.total > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-3">Story collection</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat
                label="Stories shared"
                value={report.storyImpact.total.toLocaleString()}
                sub={`${report.storyImpact.named} named · ${report.storyImpact.firstNameOnly} first name · ${report.storyImpact.anonymous} anonymous`}
              />
              <Stat label="Can be shared with the press" value={report.storyImpact.pressReady.toLocaleString()} sub="the storyteller allowed this" />
              <Stat label="Agreed to be contacted" value={report.storyImpact.contactable.toLocaleString()} sub="gave an email address" />
              <Stat label="States stories came from" value={report.storyImpact.statesReached.toLocaleString()} />
            </div>
          </section>
        )}

        {/* The stories storytellers allowed in reports, credited as they chose */}
        {report.storyList && (
          <section>
            <h2 className="text-base font-semibold mb-1">Stories</h2>
            {report.storyList.notShown > 0 && (
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">
                {counted(report.storyList.notShown, 'story', 'stories')} {report.storyList.notShown === 1 ? 'is' : 'are'} counted in this report and not shown here, because {report.storyList.notShown === 1 ? 'the storyteller' : 'their storytellers'} did not allow use in reports.
              </p>
            )}
            {report.storyList.shown.length > 0 && (
              <div className="space-y-4">
                {report.storyList.shown.map((st, i) => (
                  <article key={i} className="border-l-2 pl-3" style={{ borderColor: accent }}>
                    {st.title && <h3 className="text-sm font-semibold">{st.title}</h3>}
                    {st.pullQuote && <blockquote className="text-sm italic text-gray-700 dark:text-gray-300 mt-1">&ldquo;{st.pullQuote}&rdquo;</blockquote>}
                    {st.summary && <p className="text-sm text-gray-700 dark:text-gray-300 mt-1">{st.summary}</p>}
                    <p className="text-sm text-gray-700 dark:text-gray-300 mt-1 whitespace-pre-line">{st.text}</p>
                    {st.textEn && <p className="text-sm text-gray-600 dark:text-gray-400 mt-1 whitespace-pre-line">In English: {st.textEn}</p>}
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{st.credit ?? 'Anonymous'}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* AI insights — the qualitative narrative */}
        {report.insights && (
          <section>
            <h2 className="text-base font-semibold mb-1">Summary of what people wrote</h2>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">Written by AI from a sample of {report.insights.sourceCount} {isStorytelling ? noun(report.insights.sourceCount, 'story', 'stories') : noun(report.insights.sourceCount, 'letter')}, with names removed. Theme counts are estimates. A quote appears only when the person allowed it.{limited ? ' It covers the whole campaign and does not change with the period.' : ''}</p>
            <p className="text-sm text-gray-700 dark:text-gray-300 mb-3">{report.insights.summary}</p>
            <div className="space-y-2">
              {report.insights.themes.map((t, i) => {
                // Only a quote whose storyteller granted "included_in_reports" may print here.
                const candidates = [
                  ...(t.quoteMeta?.reportOk ? [t.quote] : []),
                  ...((t.quotes ?? []).filter((_, qi) => t.quotesMeta?.[qi]?.reportOk)),
                ].filter(Boolean);
                const quote = candidates[0] ?? null;
                return (
                  <div key={i} className="border-l-2 pl-3" style={{ borderColor: accent }}>
                    <div className="flex justify-between gap-2">
                      <span className="text-sm font-semibold">{t.label}</span>
                      {t.prevalence > 0 && <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">about {t.prevalence} of {report.insights!.sourceCount}</span>}
                    </div>
                    {quote && <p className="text-sm text-gray-600 dark:text-gray-400 italic mt-0.5">&ldquo;{quote}&rdquo;</p>}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Pressure map */}
        {report.topOfficials.length > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-3">Officials written to most often</h2>
            <div className="space-y-1.5">
              {report.topOfficials.map((o) => (
                <div key={o.name} className="flex justify-between text-sm border-b border-gray-100 dark:border-gray-700 pb-1.5">
                  <span className="font-medium">{o.name}{o.party ? ` (${o.party})` : ''}</span>
                  <span className="text-gray-500 dark:text-gray-400">{counted(o.messages, 'letter')} addressed</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Geographic reach */}
        {report.topStates.length > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-3">{isStorytelling ? 'Where stories came from' : 'Where people took part from'}</h2>
            <div className="flex flex-wrap gap-2">
              {report.topStates.map((s) => (
                <span key={s.state} className="text-sm px-2.5 py-1 rounded-full border border-rule dark:border-gray-700">
                  {s.state} · {isStorytelling ? counted(s.count, 'story', 'stories') : counted(s.count, 'person', 'people')}
                </span>
              ))}
            </div>
          </section>
        )}

        {/* Delivery channels */}
        {report.delivery.length > 0 && (
          <section>
            <h2 className="text-base font-semibold mb-3">How letters were sent</h2>
            <div className="flex flex-wrap gap-2">
              {report.delivery.map((d) => (
                <span key={d.method} className="text-sm px-2.5 py-1 rounded-full border border-rule dark:border-gray-700">
                  {deliveryMethodLabel(d.method)} · {d.count.toLocaleString()}
                </span>
              ))}
            </div>
          </section>
        )}

        {report.intents && (
          <section>
            <h2 className="text-base font-semibold mb-3">What the letters asked for</h2>
            <div className="flex flex-wrap gap-2">
              <span className="text-sm px-2.5 py-1 rounded-full border border-rule dark:border-gray-700">
                Asked for a vote or action · {report.intents.persuade.toLocaleString()}
              </span>
              <span className="text-sm px-2.5 py-1 rounded-full border border-rule dark:border-gray-700">
                Thanked the official · {report.intents.thank.toLocaleString()}
              </span>
            </div>
          </section>
        )}

        {/* Organizational advocacy — the org's own work alongside the grassroots */}
        {report.orgEffort && (
          <section>
            <h2 className="text-base font-semibold mb-3">Your organization&apos;s own work</h2>
            {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 -mt-2 mb-3">{WHOLE_CAMPAIGN}</p>}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Stat
                label="Meetings and conversations recorded"
                value={report.orgEffort.meetings.toLocaleString()}
                sub={report.orgEffort.hours > 0 ? `${counted(report.orgEffort.hours, 'hour')} recorded` : 'meetings and conversations logged'}
              />
              {report.orgEffort.whip && (
                <>
                  <Stat
                    label="Officials recorded as yes or leaning yes"
                    value={(report.orgEffort.whip.yes + report.orgEffort.whip.leaning_yes).toLocaleString()}
                    sub={`${report.orgEffort.whip.yes} yes · ${report.orgEffort.whip.leaning_yes} leaning yes. These are the organization's own notes.`}
                  />
                  <Stat
                    label="Officials recorded as undecided or leaning no"
                    value={(report.orgEffort.whip.uncommitted + report.orgEffort.whip.leaning_no).toLocaleString()}
                    sub={`${report.orgEffort.whip.no} recorded as no`}
                  />
                </>
              )}
            </div>
          </section>
        )}

        {/* Coalition — who else was in the fight */}
        {report.coalition && (
          <section>
            <h2 className="text-base font-semibold mb-1">Other organizations and where they stand</h2>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">Recorded by {report.campaign.orgName || 'the organization'}.</p>
            {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 -mt-2 mb-3">{WHOLE_CAMPAIGN}</p>}
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400 mb-2">
                  Support the bill ({report.coalition.supporters.length})
                </p>
                {report.coalition.supporters.map((s) => (
                  <div key={s.name} className="mb-2">
                    <p className="text-sm font-medium">{s.name}</p>
                    {s.statement && <p className="text-xs text-gray-500 dark:text-gray-400 italic">&ldquo;{s.statement}&rdquo;</p>}
                  </div>
                ))}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400 mb-2">
                  Oppose the bill ({report.coalition.opponents.length})
                </p>
                {report.coalition.opponents.map((s) => (
                  <div key={s.name} className="mb-2">
                    <p className="text-sm font-medium">{s.name}</p>
                    {s.statement && <p className="text-xs text-gray-500 dark:text-gray-400 italic">&ldquo;{s.statement}&rdquo;</p>}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Social amplification */}
        {report.social && (
          <section>
            <h2 className="text-base font-semibold mb-3">Social media</h2>
            {limited && <p className="text-[11px] text-gray-500 dark:text-gray-400 -mt-2 mb-3">{WHOLE_CAMPAIGN}</p>}
            <p className="text-sm text-gray-700 dark:text-gray-300">
              My Democracy posted about this campaign {report.social.posts.toLocaleString()} {report.social.posts === 1 ? 'time' : 'times'}. Those posts received{' '}
              {report.social.likes.toLocaleString()} likes, {report.social.reposts.toLocaleString()} reposts and {report.social.replies.toLocaleString()}{' '}
              replies.
            </p>
          </section>
        )}

        <HowWeCount limited={limited} stories={kinds.stories} signatures={kinds.signatures} />

        <p className="text-[11px] text-gray-400 dark:text-gray-500 border-t border-rule dark:border-gray-700 pt-4">
          Generated by My Democracy on {generated}. Counts come from My Democracy&apos;s records. Positions, meetings and partner organizations were recorded by {report.campaign.orgName || 'the organization'}.{report.insights ? ' The summary was written by AI.' : ''}
        </p>
      </div>
    </div>
  );
}
