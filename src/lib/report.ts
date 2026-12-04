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
import { actionKind, ownAction, type ActionKind } from '@/lib/campaign-actions';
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
import { fetchAllRows, fetchAllRowsIn } from '@/lib/paged';
import { STORY_EXTRA_COLUMNS } from '@/lib/optional-columns';
import { ALL_TIME, filterByPeriod, periodWindow, type PeriodWindow, type ReportPeriod } from '@/lib/report-period';
import { emptyWhipTally, type WhipPosition } from '@/lib/whip';
import { outcomeMatchesPosition, ownBillOutcomes, type BillOutcome } from '@/lib/action-bill';

export interface ReportOfficial {
  name: string;
  party: string | null;
  level: string | null;
  chamber: string | null;
  messages: number;
}

/** One action of the campaign, with the counts that are its own. */
export interface ReportAction {
  slug: string;
  headline: string;
  kind: ActionKind;
  /** A letter action's goal, when it has one. */
  goal: string | null;
  /** The reference of the bill the action is about; null for a story collection or when there is none. */
  bill?: string | null;
  people: number;
  letters: number;
  stories: number;
  signatures: number;
}

/** One bill of the campaign and how it ended. `goalMet` is null while it has no outcome. */
export interface ReportBill {
  ref: string;
  title: string | null;
  result: string | null;
  note: string | null;
  goalMet: boolean | null;
}

/** A story that may be quoted in this report, credited as its storyteller chose. */
export interface ReportStory {
  title: string | null;
  /** The story as the storyteller wrote it. */
  text: string;
  /** The English rendering of a story written in another language. */
  textEn: string | null;
  summary: string | null;
  pullQuote: string | null;
  attribution: 'named' | 'first_name_only' | 'anonymous';
  /** Who to credit: the full name, the first name, or null for anonymous. */
  credit: string | null;
  createdAt: string;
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
    /** Live stories in the period, across every action. */
    stories: number;
    /** Signatures not withdrawn in the period, across every action. */
    signatures: number;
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
  /** Which kinds of action the campaign has, so a report shows only the figures that apply. */
  kinds: { letters: boolean; stories: boolean; signatures: boolean };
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
  /** The stories whose storytellers allowed use in reports, and how many were left out. Null with no stories. */
  storyList: { shown: ReportStory[]; notShown: number } | null;
  /** Campaigns with more than one action: one row per action, with its own counts. */
  actions: ReportAction[] | null;
  /** The org's own advocacy work: touchpoints, lobbying hours, whip standing. */
  orgEffort: {
    meetings: number;
    hours: number;
    whip: Record<WhipPosition, number> | null;
  } | null;
  /** How the legislation ended, judged against the campaign's goal. */
  outcome: { result: string; note: string | null; goalMet: boolean } | null;
  /**
   * Every distinct bill the campaign and its actions are about, each once,
   * with how it ended. More than one entry means a campaign about several
   * bills.
   */
  bills: ReportBill[];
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
  bill_ref?: string | null;
  bill_title?: string | null;
  bill_level?: string | null;
  bill_state?: string | null;
};

type StoryRow = {
  id?: string;
  attribution_level: string | null;
  storyteller_name?: string | null;
  storyteller_email: string | null;
  state: string | null;
  title?: string | null;
  body?: string | null;
  body_en?: string | null;
  summary?: string | null;
  pull_quote?: string | null;
  status?: string | null;
  revoked_at?: string | null;
  consent_usage_snapshot: { granted_uses?: string[] } | null;
  created_at: string;
};

type SocialPostRow = {
  metrics: { likeCount?: number; repostCount?: number; replyCount?: number } | null;
};

export interface ReportSourceRows {
  /** Counted rows only, from countableRows: no drafts, no operator or test sends. */
  messages: CountedRow[];
  /** Live stories across the campaign's actions; null = it has no story action. */
  stories: StoryRow[] | null;
  socialPosts: SocialPostRow[];
  insights: CampaignInsights | null;
  /** Pre-counted actions, the campaign's own first; null = it has one action. */
  actions: ReportAction[] | null;
  /** The bills of the actions that hold one of their own, with their outcomes. */
  actionBills?: BillOutcome[];
  /** Org-side effort (notes + whip), pre-counted by the fetch layer. */
  orgEffort: CampaignReport['orgEffort'];
  coalition: CampaignReport['coalition'];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const PRESS_USE = 'shared_with_media';
const CONTACT_USE = 'contact_me_followup';
/** The use a storyteller grants so a story can be printed in a report. */
export const REPORT_USE = 'included_in_reports';

/** A story that has not been revoked or withdrawn. */
function isLiveStory(s: Pick<StoryRow, 'status' | 'revoked_at'>): boolean {
  return (s.status ?? 'active') === 'active' && !s.revoked_at;
}

/** A story's text may be printed in a report only when its storyteller granted that use. */
export function allowsReports(story: Pick<StoryRow, 'consent_usage_snapshot'>): boolean {
  const uses = story.consent_usage_snapshot?.granted_uses;
  return Array.isArray(uses) && uses.includes(REPORT_USE);
}

/** The credit a storyteller chose: full name, first name only, or none. */
export function storyCredit(story: Pick<StoryRow, 'attribution_level' | 'storyteller_name'>): { attribution: ReportStory['attribution']; credit: string | null } {
  const name = (story.storyteller_name ?? '').trim();
  if (story.attribution_level === 'named' && name) return { attribution: 'named', credit: name };
  if (story.attribution_level === 'first_name_only' && name) return { attribution: 'first_name_only', credit: name.split(/\s+/)[0] };
  return { attribution: 'anonymous', credit: null };
}

/**
 * The stories a report may print. Revoked or withdrawn stories are never in
 * it, and a live story appears only when its storyteller allowed use in
 * reports. The others are counted and left out, and the report says how many.
 */
function buildStoryList(stories: StoryRow[] | null): CampaignReport['storyList'] {
  if (!stories) return null;
  const live = stories.filter(isLiveStory);
  if (live.length === 0) return null;
  const shown = live
    .filter(allowsReports)
    .filter((s) => (s.body ?? '').trim().length > 0)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((s): ReportStory => ({
      title: s.title?.trim() || null,
      text: (s.body ?? '').trim(),
      textEn: s.body_en && s.body_en.trim() && s.body_en.trim() !== (s.body ?? '').trim() ? s.body_en.trim() : null,
      summary: s.summary?.trim() || null,
      pullQuote: s.pull_quote?.trim() || null,
      ...storyCredit(s),
      createdAt: s.created_at,
    }));
  return { shown, notShown: live.length - shown.length };
}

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
  // A revoked or withdrawn story is in no figure and no list.
  const liveStories = rows.stories ? rows.stories.filter(isLiveStory) : null;
  const msgs = rows.messages;
  // Every number below comes from this one summary, so the letters, the
  // people, the officials, the parties, the states and the delivery parts
  // cannot be counted from different sets of rows.
  const summary = summarizeRows(msgs);
  const people = personActivity(msgs);

  // Which kinds of action the campaign has. A figure is shown for a kind the
  // campaign has, or when there is something to count.
  const kindSet = new Set<ActionKind>(
    rows.actions ? rows.actions.map((a) => a.kind) : ownAction(campaign) ? [actionKind(campaign.campaign_type)] : [],
  );
  const kinds = {
    letters: kindSet.has('letter') || summary.messages > 0,
    stories: kindSet.has('story') || summary.stories > 0,
    signatures: kindSet.has('signon') || summary.signatures > 0,
  };
  // A campaign that only collects stories is described by its stories.
  const isStorytellingReport = kinds.stories && !kinds.letters && !kinds.signatures && liveStories !== null;

  // States and cities where the people who took part are. Storytelling: the
  // states the stories came from.
  const stateAgg = new Map<string, number>();
  let cityCount = summary.cities.length;
  if (isStorytellingReport) {
    for (const st of liveStories ?? []) {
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
    ? (liveStories ?? []).map((st) => ({ created_at: st.created_at }))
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
      ? (liveStories ?? []).filter((st) => { const t = new Date(st.created_at).getTime(); return t >= fromMs && t < toMs; }).length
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
  if (liveStories) {
    const storyStates = new Set<string>();
    let named = 0;
    let firstNameOnly = 0;
    let anonymous = 0;
    let pressReady = 0;
    let contactable = 0;
    for (const s of liveStories) {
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
      total: liveStories.length,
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
      constituents: isStorytellingReport ? (liveStories ?? []).length : summary.participants,
      messages: summary.messages,
      stories: summary.stories,
      signatures: summary.signatures,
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
    kinds,
    storyImpact,
    storyList: buildStoryList(rows.stories),
    social,
    actions: rows.actions,
    orgEffort: rows.orgEffort,
    // Outcome is judged against the campaign's GOAL: an oppose campaign that
    // kills a bill has WON.
    bills: reportBills(campaign, rows.actionBills ?? []),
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

/** The campaign's own bill first, then the bills its actions hold, each once, judged against the position taken. */
function reportBills(campaign: CampaignRow, actionBills: BillOutcome[]): ReportBill[] {
  const toBill = (b: { ref: string; title: string | null; result: string | null; note: string | null; direction: string | null }): ReportBill => ({
    ref: b.ref,
    title: b.title,
    result: b.result,
    note: b.note,
    // Judged against THIS bill's position. An action that takes none has no match to claim.
    goalMet: b.result && b.direction ? outcomeMatchesPosition(b.result, b.direction) : null,
  });
  const own = campaign.bill_ref
    ? [toBill({ ref: campaign.bill_ref, title: campaign.bill_title ?? null, result: campaign.outcome ?? null, note: campaign.outcome_note ?? null, direction: campaign.direction })]
    : [];
  return [...own, ...actionBills.map(toBill)];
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

  // A parent campaign's report covers the whole initiative: its own activity
  // plus every stage's. Children are fetched first so the reach/momentum
  // queries can include their ids.
  const { data: children } = await admin
    .from('campaigns')
    .select('id, slug, headline, stage_goal, campaign_type, created_at, direction, outcome, outcome_note, bill_level, bill_state, bill_ref, bill_title')
    .eq('parent_campaign_id', campaign.id)
    .order('created_at', { ascending: true });
  const links: CampaignLink[] = [
    { id: campaign.id, slug: campaign.slug },
    ...(children ?? []).map((c) => ({ id: c.id as string, slug: c.slug as string, parent_campaign_id: campaign.id })),
  ];
  const campaignIds = links.map((l) => l.id);
  // Stories are read from every action that collects them, the campaign's own
  // included.
  const storyCampaignIds = [
    ...(campaign.campaign_type === 'storytelling' ? [campaign.id] : []),
    ...(children ?? []).filter((c) => c.campaign_type === 'storytelling').map((c) => c.id as string),
  ];
  const hasStories = storyCampaignIds.length > 0;
  // The insights panel themes the stories of a campaign that only collects them.
  const storiesOnly = campaign.campaign_type === 'storytelling' && (children ?? []).every((c) => c.campaign_type === 'storytelling');

  const readStories = (withExtra: boolean) =>
    fetchAllRowsIn<StoryRow>(storyCampaignIds, (slice, from, to) =>
      admin
        .from('stories')
        .select(`id, attribution_level, storyteller_name, storyteller_email, state, title, body, body_en, consent_usage_snapshot, status, revoked_at, created_at${withExtra ? ', ' + STORY_EXTRA_COLUMNS : ''}`)
        .in('campaign_id', slice)
        .eq('status', 'active')
        .is('revoked_at', null)
        .order('id')
        .range(from, to),
    );

  const [sources, storyRows, { data: socialPosts }, insightsRes] = await Promise.all([
    // Every row, a page at a time. A single select stops at 1,000 rows.
    // Participations, stories and signatures also make people (see
    // campaign-counts.ts).
    fetchInitiativeSources(admin, campaignIds),
    // The summary and quote columns arrive with a migration; read without
    // them until it has run.
    hasStories ? readStories(true).then((rows) => rows ?? readStories(false)) : Promise.resolve(null),
    admin.from('social_posts').select('metrics').eq('campaign_slug', campaign.slug).eq('status', 'posted').limit(500),
    getCachedInsights(campaign.id, storiesOnly ? 'stories' : 'messages'),
  ]);
  // A funder report with the letters left out is worse than no report.
  if (!sources) throw new Error('Could not read the letters for this report.');
  if (hasStories && !storyRows) throw new Error('Could not read the stories for this report.');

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
  const countedStoryIds = new Set(counted.filter((r) => r.bucket === 'story').map((r) => r.id));

  // One row per action: the campaign's own first (a campaign made of actions
  // has none), then letter actions in journey order, then the rest as they
  // were added. Each row carries its own counts, so a person who took part in
  // two actions is in both rows and once in the totals.
  let actions: ReportSourceRows['actions'] = null;
  if ((children ?? []).length > 0) {
    // The bill is named in a row only when the campaign is about more than one.
    const multiBill = ((campaign.bill_ref ? 1 : 0) + ownBillOutcomes(campaign, (children ?? []) as never[]).length) > 1;
    const toRow = (id: string, slug: string, headline: string, type: string | null, goal: string | null, bill: string | null): ReportAction => {
      const own = index.own(id);
      return { slug, headline, kind: actionKind(type), goal, ...(multiBill ? { bill } : {}), people: own.participants, letters: own.messages, stories: own.stories, signatures: own.signatures };
    };
    const kids = (children ?? [])
      .map((c) => ({ ...c, kind: actionKind(c.campaign_type as string | null) }))
      .sort((a, b) => {
        const la = a.kind === 'letter' ? 0 : 1;
        const lb = b.kind === 'letter' ? 0 : 1;
        if (la !== lb) return la - lb;
        if (la === 0) return stageOrder((a.stage_goal as string) || 'custom') - stageOrder((b.stage_goal as string) || 'custom') || String(a.created_at).localeCompare(String(b.created_at));
        return String(a.created_at).localeCompare(String(b.created_at));
      });
    actions = [
      ...(ownAction(campaign) ? [toRow(campaign.id, campaign.slug, campaign.headline, campaign.campaign_type, null, campaign.bill_ref ?? null)] : []),
      ...kids.map((c) => toRow(c.id as string, c.slug as string, c.headline as string, c.campaign_type as string | null, c.kind === 'letter' ? ((c.stage_goal as string) || 'custom') : null, c.kind === 'story' ? null : ((c.bill_ref as string | null) ?? null))),
    ];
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
      // The stories behind the story figure: the same rows, so the list and
      // the count cannot differ.
      stories: hasStories
        ? filterByPeriod(storyRows ?? [], period).filter((st) => countedStoryIds.has(`story:${st.id}`))
        : null,
      socialPosts: (socialPosts ?? []) as SocialPostRow[],
      insights: insightsRes?.insights ?? null,
      actions,
      actionBills: ownBillOutcomes(campaign, (children ?? []) as never[]),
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
