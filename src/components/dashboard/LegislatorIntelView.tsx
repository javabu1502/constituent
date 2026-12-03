import Link from 'next/link';
import { orgCampaignsFilter } from '@/lib/org-context';
import { titleWithBill } from '@/lib/bill-title';
import { createAdminClient } from '@/lib/supabase';
import { listStateCommittees } from '@/lib/state-committees';
import { getCommitteesForMember } from '@/lib/legislators';
import { getStateLegislators } from '@/lib/state-legislators';
import { getAllFederalLegislators } from '@/lib/legislators';
import { WHIP_LABELS as POSITION_LABELS, WHIP_STYLES as POSITION_STYLES } from '@/lib/whip';
import { LogMeeting } from '@/components/dashboard/LogMeeting';
import { countableRows, isLetterBucket, MESSAGE_COLUMNS, type MessageRow } from '@/lib/campaign-counts';
import { fetchAllRowsIn } from '@/lib/paged';

/**
 * Legislator intel — everything the org knows about ONE lawmaker, across all
 * of its campaigns: committees, whip status per bill (with outcomes),
 * constituent pressure, and the meeting-note timeline. The "walk into the
 * meeting prepared" page. Rendered by the authenticated /dashboard/legislator
 * page and the public read-only /demo/legislator page (isDemo hides the
 * meeting logger); access control is the page's job.
 */

const OUTCOME_LABELS: Record<string, string> = {
  passed: 'Passed', failed: 'Failed', died_committee: 'Died in committee', vetoed: 'Vetoed', withdrawn: 'Withdrawn',
};

export async function LegislatorIntelView({
  orgUserId,
  legislatorId,
  isDemo = false,
  backHref = '/dashboard',
}: {
  orgUserId: string;
  legislatorId: string;
  isDemo?: boolean;
  backHref?: string;
}) {
  const id = legislatorId;
  const admin = createAdminClient();

  // Everything scopes to this org's campaigns.
  const { data: campaigns } = await admin
    .from('campaigns')
    .select('id, slug, headline, bill_ref, bill_state, direction, outcome, parent_campaign_id, campaign_type, created_at')
    .or(orgCampaignsFilter(orgUserId));
  const campaignById = new Map((campaigns ?? []).map((c) => [c.id as string, c]));
  const campaignIds = [...campaignById.keys()];
  // Stage activity rolls up to its parent so each initiative is one row.
  const topOf = (cid: string): string => {
    const c = campaignById.get(cid);
    return (c?.parent_campaign_id as string | null) ?? cid;
  };
  const topLevel = (campaigns ?? [])
    .filter((c) => !c.parent_campaign_id && c.campaign_type !== 'storytelling')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  // Positions and notes belong to a campaign, so they follow the organization's
  // campaigns whoever on the team wrote them.
  const scopedIds = campaignIds.length ? campaignIds : ['00000000-0000-0000-0000-000000000000'];
  const [{ data: positions }, { data: notes }, { data: messages }] = await Promise.all([
    admin
      .from('legislator_positions')
      .select('campaign_id, legislator_name, legislator_party, legislator_chamber, position, updated_at')
      .in('campaign_id', scopedIds)
      .eq('legislator_id', id),
    admin
      .from('campaign_notes')
      .select('campaign_id, body, hours, created_at')
      .in('campaign_id', scopedIds)
      .eq('legislator_id', id)
      .order('created_at', { ascending: false })
      .limit(100),
    // Every row for this official, a page at a time, so the count is not cut
    // at the database's row limit.
    campaignIds.length
      ? fetchAllRowsIn<MessageRow>(campaignIds, (slice, from, to) =>
          admin
            .from('messages')
            .select(MESSAGE_COLUMNS)
            .in('campaign_id', slice)
            .eq('legislator_id', id)
            .order('id')
            .range(from, to),
        ).then((rows) => ({ data: rows }))
      : Promise.resolve({ data: [] as MessageRow[] }),
  ]);

  // Identity: whip rows first, then the state rosters (search can land on a
  // legislator the org hasn't whipped anywhere yet).
  const first = positions?.[0];
  let name = first?.legislator_name ?? 'Legislator';
  let party = first?.legislator_party ?? null;
  let chamber = first?.legislator_chamber ?? null;
  if (!first && !id.startsWith('ocd-person/')) {
    const fed = getAllFederalLegislators().find((l) => l.id === id);
    if (fed) {
      name = fed.name;
      party = fed.party ?? null;
      chamber = fed.chamber ?? null;
    }
  }
  if (!first && id.startsWith('ocd-person/')) {
    const states = [...new Set((campaigns ?? []).map((c) => c.bill_state as string | null).filter(Boolean))] as string[];
    for (const st of states) {
      const leg = getStateLegislators(st).find((l) => l.id === id);
      if (leg) {
        name = leg.name;
        party = leg.party ?? null;
        chamber = leg.chamber ?? null;
        break;
      }
    }
  }

  // Committee memberships: federal ids resolve directly; state ids scan the
  // states this org campaigns in.
  let committees: string[] = [];
  if (id.startsWith('ocd-person/')) {
    const states = [...new Set((campaigns ?? []).map((c) => c.bill_state as string | null).filter(Boolean))] as string[];
    for (const st of states) {
      for (const c of listStateCommittees(st)) {
        if (c.members.includes(id)) {
          const role = c.roles?.[id];
          committees.push(
            `${c.name} (${c.chamber === 'lower' ? 'Assembly' : c.chamber === 'upper' ? 'Senate' : 'Joint'})${role ? `, ${role.replace(/\b\w/g, (ch) => ch.toUpperCase())}` : ''}`
          );
        }
      }
    }
  } else {
    committees = getCommitteesForMember(id);
  }

  if (messages === null) throw new Error('Could not read the letters to this official.');
  // Letters only, by the same definition as every report: delivered, being
  // delivered, or opened in the person's own email app. No drafts, no calls,
  // no copied text, no failures, no test sends.
  const msgs = countableRows(
    messages,
    (campaigns ?? []).map((c) => ({ id: c.id as string, slug: c.slug as string | null })),
  )
    .filter((m) => isLetterBucket(m.bucket))
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  const thankCount = msgs.filter((m) => m.message_intent === 'thank').length;
  // Message counts roll stage activity up to the initiative.
  const msgByCampaign = new Map<string, number>();
  for (const m of msgs) {
    const top = topOf(m.campaign_id);
    msgByCampaign.set(top, (msgByCampaign.get(top) || 0) + 1);
  }
  const positionByCampaign = new Map((positions ?? []).map((p) => [topOf(p.campaign_id as string), p]));

  const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const chamberLabel =
    chamber === 'lower' ? 'Assembly / House'
    : chamber === 'upper' || chamber === 'senate' ? 'Senate'
    : chamber === 'house' ? 'U.S. House'
    : chamber;

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <Link href={backHref} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
        &larr; Campaigns
      </Link>

      {/* Identity */}
      <div className="mt-4 mb-8">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{name}</h1>
        <p className="text-gray-600 dark:text-gray-400 mt-1">
          {[party, chamberLabel].filter(Boolean).join(' · ')}
        </p>
        {committees.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {committees.map((c) => (
              <span key={c} className="px-2.5 py-1 text-xs font-medium rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                {c}
              </span>
            ))}
          </div>
        )}
      </div>

      {!isDemo && (
        <LogMeeting
          legislator={{ id, name, party, chamber }}
          bills={topLevel.map((c) => ({
            slug: c.slug as string,
            billRef: (c.bill_ref as string) ?? null,
            headline: c.headline as string,
            position: (positionByCampaign.get(c.id as string)?.position as string) ?? null,
          }))}
        />
      )}

      {/* Every campaign the org runs, with this legislator's standing on each */}
      <section className="mb-8 rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-5">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Your campaigns and this official</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
          Each bill you have a campaign on, with the position you recorded and the letters addressed to this official.
        </p>
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {topLevel.map((c) => {
            const p = positionByCampaign.get(c.id as string);
            const mc = msgByCampaign.get(c.id as string) ?? 0;
            return (
              <li key={c.id as string} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/campaign/${c.slug}/analytics`} className="text-sm font-medium text-gray-900 dark:text-white hover:underline">
                    {titleWithBill(c.bill_ref as string | null, String(c.headline))}
                  </Link>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {c.outcome ? OUTCOME_LABELS[c.outcome as string] ?? c.outcome : 'Ongoing'}
                    {mc > 0 ? ` · ${mc} constituent letter${mc !== 1 ? 's' : ''} to them` : ' · no constituent letters to them'}
                  </p>
                </div>
                {p ? (
                  <span className={`shrink-0 px-2.5 py-1 text-xs font-semibold rounded-full ${POSITION_STYLES[p.position as keyof typeof POSITION_STYLES] ?? ''}`}>
                    {POSITION_LABELS[p.position as keyof typeof POSITION_LABELS] ?? p.position}
                  </span>
                ) : (
                  <span className="shrink-0 px-2.5 py-1 text-xs rounded-full border border-dashed border-gray-300 dark:border-gray-600 text-gray-400 dark:text-gray-500">
                    no position recorded
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* Constituent pressure */}
      <section className="mb-8 rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-5">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Letters to this official</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
          {msgs.length.toLocaleString()} letter{msgs.length !== 1 ? 's were' : ' was'} addressed to this official across your campaigns
          {thankCount > 0 ? ` (${thankCount} thank-you${thankCount !== 1 ? 's' : ''})` : ''}.
        </p>
        {msgs.length > 0 && (
          <ul className="space-y-1 max-h-56 overflow-y-auto">
            {msgs.slice(0, 30).map((m, i) => (
              <li key={i} className="text-xs text-gray-600 dark:text-gray-400">
                <span className="text-gray-400 dark:text-gray-500 mr-1.5">{m.created_at ? fmt(m.created_at) : ''}</span>
                {m.advocate_name || 'A constituent'}
                {m.advocate_city ? ` (${m.advocate_city})` : ''}
                {m.message_intent === 'thank' ? ' (thank-you)' : ''}
                {campaignById.get(m.campaign_id) ? ` · ${campaignById.get(m.campaign_id)!.bill_ref ?? ''}` : ''}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Meeting notes */}
      <section className="rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-5">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Meeting notes</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
          Every conversation your team has logged with this lawmaker, across all campaigns.
        </p>
        {(notes ?? []).length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No notes yet.</p>
        ) : (
          <ul className="space-y-3">
            {(notes ?? []).map((n, i) => (
              <li key={i} className="border-l-2 border-purple-300 dark:border-purple-700 pl-3">
                <p className="text-xs text-gray-400 dark:text-gray-500">
                  {fmt(n.created_at)}
                  {campaignById.get(n.campaign_id) ? ` · ${campaignById.get(n.campaign_id)!.bill_ref ?? campaignById.get(n.campaign_id)!.headline}` : ''}
                  {n.hours ? ` · ${n.hours}h` : ''}
                </p>
                <p className="text-sm text-gray-700 dark:text-gray-300">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
