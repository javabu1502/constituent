import { inheritingRows } from '@/lib/action-bill';
import { deliveryStatusInfo, deliveryNextStep } from '@/lib/delivery-status';
import { resolveBillPositions } from '@/lib/card-bill-position';
import type { Metadata } from 'next';
import Link from 'next/link';
import { claimLettersForEmail } from '@/lib/my-letters';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveOrgContext } from '@/lib/org-context';
import { truncate } from '@/lib/utils';
import { stageOrder } from '@/lib/stages';
import { MyRepresentativesSection } from '@/components/dashboard/MyRepresentativesSection';
import { LocalOfficialsSection } from '@/components/dashboard/LocalOfficialsSection';
import { RepActivitySection } from '@/components/dashboard/RepActivitySection';
import { VoterInfoCard } from '@/components/dashboard/VoterInfoCard';
import { CampaignCard } from '@/components/dashboard/CampaignCard';
import { OrgDashboard } from '@/components/dashboard/OrgDashboard';
import { loadDashboardCounts } from '@/lib/campaign-counts';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { GettingStartedChecklist } from '@/components/dashboard/GettingStartedChecklist';
import { WelcomeTour } from '@/components/dashboard/WelcomeTour';
import { FollowUpButton } from '@/components/dashboard/FollowUpButton';
import { MyStoriesSection } from '@/components/dashboard/MyStoriesSection';

export const metadata: Metadata = {
  title: 'Dashboard | My Democracy',
  description: 'Your elected officials, their latest activity, and your letter history in one place.',
};

function getPartyBadgeClass(party: string) {
  const p = party.toLowerCase();
  if (p.includes('democrat')) return 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300';
  if (p.includes('republican')) return 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300';
  return 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300';
}

function getStatusBadge(status: string) {
  // Labels come from the shared delivery vocabulary so this page, the
  // organization's analytics and the impact report cannot drift apart.
  const { label, outcome } = deliveryStatusInfo(status);
  const cls = {
    delivered: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',
    in_flight: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
    not_delivered: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',
    self_sent: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300',
  }[outcome];
  return { label, class: cls };
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const admin = createAdminClient();

  // Claim anonymous sends made with this verified email BEFORE querying:
  // ownership becomes an explicit user_id instead of live email matching
  // (audit: the OR-match ran on every load and never converged), and claimed
  // messages become eligible for the owner-scoped follow-up flow.
  // Which organization is this person acting for? Their own account when they
  // are not on a team, which is every constituent and every org that has not
  // added anyone yet. Independent of the claim, so the two run together.
  const [, orgCtx] = await Promise.all([
    claimLettersForEmail(admin, user.id, user.email),
    resolveOrgContext(user.id),
  ]);

  // Fetch profile, messages, campaigns, and the user's own stories in parallel
  const [profileResult, messagesResult, campaignsResult, storiesResult, teamOrgProfileResult] = await Promise.all([
    admin.from('profiles').select('*').eq('user_id', user.id).single(),
    admin.from('messages')
      .select('id,delivery_method,issue_area,issue_subtopic,legislator_name,legislator_party,delivery_status,created_at,message_body')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100),
    admin.from('campaigns').select('*').eq('org_user_id', orgCtx.orgUserId).order('created_at', { ascending: false }),
    admin.from('stories')
      .select('id,created_at,attribution_level,title,body,campaigns(headline)')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(50),
    // A teammate's organization profile does not depend on their own, so it is
    // read with the rest.
    orgCtx.orgUserId === user.id
      ? Promise.resolve(null)
      : admin.from('profiles').select('*').eq('user_id', orgCtx.orgUserId).maybeSingle(),
  ]);

  let profile = profileResult.data;

  if (!profile) {
    const meta = user.user_metadata || {};
    const { data: newProfile } = await admin
      .from('profiles')
      .upsert(
        {
          user_id: user.id,
          name: meta.full_name || null,
          street: meta.street || null,
          city: meta.city || null,
          state: meta.state || null,
          zip: meta.zip || null,
        },
        { onConflict: 'user_id' }
      )
      .select()
      .single();
    profile = newProfile;
  }

  // A member of someone else's organization takes the org's identity -- name,
  // logo, brand, and the account_type that decides which dashboard renders --
  // from the owner's profile. Their own row still carries their address and
  // their own representatives, which are theirs and not the organization's.
  const orgProfile =
    orgCtx.orgUserId === user.id
      ? profile
      : teamOrgProfileResult?.data ?? profile;

  const messages = messagesResult.data;

  // Compute activity stats
  const totalMessages = messages?.length ?? 0;
  const emailsSent = messages?.filter((m: Record<string, string>) => m.delivery_method !== 'phone').length ?? 0;
  const callsMade = messages?.filter((m: Record<string, string>) => m.delivery_method === 'phone').length ?? 0;
  const uniqueIssues = new Set(messages?.map((m: Record<string, string>) => m.issue_area)).size;
  const uniqueOfficials = new Set(messages?.map((m: Record<string, string>) => m.legislator_name)).size;

  const campaigns = campaignsResult.data;

  // Stage campaigns nest under their parent so each initiative reads as ONE
  // narrative — the parent card carries the whole journey, not six siblings.
  type CampRow = Record<string, string | number | null>;
  const allCampaigns = (campaigns ?? []) as CampRow[];
  const stagesByParent = new Map<string, CampRow[]>();
  for (const c of allCampaigns) {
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
  const topLevelCampaigns = allCampaigns.filter((c) => !c.parent_campaign_id);

  // An organization's counts are the slowest read on this page and need only
  // the campaign list, so they start now and run beside the bill lookups and
  // story uses below instead of after them.
  const countsPromise =
    ((orgProfile as Record<string, unknown> | null)?.account_type as string) === 'organization'
      ? loadDashboardCounts(
          admin,
          allCampaigns.map((c) => ({ id: c.id as string, slug: (c.slug as string | null) ?? null, parent_campaign_id: (c.parent_campaign_id as string | null) ?? null })),
        ).catch(() => null)
      : null;

  // Where each bill has got to, for the cards' progress tracks. Cached an
  // hour inside fetchBillStatus; a lookup that fails just leaves that card
  // without a track rather than failing the page.
  const billPositionsPromise = resolveBillPositions(
    topLevelCampaigns.map((c) => ({
      id: String(c.id),
      bill_level: (c.bill_level as string | null) ?? null,
      bill_state: (c.bill_state as string | null) ?? null,
      bill_ref: (c.bill_ref as string | null) ?? null,
      bill_congress: (c.bill_congress as number | null) ?? null,
      bill_type: (c.bill_type as string | null) ?? null,
      bill_number: (c.bill_number as string | null) ?? null,
    })),
    // An action about a bill of its own says nothing about where its
    // campaign's bill has got to.
    inheritingRows(allCampaigns).map((c) => ({
      parent_campaign_id: (c.parent_campaign_id as string | null) ?? null,
      stage_goal: (c.stage_goal as string | null) ?? null,
      created_at: (c.created_at as string | null) ?? null,
    })),
  );

  const myStoryIds = (storiesResult.data ?? []).map((s: Record<string, unknown>) => s.id as string);
  const myUseRowsPromise = myStoryIds.length
    ? Promise.resolve(admin.from('story_uses').select('id, story_id, use_type, note, status, created_at').in('story_id', myStoryIds).order('created_at', { ascending: false }).limit(200))
    : Promise.resolve({ data: [] as Array<Record<string, unknown>> });
  const [billPositions, { data: myUseRows }] = await Promise.all([billPositionsPromise, myUseRowsPromise]);
  const myStories = (storiesResult.data ?? []).map((s: Record<string, unknown>) => {
    const body = (s.body as string | null) ?? '';
    type CampRel = { headline?: string };
    const campaignRel = s.campaigns as CampRel | CampRel[] | null;
    const camp = Array.isArray(campaignRel) ? campaignRel[0] : campaignRel;
    return {
      id: s.id as string,
      created_at: s.created_at as string,
      attribution_level: s.attribution_level as 'named' | 'first_name_only' | 'anonymous',
      campaign_headline: camp?.headline ?? null,
      title: (s.title as string | null) ?? null,
      body,
      uses: (myUseRows ?? [])
        .filter((u) => u.story_id === s.id)
        .map((u) => ({ id: u.id as string, use_type: u.use_type as string, note: u.note as string, status: u.status as string, created_at: u.created_at as string })),
    };
  });

  const hasAddress = !!(profile?.street && profile?.city && profile?.state && profile?.zip);
  const cachedReps = profile?.representatives ?? null;
  const cachedLocalOfficials = profile?.local_officials ?? null;
  const savedAddress = hasAddress
    ? { street: profile.street, city: profile.city, state: profile.state, zip: profile.zip }
    : null;

  const recentMessages = messages?.slice(0, 5) ?? [];

  const accountType = ((orgProfile as Record<string, unknown> | null)?.account_type as string) ?? 'constituent';

  // One campaign card, shared by the constituent view and the org's grouped
  // (Federal / State) sections.
  // One campaign card, shared with the org dashboard (CampaignCard).
  const renderCampaignCard = (campaign: CampRow) => (
    <CampaignCard
      key={campaign.id}
      campaign={campaign}
      stages={stagesByParent.get(campaign.id as string) ?? []}
      bill={billPositions.get(String(campaign.id)) ?? null}
    />
  );

  const campaignsSection = campaigns && campaigns.length > 0 ? (
        <section id="campaigns" className="mb-10 scroll-mt-24">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">My Campaigns</h2>
            <Link href="/campaign/create" className="text-sm text-purple-600 dark:text-purple-400 hover:underline font-medium">
              + New campaign
            </Link>
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">Campaigns you&rsquo;re running.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {topLevelCampaigns.map(renderCampaignCard)}
          </div>
        </section>
  ) : null;

  // Advocacy organizations get an org-shaped dashboard: their campaigns and
  // the reach those campaigns earned. Orgs have no elected officials of their
  // own and never send constituent messages, so none of those sections render.
  if (accountType === 'organization') {
    // Exact counts across every campaign the org runs, steps included. The
    // tile used to sum `campaigns.action_count`, which counts officials
    // engaged rather than people, and label the result as supporters.
    const loaded = countsPromise ? await countsPromise : null;
    const portfolio = loaded?.portfolio ?? null;
    const counts = loaded?.byInitiative;
    return (
      <OrgDashboard
        displayName={(orgProfile?.org_name as string) || (orgProfile?.name as string) || user.email || 'Your organization'}
        campaigns={allCampaigns}
        portfolio={portfolio}
        counts={counts}
        billPositions={billPositions}
        identityComplete={
          !!(orgProfile as Record<string, unknown> | null)?.org_logo_url &&
          !!(orgProfile as Record<string, unknown> | null)?.org_about
        }
      />
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <WelcomeTour />
      {/* Header with inline activity stats */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Dashboard</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            Welcome back{profile?.name ? `, ${profile.name}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/campaign/create"
            className="px-4 py-2 border-2 border-purple-600 text-purple-600 dark:text-purple-400 dark:border-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 text-sm font-medium rounded-lg transition-colors"
          >
            Start a campaign
          </Link>
          <Link
            href="/contact"
            className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors"
          >
            New Message
          </Link>
        </div>
      </div>

      {/* Getting Started checklist for new users */}
      <GettingStartedChecklist
        hasAddress={hasAddress}
        hasReps={!!cachedReps && Array.isArray(cachedReps) && cachedReps.length > 0}
        hasMessages={totalMessages > 0}
      />

      {/* Your Impact — jump-off points to your own activity */}
      {(totalMessages > 0 || myStories.length > 0 || (campaigns && campaigns.length > 0)) && (
        <section className="mb-10">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Your Impact</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">What you&rsquo;ve done so far.</p>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <a href="#messages" className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <p className="text-sm text-gray-500 dark:text-gray-400">Letters Sent</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{totalMessages}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                {emailsSent} email{emailsSent !== 1 ? 's' : ''} · {callsMade} call{callsMade !== 1 ? 's' : ''}
              </p>
            </a>
            <a href="#messages" className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <p className="text-sm text-gray-500 dark:text-gray-400">Officials Reached</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{uniqueOfficials}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">across {uniqueIssues} issue{uniqueIssues !== 1 ? 's' : ''}</p>
            </a>
            <a href={myStories.length > 0 ? '#stories' : '/campaigns'} className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <p className="text-sm text-gray-500 dark:text-gray-400">Stories Shared</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{myStories.length}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                {myStories.length > 0 ? 'yours to change or revoke' : 'find a campaign to share with'}
              </p>
            </a>
            <a href={campaigns && campaigns.length > 0 ? '#campaigns' : '/campaign/create'} className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <p className="text-sm text-gray-500 dark:text-gray-400">My Campaigns</p>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{topLevelCampaigns.length}</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                {campaigns && campaigns.length > 0 ? 'created by you' : 'start your first one'}
              </p>
            </a>
          </div>
        </section>
      )}

      {campaignsSection}

      {/* PRIMARY: My Representatives */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">My Elected Officials</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">The people who represent you at every level of government.</p>
        <MyRepresentativesSection cachedReps={cachedReps} hasAddress={hasAddress} savedAddress={savedAddress} />
      </section>

      {/* PRIMARY: Your Feed */}
      <section className="mb-10">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">Activity Feed</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">Recent bills, votes, and news from your officials.</p>
        <RepActivitySection />
      </section>

      {/* Notifications (Weekly Digest + Follow-Up Reminders) are hidden until
          Resend email delivery is configured. Restore this section and the
          NotificationPreferences import, and re-enable the crons in vercel.json,
          once RESEND_API_KEY is set. */}

      {/* Messages I've Sent */}
      <section id="messages" className="mb-10 scroll-mt-24">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">
          Letters I&rsquo;ve Sent{totalMessages > 0 ? ` (${totalMessages})` : ''}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">Your outreach history.</p>
        {!messages || messages.length === 0 ? (
            <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-8 text-center">
              <div className="w-16 h-16 bg-purple-100 dark:bg-purple-900 rounded-full flex items-center justify-center mx-auto mb-4">
                <svg aria-hidden="true" className="w-8 h-8 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">No letters yet</h3>
              <p className="text-gray-600 dark:text-gray-400 mb-4">Write to your officials to see your history here.</p>
              <Link
                href="/contact"
                className="inline-block px-6 py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-lg transition-colors"
              >
                Contact Officials
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {recentMessages.map((msg: Record<string, string>) => {
                const status = getStatusBadge(msg.delivery_status);
                const date = new Date(msg.created_at).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                });

                return (
                  <div
                    key={msg.id}
                    className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4"
                  >
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-gray-900 dark:text-white">
                          {msg.legislator_name}
                        </span>
                        <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${getPartyBadgeClass(msg.legislator_party)}`}>
                          {msg.legislator_party}
                        </span>
                      </div>
                      <span className="text-xs text-gray-500 dark:text-gray-400">{date}</span>
                    </div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-sm text-gray-600 dark:text-gray-400">{msg.issue_area}</span>
                      <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${status.class}`}>
                        {status.label}
                      </span>
                    </div>
                    {deliveryNextStep(msg.delivery_status) && (
                      <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">{deliveryNextStep(msg.delivery_status)}</p>
                    )}
                    <p className="text-sm text-gray-700 dark:text-gray-300 line-clamp-2">
                      {truncate(msg.message_body, 200)}
                    </p>
                    <div className="mt-2">
                      <FollowUpButton
                        messageId={msg.id}
                        officialName={msg.legislator_name}
                        issueArea={msg.issue_area}
                        deliveryMethod={msg.delivery_method}
                        senderName={profile?.name || ''}
                      />
                    </div>
                  </div>
                );
              })}
              {totalMessages > 5 && (
                <p className="text-sm text-center text-gray-500 dark:text-gray-400">
                  Showing 5 of {totalMessages} messages
                </p>
              )}
            </div>
          )}
      </section>

      {/* My Stories */}
      {myStories.length > 0 && (
        <section id="stories" className="mb-10 scroll-mt-24">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">My Stories ({myStories.length})</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            Stories you shared with a campaign. You can <strong>change</strong> or <strong>revoke</strong> yours anytime.
            The campaign is told when you do.
          </p>
          <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-4">
            <MyStoriesSection stories={myStories} />
          </div>
        </section>
      )}

      {/* SECONDARY sections */}
      <div className="mb-10">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-4">More</h3>

        {/* Local Officials */}
        <CollapsibleSection title="Local Officials" defaultOpen={false}>
          <LocalOfficialsSection cachedLocalOfficials={cachedLocalOfficials} hasAddress={hasAddress} />
        </CollapsibleSection>

        {/* Voter Info */}
        <CollapsibleSection title="Voter Info" defaultOpen={false}>
          <VoterInfoCard userState={profile?.state || null} />
        </CollapsibleSection>
      </div>
    </div>
  );
}
