import type { createAdminClient } from '@/lib/supabase';
import { statusesForOutcome } from '@/lib/delivery-status';
import { NOT_SENT_STATUSES } from '@/lib/trends-filters';
import { collectSupporters } from '@/lib/org-supporters';

/**
 * One count of an initiative, for every surface that shows one.
 *
 * It exists because four organization screens gave four answers for the same
 * campaign. The dashboard card and the all-campaign report read the stored
 * `campaigns.action_count`; the analytics page and the impact report counted
 * rows. Those disagree whenever a campaign has steps, because the counter is
 * incremented by slug and participation on a step never reaches the parent.
 * One campaign already showed 33 in one place and 34 in another.
 *
 * Two further problems this fixes. The stored counter mixes people with
 * message engagements, because a second message from the same person bumps it
 * without adding a participant row. And every aggregate on the org side
 * fetched rows with a limit of five or ten thousand and counted the array, so
 * a campaign that crossed the limit would have understated itself silently
 * and forever.
 *
 * So: participants are rows in `campaign_actions`, messages are rows in
 * `messages`, both counted exactly by the database across the campaign and
 * its steps, and messages are also broken down by what actually happened to
 * them. `action_count` stays as the cheap counter the public page renders.
 *
 * The three numbers an organisation sees, and what each one means. Every
 * screen that shows one of these labels takes it from this file:
 *
 *   "Messages sent"        rows in `messages` for the campaign and its steps,
 *                          minus drafts and deliveries that failed, were
 *                          refused, blocked or skipped (NOT_SENT_STATUSES, the
 *                          list the public trends page uses).
 *   "People who took part" distinct people in `campaign_actions` for the
 *                          campaign and its steps: one per email address, and
 *                          each row with no email counted once.
 *   "Supporters you can email"
 *                          distinct emails on file across the join form,
 *                          actions and stories (collectSupporters). A person
 *                          who took part with no email, or whose address is a
 *                          reserved example domain, is not in it.
 *
 * `campaigns.action_count` is none of these. It is an engagement counter that
 * moves once per official engaged, and is not shown to organisations.
 */
type DbClient = ReturnType<typeof createAdminClient>;

export interface InitiativeCounts {
  /** The campaign plus its steps. */
  campaignIds: string[];
  /** People: distinct, see countDistinctParticipants. */
  participants: number;
  /** Messages sent: every row except the not-sent statuses. */
  messages: number;
  /** Of those messages, what became of them. */
  delivered: number;
  inFlight: number;
  /** Rows that never reached anyone. Not part of `messages`. */
  notDelivered: number;
  /** Sent by the person from their own mail app, so the outcome is not ours
   *  to know. This is most mail today and must not be read as failure. */
  selfSent: number;
  stories: number;
}

const NOT_SENT = new Set(NOT_SENT_STATUSES);

/** A drafted, started, failed, refused, blocked or skipped row never reached anyone. */
export function isMessageSent(status: string | null | undefined): boolean {
  return !NOT_SENT.has((status ?? '').trim());
}

/** PostgREST `.or()` that keeps null statuses and drops the not-sent ones. */
const SENT_OR = `delivery_status.is.null,delivery_status.not.in.(${NOT_SENT_STATUSES.join(',')})`;

/** The campaign and every step beneath it. */
export async function initiativeCampaignIds(db: DbClient, campaignId: string): Promise<string[]> {
  try {
    const { data } = await db.from('campaigns').select('id').eq('parent_campaign_id', campaignId);
    return [campaignId, ...(data ?? []).map((c) => c.id as string)];
  } catch {
    // A step lookup that fails should narrow the count to the campaign
    // itself, never take down the page asking for it.
    return [campaignId];
  }
}

async function countRows(db: DbClient, table: string, apply: (q: never) => unknown): Promise<number> {
  try {
    const base = db.from(table).select('*', { count: 'exact', head: true });
    const { count, error } = (await apply(base as never)) as { count: number | null; error: unknown };
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

/** One email, one person. Rows with no email cannot be told apart, so each is its own. */
export function distinctPeople(emails: Array<string | null | undefined>): number {
  const seen = new Set<string>();
  let withoutEmail = 0;
  for (const raw of emails) {
    const email = (raw ?? '').trim().toLowerCase();
    if (email) seen.add(email);
    else withoutEmail += 1;
  }
  return seen.size + withoutEmail;
}

/**
 * People, counted once each.
 *
 * `campaign_actions` holds one row per visit that took action, not one per
 * person. On 2026-11-12 the Seneca Hills rezoning campaign had five rows from
 * four addresses, because somebody came back and acted twice, and every
 * surface reported five people. Counting rows overstates people by however
 * many came back.
 *
 * Rows with no email cannot be deduplicated, so each is counted once. That
 * can still overstate, and it is the honest ceiling rather than a guess.
 *
 * Paged deliberately: an unpaged select stops at PostgREST's default limit
 * without saying so, which is the failure the message counts above were
 * already rewritten to avoid.
 */
async function countDistinctParticipants(db: DbClient, campaignIds: string[]): Promise<number> {
  const PAGE = 1000;
  const emails: Array<string | null> = [];
  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from('campaign_actions')
        .select('participant_email')
        .in('campaign_id', campaignIds)
        .range(from, from + PAGE - 1);
      if (error || !data) break;
      for (const row of data as Array<{ participant_email?: string | null }>) emails.push(row.participant_email ?? null);
      if (data.length < PAGE) break;
    }
  } catch {
    return 0;
  }
  return distinctPeople(emails);
}

/**
 * Exact counts for an initiative. Never throws: a count that fails comes back
 * as zero rather than taking down the page that asked for it.
 */
export async function getInitiativeCounts(db: DbClient, campaignId: string): Promise<InitiativeCounts> {
  // `initiativeCampaignIds` always returns at least the campaign itself.
  const campaignIds = await initiativeCampaignIds(db, campaignId);

  const inIds = <T>(q: T): T => (q as { in: (c: string, v: string[]) => T }).in('campaign_id', campaignIds);
  type Chain = {
    in: (c: string, v: string[]) => unknown;
    or: (f: string) => unknown;
    eq: (c: string, v: string) => unknown;
  };
  const delivered = statusesForOutcome('delivered');
  const inFlight = statusesForOutcome('in_flight');
  const notSent = NOT_SENT_STATUSES;

  const [participants, messages, d, f, n, stories] = await Promise.all([
    countDistinctParticipants(db, campaignIds),
    countRows(db, 'messages', (q) => (inIds(q) as unknown as Chain).or(SENT_OR)),
    countRows(db, 'messages', (q) => (inIds(q) as unknown as Chain).in('delivery_status', delivered)),
    countRows(db, 'messages', (q) => (inIds(q) as unknown as Chain).in('delivery_status', inFlight)),
    countRows(db, 'messages', (q) => (inIds(q) as unknown as Chain).in('delivery_status', notSent)),
    countRows(db, 'stories', (q) => (inIds(q) as unknown as Chain).eq('status', 'active')),
  ]);

  // Everything else that was sent is mail the person sent themselves, plus
  // any status this vocabulary has not met yet. Derived rather than queried so
  // the three sent buckets always sum to `messages`.
  const selfSent = Math.max(0, messages - d - f);

  return { campaignIds, participants, messages, delivered: d, inFlight: f, notDelivered: n, selfSent, stories };
}

/**
 * The headline pair for a campaign card or tile: how many people, and how
 * many messages. Prefers real rows; falls back to the stored counter only
 * when the count could not be taken, so a card never renders blank.
 */
export function participantsLabel(counts: InitiativeCounts, storedActionCount?: number | null): number {
  return counts.participants || Number(storedActionCount ?? 0) || 0;
}

export interface PeopleAndMessages {
  /** Distinct people who took part. */
  participants: number;
  /** Messages sent. */
  messages: number;
}

export type PortfolioCounts = PeopleAndMessages;

interface CampaignLink {
  id: string;
  parent_campaign_id?: string | null;
}

export interface CountRows {
  actions: Array<{ campaign_id: string; participant_email: string | null }>;
  messages: Array<{ campaign_id: string; delivery_status: string | null }>;
}

/**
 * Every page that lists campaigns reads its numbers from one of these, so the
 * card, the report line and the manage header cannot disagree.
 */
export interface CountsIndex {
  /** A top-level campaign and all its steps, or a step on its own. */
  initiative(campaignId: string): PeopleAndMessages;
  /** Exactly this campaign's own rows, steps not included. */
  own(campaignId: string): PeopleAndMessages;
  /** Everything in the set, with people counted once across campaigns. */
  portfolio: PeopleAndMessages;
}

/** Pure: rows in, index out. */
export function buildCountsIndex(campaigns: CampaignLink[], rows: CountRows): CountsIndex {
  const ownEmails = new Map<string, Array<string | null>>();
  const ownMessages = new Map<string, number>();
  for (const a of rows.actions) {
    const list = ownEmails.get(a.campaign_id) ?? [];
    list.push(a.participant_email);
    ownEmails.set(a.campaign_id, list);
  }
  for (const m of rows.messages) {
    if (isMessageSent(m.delivery_status)) ownMessages.set(m.campaign_id, (ownMessages.get(m.campaign_id) ?? 0) + 1);
  }
  const childrenOf = new Map<string, string[]>();
  for (const c of campaigns) {
    if (!c.parent_campaign_id) continue;
    const list = childrenOf.get(c.parent_campaign_id) ?? [];
    list.push(c.id);
    childrenOf.set(c.parent_campaign_id, list);
  }
  const pair = (ids: string[]): PeopleAndMessages => ({
    participants: distinctPeople(ids.flatMap((id) => ownEmails.get(id) ?? [])),
    messages: ids.reduce((n, id) => n + (ownMessages.get(id) ?? 0), 0),
  });
  return {
    initiative: (id) => pair([id, ...(childrenOf.get(id) ?? [])]),
    own: (id) => pair([id]),
    portfolio: pair(campaigns.map((c) => c.id)),
  };
}

/** Page through one table so a large organisation is never silently cut short. */
async function pageAll<T>(
  db: DbClient,
  table: string,
  columns: string,
  campaignIds: string[],
): Promise<T[] | null> {
  const PAGE = 1000;
  const out: T[] = [];
  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from(table)
        .select(columns)
        .in('campaign_id', campaignIds)
        .order('id')
        .range(from, from + PAGE - 1);
      if (error || !data) return null;
      out.push(...(data as unknown as T[]));
      if (data.length < PAGE) break;
    }
  } catch {
    return null;
  }
  return out;
}

/**
 * Counts for a set of campaigns, in two paged reads rather than one query per
 * campaign. Null when either read failed, so the caller can say so rather
 * than render a zero.
 */
export async function getCountsIndex(db: DbClient, campaigns: CampaignLink[]): Promise<CountsIndex | null> {
  const ids = campaigns.map((c) => c.id);
  if (ids.length === 0) return buildCountsIndex([], { actions: [], messages: [] });
  const [actions, messages] = await Promise.all([
    pageAll<CountRows['actions'][number]>(db, 'campaign_actions', 'campaign_id, participant_email', ids),
    pageAll<CountRows['messages'][number]>(db, 'messages', 'campaign_id, delivery_status', ids),
  ]);
  if (!actions || !messages) return null;
  return buildCountsIndex(campaigns, { actions, messages });
}

/**
 * Participants and messages across a whole set of campaigns.
 *
 * The organization dashboard used to sum `campaigns.action_count` and label
 * it "Supporters mobilized". That counter is incremented once per official
 * engaged, and again for every follow-up message, so a single person writing
 * to two senators and a representative moved it by three. The first fix
 * counted `campaign_actions` rows, which is still one row per visit: 753 rows
 * for a demo organisation with 570 people.
 *
 * Returns null when the count cannot be taken, so the caller can fall back to
 * the stored counter and relabel rather than render a zero.
 */
export async function getPortfolioCounts(db: DbClient, campaignIds: string[]): Promise<PortfolioCounts | null> {
  if (campaignIds.length === 0) return { participants: 0, messages: 0 };
  const index = await getCountsIndex(db, campaignIds.map((id) => ({ id })));
  return index ? index.portfolio : null;
}

/**
 * People who took part in a campaign and its steps, counted once each.
 *
 * A light version of getInitiativeCounts for surfaces that want the people
 * number on its own, such as the public campaign page, without paying for
 * the message-status counts it does not render.
 */
export async function countCampaignParticipants(db: DbClient, campaignId: string): Promise<number> {
  const campaignIds = await initiativeCampaignIds(db, campaignId);
  return countDistinctParticipants(db, campaignIds);
}

/**
 * Supporters the organisation can email: distinct addresses on file across the
 * join form, actions and stories. Always at most the people who took part plus
 * the people who joined, and never the same as either, so its label must say
 * what it is.
 */
export async function countEmailableSupporters(db: DbClient, orgUserId: string): Promise<number> {
  const rollup = await collectSupporters(db, orgUserId);
  return rollup.supporters.length;
}
