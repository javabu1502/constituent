import type { Metadata } from 'next';
import { canActForCampaign } from '@/lib/org-context';
import { ActionSetupPanel } from '@/components/campaign/ActionSetupPanel';
import { LetterAnatomyPanel } from '@/components/campaign/LetterAnatomyPanel';
import { CampaignHubTabs } from '@/components/campaign/CampaignHubTabs';
import { redirect, notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { CampaignAnalytics } from '@/components/campaign/CampaignAnalytics';
import { CampaignStages } from '@/components/campaign/CampaignStages';
import { BillStatusPanel } from '@/components/campaign/BillStatusPanel';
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
import { getInitiativeCounts } from '@/lib/campaign-counts';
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
    title: `Campaign hub - ${campaign.headline} | My Democracy`,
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
    const [{ data: subjectRows }, { data: storyRows }] = await Promise.all([
      admin
        .from('story_subjects')
        .select('title, created_at')
        .eq('campaign_id', campaign.id)
        .order('created_at', { ascending: false })
        .limit(100),
      admin
        .from('stories')
        // Include revoked so the collector is flagged (content hidden below).
        .select('id, created_at, attribution_level, storyteller_name, storyteller_email, city, state, title, body, body_en, language, status, edited_at, consent_usage_snapshot, shared_reps')
        .eq('campaign_id', campaign.id)
        .in('status', ['active', 'revoked'])
        .order('created_at', { ascending: false })
        .limit(200),
    ]);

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

    return (
      <div className="max-w-5xl mx-auto px-4 py-8">
        {isDemo && <DemoBanner />}
        <div className="mb-6">
          <Link href={isDemo ? '/demo/dashboard' : '/dashboard'} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
            &larr; Back to Dashboard
          </Link>
        </div>
        <div className="mb-8 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Campaign hub</h1>
            <p className="text-gray-600 dark:text-gray-400 mt-1">{campaign.headline}</p>
          </div>
        </div>
        {isOwner ? (
          <CampaignHubToolbar
            slug={slug}
            headline={campaign.headline}
            closed={closed}
            stepCount={0}
            isStory
            isStep={false}
          />
        ) : (
          <Link href={`/campaign/${slug}/report`} className="inline-block mb-6 text-sm font-medium px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors">
            Impact report
          </Link>
        )}
        {closedNotice}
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
    .select('id, target_filter')
    .eq('parent_campaign_id', campaign.id);
  const analyticsCampaignIds = [campaign.id, ...(childCampaigns ?? []).map((c) => c.id as string)];

  // An action belongs to a bill. Its page should say which, and link back.
  const { data: parentCampaign } = campaign.parent_campaign_id
    ? await admin
        .from('campaigns')
        .select('slug, headline, bill_ref, outcome')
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
  const finished = decidedLabel({
    status: campaign.status,
    outcome: campaign.outcome ?? parentCampaign?.outcome ?? null,
    direction: campaign.direction,
  });
  const hasWhipBoard =
    !campaign.parent_campaign_id && campaign.campaign_type !== 'storytelling' && hasBill;

  const [messagesResult, actionsResult] = await Promise.all([
    admin
      .from('messages')
      .select('advocate_name, delivery_method, delivery_status, legislator_name, legislator_party, legislator_level, legislator_chamber, advocate_city, advocate_state, message_body, created_at')
      .in('campaign_id', analyticsCampaignIds)
      .order('created_at', { ascending: false })
      .limit(10000),
    admin
      .from('campaign_actions')
      .select('participant_name, participant_city, participant_state, messages_sent, created_at')
      .in('campaign_id', analyticsCampaignIds)
      .order('created_at', { ascending: false })
      .limit(10000),
  ]);

  const campaignMessages = messagesResult.data || [];
  const actions = actionsResult.data || [];

  // Daily counts (last 30 days) + weekly momentum
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const dailyCounts: Record<string, number> = {};
  let thisWeek = 0;
  let prevWeek = 0;
  for (const action of actions) {
    const ts = new Date(action.created_at).getTime();
    if (ts >= thirtyDaysAgo) {
      const date = new Date(action.created_at).toISOString().split('T')[0];
      dailyCounts[date] = (dailyCounts[date] || 0) + 1;
    }
    if (ts >= sevenDaysAgo) thisWeek += 1;
    else if (ts >= fourteenDaysAgo) prevWeek += 1;
  }

  // Delivery breakdown (how) + outcome breakdown (how far it got)
  const deliveryBreakdown: Record<string, number> = {};
  const statusBreakdown: Record<string, number> = {};
  for (const msg of campaignMessages) {
    const method = msg.delivery_method || 'unknown';
    deliveryBreakdown[method] = (deliveryBreakdown[method] || 0) + 1;
    const status = msg.delivery_status || 'unknown';
    statusBreakdown[status] = (statusBreakdown[status] || 0) + 1;
  }

  // Officials contacted — which lawmakers this campaign's messages went to,
  // with level/chamber so the creator can see where pressure is landing.
  const officialCounts = new Map<string, { name: string; party: string | null; level: string | null; chamber: string | null; count: number }>();
  for (const msg of campaignMessages) {
    const name = (msg.legislator_name || '').trim();
    if (!name) continue;
    const existing = officialCounts.get(name);
    if (existing) {
      existing.count += 1;
    } else {
      officialCounts.set(name, {
        name,
        party: msg.legislator_party || null,
        level: msg.legislator_level || null,
        chamber: msg.legislator_chamber || null,
        count: 1,
      });
    }
  }
  const officialsContacted = Array.from(officialCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);

  // Party split of contacted officials' messages (is the pressure bipartisan?)
  const partySplit: Record<string, number> = {};
  for (const msg of campaignMessages) {
    const p = (msg.legislator_party || '').trim();
    if (!p) continue;
    partySplit[p] = (partySplit[p] || 0) + 1;
  }

  // Top states + cities (reach)
  const stateCounts: Record<string, number> = {};
  const cityCounts = new Map<string, { city: string; state: string | null; count: number }>();
  for (const action of actions) {
    const state = action.participant_state;
    if (state) stateCounts[state] = (stateCounts[state] || 0) + 1;
    const city = (action.participant_city || '').trim();
    if (city) {
      const key = `${city.toLowerCase()}|${state ?? ''}`;
      const existing = cityCounts.get(key);
      if (existing) existing.count += 1;
      else cityCounts.set(key, { city, state: state ?? null, count: 1 });
    }
  }
  const topStates = Object.entries(stateCounts)
    .map(([state, count]) => ({ state, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  const topCities = Array.from(cityCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // Recent activity pulse — first name + last initial only.
  const recentActions = actions.slice(0, 8).map((a) => {
    const raw = (a.participant_name || '').trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    const display = parts.length === 0
      ? 'Someone'
      : parts.length === 1
        ? parts[0]
        : `${parts[0]} ${parts[parts.length - 1].charAt(0)}.`;
    return {
      name: display,
      city: a.participant_city ?? null,
      state: a.participant_state ?? null,
      messages_sent: Number(a.messages_sent) || 0,
      created_at: a.created_at as string,
    };
  });

  // The headline numbers come from the shared counting module so they match
  // the dashboard, the manage page and the reports: messages sent (not drafts
  // or failed deliveries) and distinct people, across the campaign and its
  // steps. The row lists above still feed the breakdowns, which is why the
  // status breakdown can show failures the headline leaves out.
  const initiativeCounts = await getInitiativeCounts(admin, campaign.id);
  const totalMessages = initiativeCounts.messages;
  const totalActions = initiativeCounts.participants;

  const analytics = {
    kind: 'advocacy' as const,
    total_actions: totalActions,
    total_messages: totalMessages,
    states_represented: Object.keys(stateCounts),
    daily_counts: dailyCounts,
    this_week: thisWeek,
    prev_week: prevWeek,
    delivery_breakdown: deliveryBreakdown,
    status_breakdown: statusBreakdown,
    party_split: partySplit,
    top_states: topStates,
    top_cities: topCities,
    officials_contacted: officialsContacted,
    recent_actions: recentActions,
    cities_count: cityCounts.size,
    avg_messages_per_action: totalActions > 0 ? Math.round((totalMessages / totalActions) * 10) / 10 : 0,
    // Where participants landed. Only official weigh-ins run the stance step, so
    // this is 0/0 (hidden) for directional user campaigns.
    stance_split: {
      support: Number(campaign.support_count) || 0,
      oppose: Number(campaign.oppose_count) || 0,
    },
    campaign_slug: campaign.slug as string,
    // Individual messages for the browser + CSV export ("dig deeper").
    messages: campaignMessages.map((m) => ({
      created_at: m.created_at as string,
      name: (m.advocate_name as string | null) ?? null,
      city: (m.advocate_city as string | null) ?? null,
      state: (m.advocate_state as string | null) ?? null,
      official: (m.legislator_name as string | null) ?? null,
      party: (m.legislator_party as string | null) ?? null,
      method: (m.delivery_method as string | null) ?? null,
      status: (m.delivery_status as string | null) ?? null,
      // The message text is deliberately NOT sent to the organization's
      // browser. See the note in MessageBrowser: the privacy policy promises
      // a constituent's letter is never handed to a political organization,
      // and nothing at the point of collection says otherwise.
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
          &larr; Back to Dashboard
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
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white mt-1">Campaign hub</h1>
          {/* The bill number is the name an organiser knows this by. A step
              is known by its own headline, under the bill above it. */}
          <p className="text-lg font-semibold text-gray-900 dark:text-white mt-1">
            {campaign.parent_campaign_id ? campaign.headline : campaign.bill_ref || campaign.headline}
          </p>
          {!campaign.parent_campaign_id && campaign.bill_ref && (
            <p className="text-gray-700 dark:text-gray-300 mt-1">{campaign.headline}</p>
          )}
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
            {totalActions.toLocaleString()} {totalActions === 1 ? 'person' : 'people'} took part · {totalMessages.toLocaleString()} letter{totalMessages === 1 ? '' : 's'} sent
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
          participantsCsv={!campaign.parent_campaign_id && campaign.is_official === false}
        />
      ) : (
        <Link href={`/campaign/${slug}/report`} className="inline-block mb-6 text-sm font-medium px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors">
          Impact report
        </Link>
      )}
      {closedNotice}
      {isOwner && campaign.campaign_type === 'signon' && (
        <div className="mb-6">
          <SignatoryRolls slug={campaign.slug} />
        </div>
      )}

      {campaign.parent_campaign_id && (
        <ActionSetupPanel
          campaign={{
            headline: campaign.headline,
            ask: campaign.ask ?? null,
            stage_goal: campaign.stage_goal ?? null,
            message_template: campaign.message_template ?? null,
            target_filter: (campaign.target_filter as Record<string, unknown> | null) ?? null,
            bill_ref: campaign.bill_ref ?? null,
            direction: campaign.direction ?? null,
          }}
          parentBillRef={parentCampaign?.bill_ref ?? null}
        />
      )}

      <CampaignHubTabs
        tabs={[
          {
            id: 'overview',
            label: hasBill ? 'Overview' : 'Steps',
            panel: (
              <>
      {!campaign.parent_campaign_id && !finished && (
                  <BillStatusPanel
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


      <CampaignStages
                  isDemo={isDemo}
                  campaign={{
                    id: campaign.id,
                    slug,
                    headline: campaign.headline,
                    parent_campaign_id: campaign.parent_campaign_id ?? null,
                    bill_level: campaign.bill_level ?? null,
                    bill_state: campaign.bill_state ?? null,
                    target_level: campaign.target_level ?? null,
                  }}
                />


      {!campaign.parent_campaign_id && <CoalitionPanel slug={slug} initialOutcome={campaign.outcome ?? null} isDemo={isDemo} />}


              </>
            ),
          },
          {
            id: 'whip',
            label: 'Whip count',
            panel: hasWhipBoard ? <WhipBoard slug={slug} isDemo={isDemo} finished={finished} /> : null,
          },
          {
            id: 'messages',
            label: 'Letters and stories',
            panel: (
              <>
      {/* Storytelling campaigns do not write to officials, and this tab is
          already narrowed to advocacy by the time it renders. */}
      <LetterAnatomyPanel
                    campaign={{
                      headline: campaign.headline,
                      ask: campaign.ask ?? null,
                      stage_goal: campaign.stage_goal ?? null,
                      bill_ref: campaign.bill_ref ?? null,
                      bill_level: campaign.bill_level ?? null,
                      bill_state: campaign.bill_state ?? null,
                      target_level: campaign.target_level ?? null,
                      direction: campaign.direction ?? null,
                      target_filter: (campaign.target_filter as { type?: string; committee_id?: string; state?: string } | null) ?? null,
                    }}
                    parentBillRef={parentCampaign?.bill_ref ?? null}
                  />

      {campaign.message_template && (
                  <CampaignTalkingPoints
                    template={campaign.message_template}
                    orgName={campaign.org_name ?? null}
                    accent={campaign.brand_color ?? null}
                    subtitle={
                      'Compare these against what constituents are actually writing, below.'
                    }
                  />
                )}


      <CampaignAnalytics
                  analytics={analytics}
                  campaignName={campaign.headline}
                  insightsPanel={insightsPanel}
                  hideOfficialsPanel={hasWhipBoard}
                  isDemo={isDemo}
                />
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
