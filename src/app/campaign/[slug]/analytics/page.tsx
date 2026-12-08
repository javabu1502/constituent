import { withOptionalColumns, STORY_EXTRA_COLUMNS } from '@/lib/optional-columns';
import type { Metadata } from 'next';
import { canActForCampaign } from '@/lib/org-context';
import { ActionSetupPanel, WhoGetsLettersCard } from '@/components/campaign/ActionSetupPanel';
import { CampaignHubTabs } from '@/components/campaign/CampaignHubTabs';
import { redirect, notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { CampaignAnalytics } from '@/components/campaign/CampaignAnalytics';
import { CampaignStages } from '@/components/campaign/CampaignStages';
import { BillStatusPanel } from '@/components/campaign/BillStatusPanel';
import { BillOutcomeControl } from '@/components/campaign/BillOutcomeControl';
import { actionBill, actionPosition } from '@/lib/action-bill';
import { WhipBoard } from '@/components/campaign/WhipBoard';
import { CoalitionPanel } from '@/components/campaign/CoalitionPanel';
import { CampaignTalkingPoints } from '@/components/campaign/CampaignTalkingPoints';
import { CampaignInsightsPanel } from '@/components/campaign/CampaignInsightsPanel';
import { getCachedInsights } from '@/lib/insights';
import { isDemoCampaign } from '@/lib/demo';
import { DemoBanner } from '@/components/demo/DemoBanner';
import { usageLabels } from '@/lib/story-usage';
import { findSenators } from '@/lib/legislators';
import { US_STATES } from '@/lib/constants';
import Link from 'next/link';
import { CampaignHubToolbar } from '@/components/campaign/CampaignHubToolbar';
import { SignatoryRolls } from '@/components/campaign/SignatoryRolls';
import { isCampaignClosed } from '@/lib/campaign-close';
import { withCurrentBranding } from '@/lib/campaign-branding';
import {
  isLetterBucket,
  isMessageRow,
  loadInitiative,
  peopleInWindow,
  personActivity,
  personKey,
  type CampaignLink,
} from '@/lib/campaign-counts';
import { isTopic } from '@/lib/campaign-actions';
import { fetchSharedLetters } from '@/lib/shared-letters';
import { decidedLabel } from '@/lib/campaign-phase';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('headline')
    .eq('slug', slug)
    .single();

  if (!campaign) {
    return { title: 'Campaign Not Found' };
  }

  return {
    title: `Campaign page - ${campaign.headline} | My Democracy`,
  };
}

export default async function CampaignAnalyticsPage({ params }: PageProps) {
  const { slug } = await params;

  const admin = createAdminClient();

  // Fetch campaign
  const { data: storedCampaign, error } = await admin
    .from('campaigns')
    .select('*')
    .eq('slug', slug)
    .single();

  if (error || !storedCampaign) {
    notFound();
  }
  // The organisation's branding as it is now, not as it was at creation.
  const campaign = await withCurrentBranding(admin, storedCampaign);

  // Owner sees the full editable page. Anyone else gets a read-only view of
  // demo campaigns only (public org-backend demo); otherwise auth as before.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isOwner = !!user && (await canActForCampaign(user.id, campaign));
  const isDemo = !isOwner && isDemoCampaign(campaign);
  if (!isOwner && !isDemo) {
    if (!user) redirect('/login');
    redirect(`/campaign/${slug}`);
  }

  const closed = isCampaignClosed(campaign.status);
  const { data: stepRows } = isOwner
    ? await admin.from('campaigns').select('id').eq('parent_campaign_id', campaign.id)
    : { data: [] as { id: string }[] };
  const stepCount = (stepRows ?? []).length;
  const closedNotice = closed ? (
    <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
      {campaign.campaign_type === 'storytelling'
        ? 'This campaign is closed. It is no longer collecting stories.'
        : campaign.campaign_type === 'topic'
          ? 'This campaign is closed. Its actions are closed too.'
          : 'This campaign is closed. It is no longer collecting letters.'}{' '}
      Everything it collected is still here.
    </p>
  ) : null;

  // AI-themed insights panel (owner-only). Reads the cached snapshot here;
  // generation happens on demand via the panel's button. Storytelling themes
  // stories, everything else themes the constituent messages.
  const insightsKind = campaign.campaign_type === 'storytelling' ? 'stories' : 'messages';
  const cachedInsights = await getCachedInsights(campaign.id, insightsKind);
  const insightsPanel = (
    <CampaignInsightsPanel
      slug={slug}
      initial={cachedInsights?.insights ?? null}
      initialStale={cachedInsights?.stale ?? false}
      kind={insightsKind}
      readOnly={isDemo}
    />
  );

  // ----- Storytelling campaigns: running count + non-identifying subjects -----
  if (campaign.campaign_type === 'storytelling') {
    const [{ data: subjectRows }, { data: storyRowsRaw }] = await Promise.all([
      admin
        .from('story_subjects')
        .select('title, created_at')
        .eq('campaign_id', campaign.id)
        .order('created_at', { ascending: false })
        .limit(100),
      // The summary and quote columns arrive with a migration; read without
      // them until it has run.
      withOptionalColumns((withExtra) =>
        admin
          .from('stories')
          // Include revoked so the collector is flagged (content hidden below).
          .select<string, Record<string, unknown>>(`id, created_at, attribution_level, storyteller_name, storyteller_email, city, state, title, body, body_en, language, status, edited_at, consent_usage_snapshot, shared_reps${withExtra ? ', ' + STORY_EXTRA_COLUMNS : ''}`)
          .eq('campaign_id', campaign.id)
          .in('status', ['active', 'revoked'])
          .order('created_at', { ascending: false })
          .limit(200),
      ),
    ]);
    const storyRows = storyRowsRaw as Array<Record<string, unknown>> | null;

    // Normalize "NV" / "Nevada" to a two-letter code.
    const stateCodeOf = (raw: string | null): string | null => {
      if (!raw) return null;
      const t = raw.trim();
      if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
      const match = US_STATES.find((s) => s.name.toLowerCase() === t.toLowerCase());
      return match?.code ?? null;
    };

    type StoryRep = { name: string; title: string | null; party: string | null; state: string | null; level: string; inferred: boolean };

    // Fallback for stories submitted before shared_reps existed (or where the
    // rep lookup failed): a state alone pins down its two US senators exactly.
    const senatorCache = new Map<string, StoryRep[]>();
    const senatorsFor = (code: string): StoryRep[] => {
      let cached = senatorCache.get(code);
      if (!cached) {
        try {
          cached = findSenators(code).map((o) => ({
            name: o.name,
            title: o.title || 'U.S. Senator',
            party: o.party || null,
            state: o.state || code,
            level: 'federal',
            inferred: true,
          }));
        } catch {
          cached = [];
        }
        senatorCache.set(code, cached);
      }
      return cached;
    };

    const officialAgg = new Map<string, { name: string; title: string | null; party: string | null; state: string | null; level: string; story_count: number; inferred: boolean }>();

    const { data: useRows } = await admin
      .from('story_uses')
      .select('id, story_id, use_type, note, status, created_at, responded_at')
      .eq('campaign_id', campaign.id)
      .order('created_at', { ascending: false })
      .limit(1000);
    const usesByStory = new Map<string, Array<{ id: string; use_type: string; note: string; status: 'logged' | 'requested' | 'approved' | 'declined'; created_at: string; responded_at: string | null }>>();
    for (const u of useRows || []) {
      const list = usesByStory.get(u.story_id as string) ?? [];
      list.push({ id: u.id as string, use_type: u.use_type as string, note: u.note as string, status: u.status as 'logged' | 'requested' | 'approved' | 'declined', created_at: u.created_at as string, responded_at: (u.responded_at as string | null) ?? null });
      usesByStory.set(u.story_id as string, list);
    }

    const stories = (storyRows || []).map((s) => {
      const level = s.attribution_level as 'named' | 'first_name_only' | 'anonymous';
      const revoked = (s.status as string) === 'revoked';
      const snapshot = (s.consent_usage_snapshot ?? {}) as { granted_uses?: string[] };
      const grantedValues = snapshot.granted_uses ?? [];

      // Officials representing this storyteller: exact when shared at submit
      // time, otherwise inferred senators from the shared state.
      // An anonymous storyteller is anonymous everywhere. Inferring their
      // senators from a stored state, or showing the state at all, narrows
      // them to a place they asked not to be placed in. The CSV already
      // withheld both; this page did not.
      const anon = level === 'anonymous';
      let reps: StoryRep[] = [];
      if (!revoked && !anon) {
        const shared = s.shared_reps as Array<{ name?: string; title?: string | null; party?: string | null; state?: string | null; level?: string | null }> | null;
        if (Array.isArray(shared) && shared.length > 0) {
          reps = shared
            .filter((r) => typeof r?.name === 'string' && r.name)
            .map((r) => ({ name: r.name as string, title: r.title ?? null, party: r.party ?? null, state: r.state ?? null, level: r.level ?? 'federal', inferred: false }));
        } else {
          const code = stateCodeOf((s.state as string | null) ?? null);
          if (code) reps = senatorsFor(code);
        }
        for (const r of reps) {
          const key = `${r.name}|${r.state ?? ''}`;
          const existing = officialAgg.get(key);
          if (existing) {
            existing.story_count += 1;
            existing.inferred = existing.inferred && r.inferred;
          } else {
            officialAgg.set(key, { name: r.name, title: r.title, party: r.party, state: r.state, level: r.level, story_count: 1, inferred: r.inferred });
          }
        }
      }

      return {
        id: s.id as string,
        created_at: s.created_at as string,
        attribution_level: level,
        display_name: level === 'anonymous' ? 'Anonymous' : ((s.storyteller_name as string | null) || 'Unnamed'),
        // Revoked stories expose no content or identity.
        city: revoked || anon ? null : ((s.city as string | null) ?? null),
        state: revoked || anon ? null : ((s.state as string | null) ?? null),
        // Never on the demo. That page has no sign-in in front of it, so an
        // address sent here is public in the page source whatever the UI
        // chooses to render. Hiding the button was not enough: the seeded
        // addresses were still shipped to every anonymous visitor.
        email: isDemo || revoked || anon ? null : ((s.storyteller_email as string | null) ?? null),
        title: revoked ? null : ((s.title as string | null) ?? null),
        body: revoked ? '' : ((s.body as string | null) ?? ''),
        body_en: revoked ? null : ((s.body_en as string | null) ?? null),
        summary: revoked ? null : ((s.summary as string | null | undefined) ?? null),
        pull_quote: revoked ? null : ((s.pull_quote as string | null | undefined) ?? null),
        language: ((s.language as string | null) ?? 'en'),
        granted_uses: revoked ? [] : usageLabels(grantedValues),
        granted_use_values: revoked ? [] : grantedValues,
        officials: reps.map((r) => r.name),
        revoked,
        edited_at: (s.edited_at as string | null) ?? null,
        uses: revoked ? [] : (usesByStory.get(s.id as string) ?? []),
      };
    });

    const storyAnalytics = {
      kind: 'storytelling' as const,
      // Active rows when the fetch was not capped; the running count otherwise.
      total_stories: (storyRows || []).length < 200 ? (storyRows || []).filter((s) => (s.status as string) === 'active').length : (campaign.story_count || 0),
      campaign_slug: campaign.slug as string,
      subjects: (subjectRows || []).map((s) => ({ title: s.title as string, created_at: s.created_at as string })),
      stories,
      officials: Array.from(officialAgg.values()).sort((a, b) => b.story_count - a.story_count),
    };

    // A top-level story campaign shows the same totals line as any campaign,
    // from the same counts. An action under a campaign shows its back-link.
    let storyTotals: { participants: number; stories: number; messages: number; signatures: number } | null = null;
    if (!campaign.parent_campaign_id) {
      const loaded = await loadInitiative(admin, { id: campaign.id as string, slug: campaign.slug as string }, []);
      storyTotals = loaded.summary;
    }

    return (
      <div className="max-w-5xl mx-auto px-4 py-8">
        {isDemo && <DemoBanner />}
        <div className="mb-6">
          <Link href={isDemo ? '/demo/dashboard' : '/dashboard'} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
            &larr; Campaigns
          </Link>
        </div>
        <div className="mb-8 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{campaign.headline}</h1>
            {storyTotals && (
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
                {storyTotals.participants.toLocaleString()} {storyTotals.participants === 1 ? 'person' : 'people'} took part · {storyTotals.stories.toLocaleString()} {storyTotals.stories === 1 ? 'story' : 'stories'} collected
                {storyTotals.messages > 0 && <> · {storyTotals.messages.toLocaleString()} letter{storyTotals.messages === 1 ? '' : 's'} sent</>}
                {storyTotals.signatures > 0 && <> · {storyTotals.signatures.toLocaleString()} {storyTotals.signatures === 1 ? 'signature' : 'signatures'}</>}
              </p>
            )}
          </div>
        </div>
        {isOwner ? (
          <CampaignHubToolbar
            slug={slug}
            headline={campaign.headline}
            closed={closed}
            stepCount={0}
            isStory
            isStep={!!campaign.parent_campaign_id}
          />
        ) : (
          <Link href={`/campaign/${slug}/report`} className="inline-block mb-6 text-sm font-medium px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors">
            Campaign report
          </Link>
        )}
        {closedNotice}
        {/* An action links back to its campaign; a top-level campaign lists its actions. */}
        <CampaignStages
          isDemo={isDemo}
          campaign={{
            id: campaign.id,
            slug,
            headline: campaign.headline,
            parent_campaign_id: campaign.parent_campaign_id ?? null,
            campaign_type: 'storytelling',
            is_official: campaign.is_official ?? null,
          }}
        />
        {/* No coalition/outcome tracking here: storytelling campaigns collect
            stories, they don't whip a bill to an outcome. */}
        <CampaignAnalytics analytics={storyAnalytics} campaignName={campaign.headline} insightsPanel={insightsPanel} isDemo={isDemo} />
      </div>
    );
  }

  // ----- Advocacy campaigns: action/message analytics -----
  // A parent campaign's analytics cover the whole initiative — its own
  // activity plus every stage's, matching the impact report's roll-up.
  const { data: childCampaigns } = await admin
    .from('campaigns')
    .select('id, slug, target_filter, campaign_type')
    .eq('parent_campaign_id', campaign.id);
  const countLinks: CampaignLink[] = [
    { id: campaign.id as string, slug: campaign.slug as string },
    ...(childCampaigns ?? []).map((c) => ({ id: c.id as string, slug: c.slug as string, parent_campaign_id: campaign.id as string })),
  ];
  const analyticsCampaignIds = countLinks.map((l) => l.id);

  // Which letters the sender shared with the organization. Only a yes or no
  // goes to the page. The text is read one letter at a time, when the owner asks.
  const sharedLetterIds = isOwner && campaign.is_official === false
    ? await fetchSharedLetters(admin, analyticsCampaignIds, true)
    : new Map<string, string>();

  // An action belongs to a bill. Its page should say which, and link back.
  const { data: parentCampaign } = campaign.parent_campaign_id
    ? await admin
        .from('campaigns')
        .select('slug, headline, direction, bill_ref, bill_level, bill_state, bill_title, bill_url, outcome')
        .eq('id', campaign.parent_campaign_id)
        .maybeSingle()
    : { data: null };

  // The whip board replaces the officials panel wherever it can build a
  // roster (state campaigns, or a committee-targeted stage). Elsewhere the
  // classic officials panel stays.
  const hasBill = !!(campaign.bill_ref || campaign.bill_number);
  // How it ended, when it has: the outcome the organisation recorded, or a
  // closed campaign. Null while the campaign is open. A step with no outcome
  // of its own takes its parent's, since the bill is the same bill.
  // An action about a bill of its own has its own outcome, never its campaign's.
  const ownBillAction = !!campaign.parent_campaign_id && campaign.campaign_type !== 'storytelling' && actionBill(campaign, parentCampaign).own;
  // An action on its campaign's bill takes the campaign's position; one on its own keeps its own.
  const position = campaign.parent_campaign_id ? actionPosition(campaign, parentCampaign).direction : campaign.direction;
  const finished = decidedLabel({
    status: campaign.status,
    outcome: campaign.outcome ?? (ownBillAction ? null : parentCampaign?.outcome ?? null),
    direction: position,
  });
  // A campaign made of actions has no letters of its own, so no vote count and
  // no letter panels here; those live on its letter actions.
  const topic = isTopic(campaign.campaign_type);
  const hasWhipBoard =
    // A campaign made of actions counts votes on its bill like any other.
    // It was left out when that kind was added, so a new bill campaign had
    // nowhere to record where legislators stand.
    !campaign.parent_campaign_id && campaign.campaign_type !== 'storytelling' && hasBill;

  // One read, one set of rules. Every number on this page is computed from
  // these rows by the same function the dashboard, the steps list and both
  // reports use, so the same campaign reads the same everywhere.
  const { counted, summary } = await loadInitiative(
    admin,
    { id: campaign.id as string, slug: campaign.slug as string },
    (childCampaigns ?? []).map((c) => ({ id: c.id as string, slug: c.slug as string })),
  );
  const people = personActivity(counted);

  // Daily and weekly momentum: people, not visits.
  const now = Date.now();
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
  const dayPeople = new Map<string, Set<string>>();
  for (const r of counted) {
    if (r.bucket === 'failed' || !r.created_at) continue;
    if (new Date(r.created_at).getTime() < thirtyDaysAgo) continue;
    const date = new Date(r.created_at).toISOString().split('T')[0];
    const set = dayPeople.get(date) ?? new Set<string>();
    set.add(personKey(r));
    dayPeople.set(date, set);
  }
  const dailyCounts: Record<string, number> = {};
  for (const [date, set] of dayPeople) dailyCounts[date] = set.size;
  const thisWeek = peopleInWindow(counted, now - 7 * 24 * 60 * 60 * 1000, now + 1);
  const prevWeek = peopleInWindow(counted, now - 14 * 24 * 60 * 60 * 1000, now - 7 * 24 * 60 * 60 * 1000);

  // How letters were sent, and how far each got. Letters only, so the parts
  // add up to "Letters sent" at the top.
  const deliveryBreakdown: Record<string, number> = {};
  for (const d of summary.deliveryMethods) deliveryBreakdown[d.method] = d.count;
  const statusBreakdown: Record<string, number> = {};
  for (const r of counted) {
    if (!isLetterBucket(r.bucket)) continue;
    const status = r.delivery_status || 'unknown';
    statusBreakdown[status] = (statusBreakdown[status] || 0) + 1;
  }

  // Officials written to: the full count, and the longest list of letters.
  const OFFICIALS_SHOWN = 15;
  const officialsContacted = summary.topOfficials
    .slice(0, OFFICIALS_SHOWN)
    .map((o) => ({ name: o.name, party: o.party, level: o.level, chamber: o.chamber, count: o.letters }));
  const partySplit: Record<string, number> = {};
  if (summary.parties.democratic) partySplit.Democratic = summary.parties.democratic;
  if (summary.parties.republican) partySplit.Republican = summary.parties.republican;
  if (summary.parties.other) partySplit.Other = summary.parties.other;

  const topStates = summary.states.slice(0, 10).map((s) => ({ state: s.state, count: s.people }));
  const topCities = summary.cities.slice(0, 10).map((c) => ({ city: c.city, state: c.state, count: c.people }));

  // Recent activity pulse: first name + last initial only.
  const recentActions = [...people]
    .sort((a, b) => b.lastMs - a.lastMs)
    .slice(0, 8)
    .map((p) => {
      const parts = (p.name || '').split(/\s+/).filter(Boolean);
      const display = parts.length === 0
        ? 'Someone'
        : parts.length === 1
          ? parts[0]
          : `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`;
      return { name: display, city: p.city, state: p.state, messages_sent: p.letters, created_at: new Date(p.lastMs).toISOString() };
    });

  const totalMessages = summary.messages;
  const totalActions = summary.participants;
  // The stories segment shows once the campaign has a story action or a story.
  // A sign-on letter is signed, not written to officials, so its header leads
  // with signatures and shows letters only when some were sent.
  const isSignon = campaign.campaign_type === 'signon';
  const showLetters = isSignon
    ? summary.messages > 0
    : !topic || summary.messages > 0 || (childCampaigns ?? []).some((c) => c.campaign_type === 'advocacy');
  const showSignatures = summary.signatures > 0 || isSignon || (childCampaigns ?? []).some((c) => c.campaign_type === 'signon');
  const showStories = summary.stories > 0 || (childCampaigns ?? []).some((c) => c.campaign_type === 'storytelling');

  const analytics = {
    kind: 'advocacy' as const,
    total_actions: totalActions,
    total_messages: totalMessages,
    states_represented: summary.states.map((s) => s.state),
    daily_counts: dailyCounts,
    this_week: thisWeek,
    prev_week: prevWeek,
    delivery_breakdown: deliveryBreakdown,
    status_breakdown: statusBreakdown,
    party_split: partySplit,
    top_states: topStates,
    top_cities: topCities,
    officials_total: summary.officials,
    letters_note: {
      calls: summary.calls,
      copied_or_form: summary.copiedOrFormOpened,
      failed: summary.notDelivered,
    },
    officials_contacted: officialsContacted,
    recent_actions: recentActions,
    cities_count: summary.cities.length,
    avg_messages_per_action: totalActions > 0 ? Math.round((totalMessages / totalActions) * 10) / 10 : 0,
    // Where participants landed. Only official weigh-ins run the stance step, so
    // this is 0/0 (hidden) for directional user campaigns.
    stance_split: {
      support: Number(campaign.support_count) || 0,
      oppose: Number(campaign.oppose_count) || 0,
    },
    campaign_slug: campaign.slug as string,
    // Individual rows for the browser + CSV export ("dig deeper"): the same
    // counted rows as above, so no drafts and no test sends. Letters, calls,
    // copies and failed deliveries each carry their own plain status.
    messages: counted
      .filter(isMessageRow)
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
      .map((m) => ({
      created_at: m.created_at as string,
      id: String(m.id),
      shared: !!sharedLetterIds.get(String(m.id)),
      name: m.advocate_name ?? null,
      city: m.advocate_city ?? null,
      state: m.advocate_state ?? null,
      official: m.legislator_name ?? null,
      party: m.legislator_party ?? null,
      method: m.delivery_method ?? null,
      status: m.delivery_status ?? null,
      // The letter text is not sent with the page. A shared row gets a
      // "Read letter" control that asks for that one letter.
    })),
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {isDemo && <DemoBanner />}
      <div className="mb-6">
        <Link
          href={isDemo ? '/demo/dashboard' : '/dashboard'}
          className="text-sm text-purple-600 dark:text-purple-400 hover:underline"
        >
          &larr; Campaigns
        </Link>
      </div>

      <div className="mb-8 flex items-start justify-between gap-3">
        <div>
          {parentCampaign && (
            <Link
              href={`/campaign/${parentCampaign.slug}/analytics`}
              className="text-sm text-gray-500 dark:text-gray-400 hover:text-purple-700 dark:hover:text-purple-300"
            >
              &larr; {parentCampaign.bill_ref || parentCampaign.headline}
              {parentCampaign.bill_ref ? ` · ${parentCampaign.headline}` : ''}
            </Link>
          )}
          {/* The bill number is the name an organiser knows this by. A step
              is known by its own headline, under the bill above it. */}
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white mt-1">
            {campaign.parent_campaign_id ? campaign.headline : campaign.bill_ref || campaign.headline}
          </h1>
          {!campaign.parent_campaign_id && campaign.bill_ref && (
            <p className="text-gray-700 dark:text-gray-300 mt-1">{campaign.headline}</p>
          )}
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
            {totalActions.toLocaleString()} {totalActions === 1 ? 'person' : 'people'} took part
            {showLetters && <> · {totalMessages.toLocaleString()} letter{totalMessages === 1 ? '' : 's'} sent</>}
            {showStories && <> · {summary.stories.toLocaleString()} {summary.stories === 1 ? 'story' : 'stories'} collected</>}
            {showSignatures && <> · {summary.signatures.toLocaleString()} {summary.signatures === 1 ? 'signature' : 'signatures'}</>}
            {finished && (
              <span className="ml-2 px-2.5 py-1 text-xs font-medium rounded-full bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                {finished}
              </span>
            )}
          </p>
        </div>
      </div>

      {isOwner ? (
        <CampaignHubToolbar
          slug={slug}
          headline={campaign.headline}
          closed={closed}
          stepCount={stepCount}
          isStory={false}
          isStep={!!campaign.parent_campaign_id}
          canEditAction={isSignon}
          participantsCsv={!campaign.parent_campaign_id && campaign.is_official === false}
        />
      ) : (
        <Link href={`/campaign/${slug}/report`} className="inline-block mb-6 text-sm font-medium px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors">
          Campaign report
        </Link>
      )}
      {closedNotice}
      {isOwner && isSignon && (
        <div className="mb-6">
          <SignatoryRolls slug={campaign.slug} targetLevel={campaign.target_level ?? campaign.bill_level ?? null} />
        </div>
      )}

      {/* An action links back to its campaign, above its own details. */}
      {parentCampaign && (
        <div className="mb-6 p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-800 dark:text-blue-300">
          This is an action in{' '}
          <Link href={`/campaign/${parentCampaign.slug}/analytics`} className="font-semibold underline hover:no-underline">
            {parentCampaign.headline}
          </Link>
          . Its results count toward that campaign.
        </div>
      )}

      {campaign.parent_campaign_id && !isSignon && (
        <ActionSetupPanel
          campaign={{
            headline: campaign.headline,
            ask: campaign.ask ?? null,
            stage_goal: campaign.stage_goal ?? null,
            message_template: campaign.message_template ?? null,
            target_filter: (campaign.target_filter as Record<string, unknown> | null) ?? null,
            target_level: campaign.target_level ?? null,
            bill_state: campaign.bill_state ?? null,
            bill_ref: campaign.bill_ref ?? null,
            direction: position ?? null,
          }}
          parentBillRef={parentCampaign?.bill_ref ?? null}
          slug={slug}
          readOnly={isDemo}
        />
      )}

      {/* Four places, each named for what an organiser goes there for: what
          supporters can do, who did it, where the bill stands, and how each
          official is leaning. An action shows only the ones that are its own. */}
      <CampaignHubTabs
        tabs={[
          {
            id: 'actions',
            label: 'Actions',
            panel: campaign.parent_campaign_id ? null : (
              <>
                <CampaignStages
                  isDemo={isDemo}
                  campaign={{
                    id: campaign.id,
                    slug,
                    headline: campaign.headline,
                    parent_campaign_id: null,
                    campaign_type: campaign.campaign_type ?? null,
                    is_official: campaign.is_official ?? null,
                    direction: position ?? null,
                    bill_level: campaign.bill_level ?? null,
                    bill_state: campaign.bill_state ?? null,
                    bill_ref: campaign.bill_ref ?? null,
                    target_level: campaign.target_level ?? null,
                  }}
                />

      {/* The main campaign's own link writes letters too. Its page never said
          to whom, while every action's page did. */}
      {!campaign.parent_campaign_id && !topic && !isSignon && campaign.campaign_type !== 'storytelling' && (
        <div className="mb-8">
          <WhoGetsLettersCard
            campaign={{
              target_filter: (campaign.target_filter as Record<string, unknown> | null) ?? null,
              target_level: campaign.target_level ?? null,
              bill_state: campaign.bill_state ?? null,
            }}
            hasParent={false}
            slug={slug}
            readOnly
            caption="For the general action. Each other action has its own list on its page."
          />
        </div>
      )}

                {!topic && campaign.message_template && (
                  <CampaignTalkingPoints
                    template={campaign.message_template}
                    orgName={campaign.org_name ?? null}
                    accent={campaign.brand_color ?? null}
                    subtitle="These are the points your campaign gives supporters."
                  />
                )}
              </>
            ),
          },
          {
            id: 'people',
            label: 'Who took part',
            // A sign-on letter with nothing sent has its signers above.
            panel: isSignon && summary.messages === 0 ? null : (
              <CampaignAnalytics
                analytics={analytics}
                campaignName={campaign.headline}
                insightsPanel={insightsPanel}
                hideOfficialsPanel={hasWhipBoard}
                isDemo={isDemo}
              />
            ),
          },
          {
            id: 'bill',
            label: campaign.parent_campaign_id ? 'Bill' : hasBill ? 'Bill and partners' : 'Partners',
            panel: campaign.parent_campaign_id && !ownBillAction ? null : (
              <>
                {!finished && (
                  <BillStatusPanel
                    suggestNext={!campaign.parent_campaign_id}
                    isDemo={isDemo}
                    finished={finished}
                    campaign={{
                      id: campaign.id,
                      slug,
                      headline: campaign.headline,
                      bill_ref: campaign.bill_ref ?? null,
                      bill_level: campaign.bill_level ?? null,
                      bill_state: campaign.bill_state ?? null,
                      bill_congress: campaign.bill_congress ?? null,
                      bill_type: campaign.bill_type ?? null,
                      bill_number: campaign.bill_number ?? null,
                      target_level: campaign.target_level ?? null,
                    }}
                  />
                )}
                {!campaign.parent_campaign_id && <CoalitionPanel slug={slug} initialOutcome={campaign.outcome ?? null} isDemo={isDemo} />}
                {ownBillAction && (
                  <div className="mb-8 rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800 p-5">
                    <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Bill outcome</h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                      This action is about {campaign.bill_ref}, not the campaign&apos;s bill. How it ended is recorded here and shown on your reports.
                    </p>
                    <BillOutcomeControl slug={slug} initialOutcome={campaign.outcome ?? null} isDemo={isDemo} label={`How ${campaign.bill_ref} ended:`} />
                  </div>
                )}
              </>
            ),
          },
          {
            id: 'whip',
            label: 'Vote count',
            panel: hasWhipBoard ? <WhipBoard slug={slug} isDemo={isDemo} finished={finished} /> : null,
          },
        ]}
      />
    </div>
  );
}
