import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { createClient } from '@/lib/supabase/server';
import { demoCampaignFilter, realSends, senderKey } from '@/lib/trends-filters';

/**
 * How many distinct people have to share a subtopic before it is published.
 *
 * `issue_subtopic` is the constituent's own words, not a category from a
 * list, so a subtopic used by one person is that person's sentence on a page
 * anyone can read. On 2026-11-13 this page carried one constituent's full sentence
 * about a local demolition beside the number 10. She had written it once and
 * sent it to ten offices, and the page counted messages.
 */
const MIN_PEOPLE_FOR_SUBTOPIC = 3;

/** Longer than a label is a sentence, and a sentence is somebody's message. */
const MAX_SUBTOPIC_LENGTH = 48;

type IssueRow = {
  issue_area: string;
  issue_subtopic: string | null;
  advocate_email?: string | null;
  advocate_name?: string | null;
  advocate_city?: string | null;
  advocate_state?: string | null;
};

const sender = senderKey;

/** The sender columns, read only to count people. Never returned. */
const SENDER_COLS = 'advocate_email, advocate_name, advocate_city, advocate_state';

/**
 * Below this many people across the two weeks, a badge is noise: one person
 * to two read as "Rising".
 */
const MIN_PEOPLE_FOR_BADGE = 5;

function aggregateIssues(messages: IssueRow[]) {
  // People, not messages. One person writing to all five of their officials
  // was five of whatever this counted, so a single constituent could look
  // like a trend. The same mistake the campaign counts carried until today.
  const issuePeople: Record<string, Set<string>> = {};
  const subtopicPeople: Record<string, Record<string, Set<string>>> = {};

  for (const msg of messages) {
    const area = msg.issue_area;
    if (!area) continue;
    const who = sender(msg);
    (issuePeople[area] ??= new Set()).add(who);

    const sub = (msg.issue_subtopic ?? '').trim();
    if (!sub || sub.length > MAX_SUBTOPIC_LENGTH) continue;
    ((subtopicPeople[area] ??= {})[sub] ??= new Set()).add(who);
  }

  return Object.entries(issuePeople)
    .map(([issue_area, people]) => ({
      issue_area,
      count: people.size,
      subtopics: Object.entries(subtopicPeople[issue_area] ?? {})
        .map(([name, who]) => ({ name, count: who.size }))
        // Below the threshold a subtopic identifies the person who wrote it.
        .filter((s) => s.count >= MIN_PEOPLE_FOR_SUBTOPIC)
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.count - a.count);
}

function buildTimeFilter(period: string): string | null {
  if (period === 'week') return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  if (period === 'month') return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const period = searchParams.get('period') || 'all';
  const level = searchParams.get('level') || 'all';
  const stateParam = searchParams.get('state');

  const admin = createAdminClient();
  const since = buildTimeFilter(period);

  // Demo/sandbox campaigns (slug prefix "demo-") must NEVER count toward
  // public trends: these numbers imply real constituents contacted real
  // officials, and that claim has to stay true. Operator tests, the canary,
  // backfill rows and sends that never reached anyone are dropped too
  // (src/lib/trends-filters.ts).
  const demoFilter = await demoCampaignFilter(admin);
  const real = <T,>(q: T): T => realSends(q, demoFilter);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inPeriod = <T,>(q: T): T => (since ? (q as any).gte('created_at', since) : q);

  // Build filtered query for issue rankings
  // The sender fields are read to count people rather than messages. They
  // are never returned: only an issue name and a headcount leave here.
  let issueQuery = real(admin.from('messages').select(`issue_area, issue_subtopic, ${SENDER_COLS}`).limit(10000));
  if (since) issueQuery = issueQuery.gte('created_at', since);
  if (level !== 'all') issueQuery = issueQuery.eq('legislator_level', level);
  if (stateParam) issueQuery = issueQuery.eq('advocate_state', stateParam);

  // Stats queries — run all in parallel with the issues query
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  // The activity chart covers the period on screen. It used to be fixed at
  // thirty days, so All Time and This Month drew the same bars and moving
  // between them looked like nothing had happened.
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const chartSince = since ?? ninetyDaysAgo;

  // Recent messages respect the level/state filters (like the issue list) so
  // the activity chart and rising/cooling badges match what's on screen.
  // The badges always need two full weeks, whatever the period: on This
  // Week the window was seven days, so "previous" was always 0 and every
  // issue read "New".
  const recentSince = chartSince < fourteenDaysAgo ? chartSince : fourteenDaysAgo;
  let recentQuery = real(
    admin
      .from('messages')
      .select(`issue_area, created_at, ${SENDER_COLS}`)
      .gte('created_at', recentSince)
      .limit(10000)
  );
  if (level !== 'all') recentQuery = recentQuery.eq('legislator_level', level);
  if (stateParam) recentQuery = recentQuery.eq('advocate_state', stateParam);

  const [
    { data: filteredMessages },
    { count: totalMessages },
    { count: messagesThisMonth },
    { data: stateData },
    { data: recentMessages },
    { data: officialData },
    { data: campaignData },
  ] = await Promise.all([
    issueQuery,
    // Messages sent, states represented and officials contacted are counts of
    // the selected period. They ignored it before, so the six cards held the
    // same numbers whichever button was pressed. "This month" keeps its own
    // fixed window, because that is what it says.
    inPeriod(real(admin.from('messages').select('*', { count: 'exact', head: true }))),
    real(admin.from('messages').select('*', { count: 'exact', head: true }).gte('created_at', thirtyDaysAgo)),
    inPeriod(real(admin.from('messages').select(`advocate_state, ${SENDER_COLS}`).limit(10000))),
    recentQuery,
    inPeriod(real(admin.from('messages').select('legislator_id, legislator_name').limit(10000))),
    // "Open Issues" means open: closed campaigns were counted.
    admin.from('campaigns').select('story_count').eq('approval_status', 'approved').eq('is_official', true).eq('status', 'active'),
  ]);

  const issues = aggregateIssues(filteredMessages || []);

  // Reach: how activity is spread across the country, in people.
  const statePeople: Record<string, Set<string>> = {};
  for (const m of stateData || []) {
    if (m.advocate_state) (statePeople[m.advocate_state] ??= new Set()).add(sender(m));
  }
  const stateCounts = Object.fromEntries(Object.entries(statePeople).map(([k, v]) => [k, v.size]));
  const topStates = Object.entries(stateCounts)
    .map(([state, count]) => ({ state, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // Use: messages per day for the 30-day activity chart.
  const dailyCounts: Record<string, number> = {};
  // Impact: per-issue momentum — last 7 days vs the 7 before that.
  // People per issue per week, so the badge and the bar count the same thing.
  const trendPeople: Record<string, { recent: Set<string>; previous: Set<string> }> = {};
  for (const m of recentMessages || []) {
    const ts = new Date(m.created_at).getTime();
    if (m.created_at >= chartSince) {
      const day = new Date(m.created_at).toISOString().split('T')[0];
      dailyCounts[day] = (dailyCounts[day] || 0) + 1;
    }
    if (m.issue_area && m.created_at >= fourteenDaysAgo) {
      const t = (trendPeople[m.issue_area] ??= { recent: new Set(), previous: new Set() });
      (ts >= sevenDaysAgo ? t.recent : t.previous).add(sender(m));
    }
  }
  const issueTrends: Record<string, { recent: number; previous: number }> = {};
  for (const [area, t] of Object.entries(trendPeople)) {
    if (t.recent.size + t.previous.size < MIN_PEOPLE_FOR_BADGE) continue;
    issueTrends[area] = { recent: t.recent.size, previous: t.previous.size };
  }

  const uniqueOfficials = new Set(
    (officialData || []).map((m) => m.legislator_id || m.legislator_name).filter(Boolean)
  );

  const storiesShared = (campaignData || []).reduce(
    (sum, c) => sum + (Number(c.story_count) || 0),
    0
  );

  const stats = {
    totalMessages: totalMessages ?? 0,
    messagesThisMonth: messagesThisMonth ?? 0,
    statesRepresented: Object.keys(stateCounts).length,
    officialsContacted: uniqueOfficials.size,
    storiesShared,
    activeCampaigns: campaignData?.length ?? 0,
  };

  // State-specific data for authenticated users
  let stateIssues: ReturnType<typeof aggregateIssues> | undefined;
  let userState: string | undefined;

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (user) {
      const { data: profile } = await admin
        .from('profiles')
        .select('state')
        .eq('user_id', user.id)
        .single();

      if (profile?.state) {
        userState = profile.state;

        // It selected no sender columns, so every row looked like one
        // person and each issue showed 1.
        let stateQuery = real(
          admin
            .from('messages')
            .select(`issue_area, issue_subtopic, ${SENDER_COLS}`)
            .eq('advocate_state', profile.state)
            .limit(10000)
        );

        if (since) stateQuery = stateQuery.gte('created_at', since);
        if (level !== 'all') stateQuery = stateQuery.eq('legislator_level', level);

        const { data: stateMessages } = await stateQuery;
        stateIssues = aggregateIssues(stateMessages || []);
      }
    }
  } catch {
    // Anonymous user — no state data
  }

  return NextResponse.json(
    { issues, stats, stateIssues, userState, dailyCounts, issueTrends, topStates, period, chartSince },
    {
      headers: {
        // Private: the body carries the signed-in visitor's own state, and a
        // shared cache could hand one visitor's state to everyone.
        'Cache-Control': 'private, max-age=60',
      },
    }
  );
}
