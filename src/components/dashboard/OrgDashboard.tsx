import Link from 'next/link';
import { counted } from '@/lib/plural';
import { stageOrder } from '@/lib/stages';
import { CampaignCard, type CampaignRow, type CardBillPosition } from '@/components/dashboard/CampaignCard';

/**
 * The org-shaped dashboard: the org's campaigns and the reach those campaigns
 * earned. Orgs have no elected officials of their own and never send
 * constituent messages, so none of those sections render. Shared by the
 * authenticated /dashboard org branch and the public read-only /demo/dashboard
 * (isDemo hides every mutating control and reroutes intel links).
 */
import { OrgAssistant } from './OrgAssistant';
import { splitFinished } from '@/lib/campaign-groups';

export function OrgDashboard({
  displayName,
  campaigns,
  isDemo = false,
  portfolio = null,
  counts,
  billPositions,
  identityComplete = true,
}: {
  displayName: string;
  campaigns: CampaignRow[];
  isDemo?: boolean;
  /** Exact counts across every campaign, when they could be taken. */
  portfolio?: { participants: number; messages: number } | null;
  /** Per-campaign counts from getCountsIndex, keyed by campaign id. */
  counts?: Record<string, { participants: number; messages: number; stories: number; signatures: number }>;
  /** Where each bill has got to, keyed by campaign id. Resolved by the page. */
  billPositions?: Map<string, CardBillPosition>;
  /** False when the org has no logo or no About yet. */
  identityComplete?: boolean;
}) {
  // Stage campaigns nest under their parent so each initiative reads as ONE
  // narrative — the parent card carries the whole journey, not six siblings.
  const stagesByParent = new Map<string, CampaignRow[]>();
  for (const c of campaigns) {
    const pid = c.parent_campaign_id as string | null;
    if (pid) {
      if (!stagesByParent.has(pid)) stagesByParent.set(pid, []);
      stagesByParent.get(pid)!.push(c);
    }
  }
  for (const list of stagesByParent.values()) {
    list.sort(
      (a, b) =>
        stageOrder((a.stage_goal as string) || null) - stageOrder((b.stage_goal as string) || null) ||
        String(a.created_at).localeCompare(String(b.created_at))
    );
  }
  const topLevelCampaigns = campaigns.filter((c) => !c.parent_campaign_id);

  // Sum initiative totals only (parents already include their stages).
  const totalActions = topLevelCampaigns.reduce((n, c) => n + (Number(c.action_count) || 0), 0);
  // `action_count` is an engagement counter: it moves once per official
  // engaged and again for every follow-up, so one person writing to two
  // senators and a representative moves it by three. It cannot be labelled as
  // people. When the exact participant count is available the tile shows that
  // and says "people"; otherwise it shows the counter and says "actions".
  const peopleKnown = portfolio !== null;
  const headlineCount = peopleKnown ? portfolio.participants : totalActions;
  const totalStories = topLevelCampaigns.reduce((n, c) => n + (Number(c.story_count) || 0), 0);
  // Portfolio scoreboard: outcomes judged against each campaign's goal.
  let wins = 0;
  let losses = 0;
  let ongoing = 0;
  for (const c of topLevelCampaigns) {
    if (!c.outcome) { ongoing += 1; continue; }
    const met = c.direction === 'oppose' ? c.outcome !== 'passed' : c.outcome === 'passed';
    if (met) wins += 1; else losses += 1;
  }

  const renderCampaignCard = (campaign: CampaignRow) => (
    <CampaignCard
      key={campaign.id}
      campaign={campaign}
      stages={stagesByParent.get(campaign.id as string) ?? []}
      isDemo={isDemo}
      bill={billPositions?.get(String(campaign.id)) ?? null}
      counts={counts?.[String(campaign.id)] ?? null}
    />
  );

  const { live, finished } = splitFinished(topLevelCampaigns);

  // Federal and state portfolios render as separate sections.
  //
  // Scope comes from target_level, not bill_state. bill_state is only ever
  // written for a state BILL campaign or a local one, so a state campaign
  // carrying no bill (an off-session budget ask, say) had a null bill_state
  // and fell into the federal section. It still names the state when it has
  // one, which is what gives the section its heading.
  // A campaign made of actions sits with its bill's level. With no bill it
  // sits with the level it was given, when it has one (a state budget ask
  // with no bill number still belongs with its state), and otherwise in a
  // plain "Campaigns" section.
  const isTopicRow = (c: CampaignRow) => c.campaign_type === 'topic';
  const scopeOf = (c: CampaignRow) =>
    isTopicRow(c)
      ? c.bill_level === 'state'
        ? 'state'
        : c.bill_level === 'federal'
          ? 'federal'
          : c.target_level === 'state' && c.bill_state
            ? 'state'
            : c.target_level === 'federal'
              ? 'federal'
              : 'none'
      : typeof c.target_level === 'string' && c.target_level
      ? c.target_level
      : c.bill_state
        ? 'state'
        : 'federal';
  const renderGroups = (list: CampaignRow[]) => {
    const federal = list.filter((c) => c.campaign_type !== 'storytelling' && scopeOf(c) === 'federal');
    const noBill = list.filter((c) => scopeOf(c) === 'none');
    const stateGroups = new Map<string, CampaignRow[]>();
    for (const c of list) {
      if (c.campaign_type === 'storytelling' || scopeOf(c) === 'federal' || scopeOf(c) === 'none') continue;
      const st = typeof c.bill_state === 'string' && c.bill_state ? c.bill_state : '';
      if (!stateGroups.has(st)) stateGroups.set(st, []);
      stateGroups.get(st)!.push(c);
    }
    const storytelling = list.filter((c) => c.campaign_type === 'storytelling');
    return (
      <>
        {federal.length > 0 && (
          <section className="mb-10">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">Campaigns to Congress</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">{federal.map(renderCampaignCard)}</div>
          </section>
        )}
        {[...stateGroups.entries()].map(([st, group]) => (
          <section key={st} className="mb-10">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">{st ? `Campaigns to the ${st} legislature` : 'Campaigns to state legislatures'}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">{group.map(renderCampaignCard)}</div>
          </section>
        ))}
        {noBill.length > 0 && (
          <section className="mb-10">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">Campaigns with no bill</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">{noBill.map(renderCampaignCard)}</div>
          </section>
        )}
        {storytelling.length > 0 && (
          <section className="mb-10">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">Story collections</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">{storytelling.map(renderCampaignCard)}</div>
          </section>
        )}
      </>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      {/* Stacked on a phone: side by side, the action buttons ran off the
          right edge and "All-campaign report" was cut in half. */}
      <div className="mb-8 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Campaigns</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            {displayName}
            {(wins + losses > 0) && (
              <span className="ml-2 text-sm">
                · Bills: <span className="font-semibold text-emerald-600 dark:text-emerald-400">{wins} ended as you asked</span>
                {losses > 0 && <> · <span className="font-semibold text-gray-500">{losses} did not</span></>}
                {ongoing > 0 && <> · {ongoing} with no outcome recorded</>}
              </span>
            )}
          </p>
        </div>
        {/* Settings and New campaign are in the workspace nav two rows up.
            Repeating them here put five controls above the fold competing
            with the campaign list. The demo keeps its own targets, since it
            has no nav to inherit them from. */}
        <div className="sm:shrink-0 flex flex-wrap items-center gap-2">
          {isDemo && (
            <Link href="/for-organizations#apply" className="text-sm font-medium px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
              Settings
            </Link>
          )}
          <Link href={isDemo ? '/demo/report' : '/dashboard/report'} className="text-sm font-medium px-4 py-2 rounded-lg border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors">
            All-campaign report
          </Link>
          {isDemo && (
            <Link href="/for-organizations#apply" className="text-sm font-medium px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors">
              + New campaign
            </Link>
          )}
        </div>
      </div>

      {!isDemo && topLevelCampaigns.length > 0 && (
        <div className="mb-6">
          <OrgAssistant />
        </div>
      )}

      {topLevelCampaigns.length > 0 && (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mb-8">
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-sm text-gray-500 dark:text-gray-400">Campaigns</p>
          <p className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mt-1">{topLevelCampaigns.length}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Actions are counted inside their campaign.</p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-sm text-gray-500 dark:text-gray-400">{peopleKnown ? 'People who took part' : 'Activity (estimate)'}</p>
          <p className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mt-1">{headlineCount.toLocaleString()}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {peopleKnown
              ? `Each person counted once across every campaign. ${counted(portfolio.messages, 'letter')} sent.`
              : 'This is an estimate. Reload the page to see the exact count.'}
          </p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-sm text-gray-500 dark:text-gray-400">Stories collected</p>
          <p className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mt-1">{totalStories.toLocaleString()}</p>
        </div>
      </div>
      )}

      {topLevelCampaigns.length === 0 ? (
        // First run: a new org lands here with no guidance otherwise. This
        // card disappears forever once the first campaign exists.
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-8 max-w-2xl mx-auto">
          {/* Identity first, and only while it is missing. A campaign copies
              the organization's name, logo and color at the moment it is
              created, so a first campaign made before any of that exists
              reaches supporters unbranded, and fixing it afterwards means
              editing each campaign. */}
          {!isDemo && !identityComplete && (
            <div className="mb-6 pb-6 border-b border-rule dark:border-gray-700">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-2">First</p>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Set up your organization</h2>
              <p className="text-gray-600 dark:text-gray-400 mb-4">
                Your logo, color and description. Every campaign you create carries them, so this is worth doing before the first one.
              </p>
              <Link href="/dashboard/settings" className="inline-block px-5 py-2.5 border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 text-sm font-medium rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20">
                Set up your organization
              </Link>
            </div>
          )}
          {!isDemo && !identityComplete && (
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-2">Then</p>
          )}
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Start your first campaign</h2>
          <p className="text-gray-600 dark:text-gray-400 mb-6">
            Create a campaign, then add actions to it. An action is one way to take part, such as letters to officials or story collection. Each action has its own link to share.
          </p>
          {!isDemo && (
            <Link href="/campaign/create" className="inline-block px-5 py-2.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg">
              + New campaign
            </Link>
          )}
        </div>
      ) : (
        <>
          {renderGroups(live)}
          {finished.length > 0 && (
            <section className="mb-10">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">Closed or decided</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">{finished.map(renderCampaignCard)}</div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
