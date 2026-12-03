/**
 * Campaign impact report — the funder-facing narrative + numbers, as a single
 * SERIALIZABLE object. This is deliberately split from its presentation: the
 * report page renders it to a printable/PDF page today, and the SAME object is
 * what we'll later push to a CRM (Salesforce et al.) so an org's grant reports
 * and their pipeline tell one consistent story. Keep this JSON-clean (no React,
 * no DB handles) so it can cross that boundary untouched. See the Salesforce
 * plan for the eventual sync path.
 */
import { US_STATES } from '@/lib/constants';
import { createAdminClient } from '@/lib/supabase';
import { getCachedInsights, type CampaignInsights } from '@/lib/insights';
import { isLetterAction } from '@/lib/campaign-actions';
import { stageOrder } from '@/lib/stages';
import {
  buildCountsIndex,
  fetchInitiativeSources,
  peopleInWindow,
  personActivity,
  summarizeRows,
  type CampaignLink,
  type CountedRow,
} from '@/lib/campaign-counts';
import { fetchAllRows } from '@/lib/paged';
import { ALL_TIME, filterByPeriod, periodWindow, type PeriodWindow, type ReportPeriod } from '@/lib/report-period';
import { emptyWhipTally, type WhipPosition } from '@/lib/whip';

export interface ReportOfficial {
  name: string;
  party: string | null;
  level: string | null;
  chamber: string | null;
  messages: number;
}

export interface CampaignReport {
  campaign: {
    slug: string;
    headline: string;
    orgName: string | null;
    isOfficial: boolean;
    direction: 'support' | 'oppose' | null;
    startDate: string; // campaign created_at
  };
  reach: {
    /** People who took part: distinct people with a letter, call, copy or form open. */
    constituents: number;
    /** Letters sent. Delivered + inFlight + selfSent, exactly. */
    messages: number;
    /** Delivered by My Democracy. */
    delivered: number;
    /** On their way: queued, submitted or held. */
    inFlight: number;
    /** Opened by the person in their own email app. */
    selfSent: number;
    /** Not letters. */
    calls: number;
    copiedOrFormOpened: number;
    /** Failed, refused, blocked or skipped. In no total. */
    notDelivered: number;
    /** Officials with at least one letter. */
    officialsContacted: number;
    statesReached: number;
    citiesReached: number;
    last30Days: number;
    weekOverWeekPct: number | null;
  };
  /** The period the figures cover. Both null is all time. */
  period: ReportPeriod;
  /** First day of the growth chart, YYYY-MM-DD: launch, or the start of the period if later. */
  growthStart: string;
  /** Cumulative PEOPLE who took part across the period, ≤30 buckets. */
  growth: { date: string; cumulative: number }[];
  topOfficials: ReportOfficial[];
  /** People who took part, by state. */
  topStates: { state: string; count: number }[];
  stance: { support: number; oppose: number } | null; // null = directional/no split
  /** Letters by the receiving official's party. null = no party data. */
  parties: { democratic: number; republican: number; other: number } | null;
  /** Distinct officials written to, by level of government. null = no level data. */
  officialLevels: { federal: number; state: number; local: number } | null;
  /** Letters by delivery channel, descending. Sums to the letters sent. */
  delivery: { method: string; count: number }[];
  /** Message mapping split (stage campaigns). null when untracked. */
  intents: { persuade: number; thank: number } | null;
  /** Storytelling campaigns only: consented-use + attribution rollup. */
  storyImpact: {
    total: number;
    named: number;
    firstNameOnly: number;
    anonymous: number;
    pressReady: number; // granted 'shared_with_media'
    contactable: number; // granted 'contact_me_followup'
    statesReached: number;
  } | null;
  /** Our own Social Desk posts amplifying this campaign. null = none. */
  social: { posts: number; likes: number; reposts: number; replies: number } | null;
  /** Parent campaigns only: per-stage funnel down the legislative journey. */
  stages: { slug: string; headline: string; goal: string; constituents: number; messages: number }[] | null;
  /** The org's own advocacy work: touchpoints, lobbying hours, whip standing. */
  orgEffort: {
    meetings: number;
    hours: number;
    whip: Record<WhipPosition, number> | null;
  } | null;
  /** How the legislation ended, judged against the campaign's goal. */
  outcome: { result: string; note: string | null; goalMet: boolean } | null;
  /** Coalition map: who else was in the fight. */
  coalition: {
    supporters: { name: string; statement: string | null }[];
    opponents: { name: string; statement: string | null }[];
  } | null;
  insights: CampaignInsights | null;
  generatedAt: string;
}

type CampaignRow = {
  id: string;
  slug: string;
  headline: string;
  org_name: string | null;
  is_official: boolean | null;
  direction: 'support' | 'oppose' | null;
  campaign_type: string | null;
  support_count: number | null;
  oppose_count: number | null;
  created_at: string;
  outcome?: string | null;
  outcome_note?: string | null;
};

type StoryRow = {
  attribution_level: string | null;
  storyteller_email: string | null;
  state: string | null;
  consent_usage_snapshot: { granted_uses?: string[] } | null;
  created_at: string;
};

type SocialPostRow = {
  metrics: { likeCount?: number; repostCount?: number; replyCount?: number } | null;
};

export interface ReportSourceRows {
  /** Counted rows only, from countableRows: no drafts, no operator or test sends. */
  messages: CountedRow[];
  stories: StoryRow[] | null; // null = not a storytelling campaign
  socialPosts: SocialPostRow[];
  insights: CampaignInsights | null;
  /** Pre-counted child stages in journey order; null = not a parent. */
  stages: { slug: string; headline: string; goal: string; constituents: number; messages: number }[] | null;
  /** Org-side effort (notes + whip), pre-counted by the fetch layer. */
  orgEffort: CampaignReport['orgEffort'];
  coalition: CampaignReport['coalition'];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const PRESS_USE = 'shared_with_media';
const CONTACT_USE = 'contact_me_followup';

function dayKey(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/**
 * Pure assembly: rows in, report out. Split from the fetch so tests exercise
 * every aggregation without a Supabase mock and `nowMs` keeps it deterministic.
 */
export function assembleCampaignReport(
  campaign: CampaignRow,
  rows: ReportSourceRows,
  nowMs: number,
  period: ReportPeriod = ALL_TIME,
): CampaignReport {
  const win: PeriodWindow = periodWindow(period);
  const msgs = rows.messages;
  // Every number below comes from this one summary, so the letters, the
  // people, the officials, the parties, the states and the delivery parts
  // cannot be counted from different sets of rows.
  const summary = summarizeRows(msgs);
  const people = personActivity(msgs);

  const isStorytellingReport = campaign.campaign_type === 'storytelling' && rows.stories !== null;

  // States and cities where the people who took part are. Storytelling: the
  // states the stories came from.
  const stateAgg = new Map<string, number>();
  let cityCount = summary.cities.length;
  if (isStorytellingReport) {
    for (const st of rows.stories ?? []) {
      const code = normalizeStateCode(st.state);
      if (code) stateAgg.set(code, (stateAgg.get(code) || 0) + 1);
    }
    cityCount = 0;
  } else {
    for (const s of summary.states) stateAgg.set(s.state, s.people);
  }

  // Growth: cumulative people since launch. Bucket the campaign's lifetime
  // into <=30 slices so a week-old and a year-old campaign both fill the
  // chart; cumulative (not per-day) so sparse activity still draws a line.
  // A person is counted on the day of their first letter, call, copy or form
  // open, so the last point equals "People who took part". Storytelling
  // campaigns count STORIES, their unit of participation.
  const growthSource: Array<{ created_at: string }> = isStorytellingReport
    ? (rows.stories ?? []).map((st) => ({ created_at: st.created_at }))
    : people.map((p) => ({ created_at: new Date(p.firstMs).toISOString() }));
  // The chart runs from launch (or the start of the period) to now (or the
  // end of the period).
  const endAt = win.endMs !== null ? Math.min(nowMs, win.endMs - 1) : nowMs;
  const launchMs = Math.min(
    Math.max(new Date(campaign.created_at).getTime(), win.startMs ?? -Infinity),
    endAt,
  );
  const spanDays = Math.max(1, Math.ceil((endAt - launchMs) / DAY_MS));
  const bucketDays = Math.max(1, Math.ceil(spanDays / 30));
  const numBuckets = Math.ceil(spanDays / bucketDays);
  const bucketCounts = new Array<number>(numBuckets).fill(0);
  for (const r of growthSource) {
    const t = new Date(r.created_at).getTime();
    const idx = Math.min(numBuckets - 1, Math.max(0, Math.floor((t - launchMs) / (bucketDays * DAY_MS))));
    bucketCounts[idx] += 1;
  }
  let running = 0;
  const growth = bucketCounts.map((count, i) => {
    running += count;
    return { date: dayKey(new Date(Math.min(endAt, launchMs + (i + 1) * bucketDays * DAY_MS)).toISOString()), cumulative: running };
  });

  // Recent activity: distinct people with a counted row in the window.
  const weekMs = 7 * DAY_MS;
  const inWindow = (fromMs: number, toMs: number) =>
    isStorytellingReport
      ? (rows.stories ?? []).filter((st) => { const t = new Date(st.created_at).getTime(); return t >= fromMs && t < toMs; }).length
      : peopleInWindow(msgs, fromMs, toMs);
  // With a period, "last 30 days" means the last 30 days of the period.
  const endMs = endAt + 1;
  const last30Days = inWindow(endAt - 30 * DAY_MS, endMs);
  const thisWeek = inWindow(endAt - weekMs, endMs);
  const prevWeek = inWindow(endAt - 2 * weekMs, endAt - weekMs);
  const weekOverWeekPct = prevWeek > 0 ? Math.round(((thisWeek - prevWeek) / prevWeek) * 100) : null;

  // Stance: only meaningful when both sides exist (neutral official weigh-ins).
  const support = Number(campaign.support_count) || 0;
  const oppose = Number(campaign.oppose_count) || 0;
  // A unanimous result is reportable. Requiring both sides to be non-zero
  // meant a campaign where everyone agreed reported no stance at all.
  const stance = support + oppose > 0 ? { support, oppose } : null;

  const p = summary.parties;
  const parties = p.democratic + p.republican + p.other > 0 ? { ...p } : null;
  const lv = summary.officialLevels;
  const officialLevels = lv.federal + lv.state + lv.local > 0 ? { ...lv } : null;
  const delivery = summary.deliveryMethods;
  const intents = summary.intents.persuade + summary.intents.thank > 0 ? { ...summary.intents } : null;

  // Story impact (active stories only; callers pass null for non-storytelling).
  let storyImpact: CampaignReport['storyImpact'] = null;
  if (rows.stories) {
    const storyStates = new Set<string>();
    let named = 0;
    let firstNameOnly = 0;
    let anonymous = 0;
    let pressReady = 0;
    let contactable = 0;
    for (const s of rows.stories) {
      if (s.attribution_level === 'named') named += 1;
      else if (s.attribution_level === 'first_name_only') firstNameOnly += 1;
      else anonymous += 1;
      const uses = s.consent_usage_snapshot?.granted_uses ?? [];
      if (uses.includes(PRESS_USE)) pressReady += 1;
      if (uses.includes(CONTACT_USE) && s.storyteller_email) contactable += 1;
      // Normalized the same way reach does it, so "NV" and "Nevada"
      // are not counted as two states on the same page.
      if (s.state) { const c = normalizeStateCode(s.state); if (c) storyStates.add(c); }
    }
    storyImpact = {
      total: rows.stories.length,
      named,
      firstNameOnly,
      anonymous,
      pressReady,
      contactable,
      statesReached: storyStates.size,
    };
  }

  // Social amplification from our own posts.
  let social: CampaignReport['social'] = null;
  if (rows.socialPosts.length > 0) {
    let likes = 0;
    let reposts = 0;
    let replies = 0;
    for (const p of rows.socialPosts) {
      likes += p.metrics?.likeCount ?? 0;
      reposts += p.metrics?.repostCount ?? 0;
      replies += p.metrics?.replyCount ?? 0;
    }
    social = { posts: rows.socialPosts.length, likes, reposts, replies };
  }

  return {
    campaign: {
      slug: campaign.slug,
      headline: campaign.headline,
      orgName: campaign.org_name,
      isOfficial: !!campaign.is_official,
      direction: campaign.direction,
      startDate: campaign.created_at,
    },
    reach: {
      constituents: isStorytellingReport ? (rows.stories ?? []).length : summary.participants,
      messages: summary.messages,
      delivered: summary.delivered,
      inFlight: summary.inFlight,
      selfSent: summary.selfSent,
      calls: summary.calls,
      copiedOrFormOpened: summary.copiedOrFormOpened,
      notDelivered: summary.notDelivered,
      officialsContacted: summary.officials,
      statesReached: stateAgg.size,
      citiesReached: cityCount,
      last30Days,
      weekOverWeekPct,
    },
    period,
    growthStart: dayKey(new Date(launchMs).toISOString()),
    growth,
    topOfficials: summary.topOfficials
      .slice(0, 8)
      .map((o) => ({ name: o.name, party: o.party, level: o.level, chamber: o.chamber, messages: o.letters })),
    topStates: [...stateAgg.entries()]
      .map(([state, count]) => ({ state, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    stance,
    parties,
    officialLevels,
    delivery,
    intents,
    storyImpact,
    social,
    stages: rows.stages,
    orgEffort: rows.orgEffort,
    // Outcome is judged against the campaign's GOAL: an oppose campaign that
    // kills a bill has WON.
    outcome: campaign.outcome
      ? {
          result: campaign.outcome,
          note: campaign.outcome_note ?? null,
          goalMet: campaign.direction === 'oppose' ? campaign.outcome !== 'passed' : campaign.outcome === 'passed',
        }
      : null,
    coalition: rows.coalition,
    insights: rows.insights,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Build the full impact report for a campaign. Owner-gating happens in the
 * caller (route/page); this just assembles the data with the admin client.
 * `nowMs` is injected so the output is deterministic for tests.
 */
export async function buildCampaignReport(
  campaign: CampaignRow,
  nowMs: number,
  period: ReportPeriod = ALL_TIME,
): Promise<CampaignReport> {
  const admin = createAdminClient();
  const isStorytelling = campaign.campaign_type === 'storytelling';

  // A parent campaign's report covers the whole initiative: its own activity
  // plus every stage's. Children are fetched first so the reach/momentum
  // queries can include their ids.
  const { data: children } = await admin
    .from('campaigns')
    .select('id, slug, headline, stage_goal, campaign_type, created_at')
    .eq('parent_campaign_id', campaign.id)
    .order('created_at', { ascending: true });
  const links: CampaignLink[] = [
    { id: campaign.id, slug: campaign.slug },
    ...(children ?? []).map((c) => ({ id: c.id as string, slug: c.slug as string, parent_campaign_id: campaign.id })),
  ];
  const campaignIds = links.map((l) => l.id);

  const [sources, storyRows, { data: socialPosts }, insightsRes] = await Promise.all([
    // Every row, a page at a time. A single select stops at 1,000 rows.
    // Participations, stories and signatures also make people (see
    // campaign-counts.ts).
    fetchInitiativeSources(admin, campaignIds),
    isStorytelling
      ? fetchAllRows<StoryRow>((from, to) =>
          admin
            .from('stories')
            .select('id, attribution_level, storyteller_email, state, consent_usage_snapshot, created_at')
            .eq('campaign_id', campaign.id)
            .eq('status', 'active')
            .order('id')
            .range(from, to),
        )
      : Promise.resolve(null),
    admin.from('social_posts').select('metrics').eq('campaign_slug', campaign.slug).eq('status', 'posted').limit(500),
    getCachedInsights(campaign.id, isStorytelling ? 'stories' : 'messages'),
  ]);
  // A funder report with the letters left out is worse than no report.
  if (!sources) throw new Error('Could not read the letters for this report.');
  if (isStorytelling && !storyRows) throw new Error('Could not read the stories for this report.');

  // One index over the initiative: the same rows, the same definitions as
  // the dashboard, the campaign page and the all-campaign report.
  // Letters and participations are limited by when they were created, before
  // they reach the counts, so every figure comes from the same rows.
  const index = buildCountsIndex(
    links,
    filterByPeriod(sources.rows, period),
    filterByPeriod(sources.actions, period),
    filterByPeriod(sources.stories, period),
    filterByPeriod(sources.signatures, period),
  );
  const counted = index.initiativeRows(campaign.id);

  // Stage roll-up (parent campaigns only): each child stage with its own
  // people and letters, in legislative-journey order. Only letter steps have a
  // place on the journey; story and sign-on actions stay out of the funnel
  // until the report lists every action.
  let stages: ReportSourceRows['stages'] = null;
  const letterChildren = (children ?? []).filter((c) => isLetterAction(c.campaign_type as string | null));
  if (letterChildren.length > 0) {
    const tallied = letterChildren.map((c) => {
      const own = index.own(c.id as string);
      return {
        slug: c.slug as string,
        headline: c.headline as string,
        goal: (c.stage_goal as string) || 'custom',
        constituents: own.participants,
        messages: own.messages,
        created_at: c.created_at as string,
      };
    });
    stages = tallied
      .sort((a, b) => stageOrder(a.goal) - stageOrder(b.goal) || a.created_at.localeCompare(b.created_at))
      .map(({ slug, headline, goal, constituents, messages: m }) => ({ slug, headline, goal, constituents, messages: m }));
  }

  // Org-side effort: meeting notes + whip standing (kept on the parent).
  const [{ data: noteRows }, { data: positionRows }, { data: stakeholderRows }] = await Promise.all([
    fetchAllRows<{ hours: number | null }>((from, to) =>
      admin.from('campaign_notes').select('id, hours').eq('campaign_id', campaign.id).order('id').range(from, to)).then((rows) => ({ data: rows })),
    fetchAllRows<{ position: string }>((from, to) =>
      admin.from('legislator_positions').select('id, position').eq('campaign_id', campaign.id).order('id').range(from, to)).then((rows) => ({ data: rows })),
    admin.from('campaign_stakeholders').select('name, side, statement').eq('campaign_id', campaign.id).order('created_at'),
  ]);
  const noteCount = (noteRows ?? []).length;
  const lobbyingHours = (noteRows ?? []).reduce((n, r) => n + (Number(r.hours) || 0), 0);
  const supporters = (stakeholderRows ?? []).filter((s) => s.side === 'support').map((s) => ({ name: s.name as string, statement: (s.statement as string) ?? null }));
  const opponents = (stakeholderRows ?? []).filter((s) => s.side === 'oppose').map((s) => ({ name: s.name as string, statement: (s.statement as string) ?? null }));
  const coalition = supporters.length + opponents.length > 0 ? { supporters, opponents } : null;
  let orgEffort: CampaignReport['orgEffort'] = null;
  const whipTally = emptyWhipTally();
  let positioned = 0;
  for (const p of positionRows ?? []) {
    if (p.position in whipTally) {
      whipTally[p.position as WhipPosition] += 1;
      positioned += 1;
    }
  }
  if (noteCount > 0 || positioned > 0) {
    orgEffort = { meetings: noteCount, hours: Math.round(lobbyingHours * 4) / 4, whip: positioned > 0 ? whipTally : null };
  }

  return assembleCampaignReport(
    campaign,
    {
      messages: counted,
      stories: isStorytelling ? filterByPeriod(storyRows ?? [], period) : null,
      socialPosts: (socialPosts ?? []) as SocialPostRow[],
      insights: insightsRes?.insights ?? null,
      stages,
      orgEffort,
      coalition,
    },
    nowMs,
    period,
  );
}


/** "NV" / "Nevada" / "nevada " → "NV"; unknown → null (never counted as its own state). */
export function normalizeStateCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  const match = US_STATES.find((s) => s.name.toLowerCase() === t.toLowerCase());
  return match?.code ?? null;
}
