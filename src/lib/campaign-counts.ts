import type { createAdminClient } from '@/lib/supabase';
import { statusesForOutcome } from '@/lib/delivery-status';
import { isOperatorOrTestSender, senderKey } from '@/lib/trends-filters';
import { normalizeEmail } from '@/lib/return-link';
import { collectSupporters } from '@/lib/org-supporters';
import { fetchAllRowsIn } from '@/lib/paged';
import { ALL_TIME, filterByPeriod, type ReportPeriod } from '@/lib/report-period';

/**
 * One count of an initiative, for every screen an organization reads.
 *
 * Organization screens used to give different answers for the same campaign:
 * some read a stored counter, some counted rows, and the breakdowns under a
 * headline counted a different set of rows than the headline did. This file is
 * the one place that decides which rows count and what each number means.
 * Everything below is computed from the same rows, `CountedRow[]`, by the same
 * function, `summarizeRows`. A screen that needs a number takes it from there.
 *
 * Which rows count. A row in `messages` is one person's action toward one
 * official. Its `delivery_status` puts it in exactly one bucket:
 *
 *   delivered     cwc_delivered, webform_delivered          letter
 *   in flight     cwc/webform submitted, queued, held,      letter
 *                 pending_review
 *   own email     email_opened, opened, sent                letter
 *   call          called                                    not a letter
 *   copy or form  email_copied, copied, form_opened,        not a letter
 *                 website_opened
 *   failed        cwc/webform failed, refused, blocked,     counts nowhere
 *                 skipped
 *   draft         drafted, initiated                        counts nowhere
 *
 * "Letters sent" is delivered + in flight + own email, and nothing else.
 * Calls, copied text and opened office forms are shown on their own line.
 * Drafts and failures are in no total. A row with no status is read from its
 * delivery method (email is own email, phone is a call) and otherwise counts
 * nowhere, as does a status this file does not know.
 *
 * Whose rows count. The public trends page leaves out our own test sends and
 * the canary (OPERATOR_EMAILS, TEST_NAMES, blank-name backfill rows). So does
 * every organization count, through the same function
 * (`isOperatorOrTestSender`). Campaigns whose slug starts with `demo-` are the
 * exception: they show the numbers they were seeded with.
 *
 * "People who took part" is the number of distinct people with at least one
 * counted row in `messages` (letter, call, copy or form open) OR a recorded
 * participation in `campaign_actions` for the campaign or its steps. The
 * second source exists because letters were once not saved: for months every
 * letter to a local official was rejected, so people took part and left no
 * message row. A person is one lowercased, trimmed email address across both
 * sources, or name and place when there is no address, and is counted once
 * across steps and across campaigns. Test and operator rows are left out of
 * both sources. A participation never adds to "Letters sent" or to any letter
 * breakdown, and a draft still does not make a letter.
 *
 * Stories and signatures also make people, and never letters. A story counts
 * while its status is active and it is not revoked; a signature counts while it
 * is not withdrawn. They are matched with letter writers by email where an
 * email is stored. A story stores one only with the storyteller's permission
 * to be contacted, so a person who writes a letter and shares a story without
 * that permission counts as two people. The same operator and test rules apply
 * where the row carries a name or email, and a report period limits them by
 * their created time like any other row.
 *
 * `campaigns.action_count` is none of this. It is an engagement counter that
 * moves once per official engaged, and organizations never see it except as a
 * last resort when the rows cannot be read.
 */
type DbClient = ReturnType<typeof createAdminClient>;

/* ------------------------------------------------------------------ */
/* Buckets                                                             */
/* ------------------------------------------------------------------ */

export type MessageBucket = 'delivered' | 'in_flight' | 'own_email' | 'call' | 'copy_or_form' | 'failed';

/**
 * A recorded participation (a `campaign_actions` row), a story or a signature.
 * Each makes a person and never a letter.
 */
export type RowBucket = MessageBucket | 'participation' | 'story' | 'signature';

/** The buckets that are not rows of `messages`. */
const NON_MESSAGE_BUCKETS: readonly RowBucket[] = ['participation', 'story', 'signature'];

/**
 * True for a row that came from `messages` (a letter, call, copy, form open or
 * a failed delivery). Every list of letters and every letters file filters with
 * this, so a story or a signature can never appear in one.
 */
export function isMessageRow(row: { bucket: RowBucket }): boolean {
  return !NON_MESSAGE_BUCKETS.includes(row.bucket);
}

/** The buckets that make up "Letters sent". */
export const LETTER_BUCKETS: readonly MessageBucket[] = ['delivered', 'in_flight', 'own_email'];

const DELIVERED = new Set(statusesForOutcome('delivered'));
const IN_FLIGHT = new Set(statusesForOutcome('in_flight'));
const FAILED = new Set(statusesForOutcome('not_delivered'));
const OWN_EMAIL = new Set(['email_opened', 'opened', 'sent']);
const CALL = new Set(['called']);
const COPY_OR_FORM = new Set(['email_copied', 'copied', 'form_opened', 'website_opened']);
const DRAFT = new Set(['drafted', 'initiated']);

/** Which bucket a row is in, or null when it counts nowhere (a draft, or a value this file does not know). */
export function classifyMessage(
  status: string | null | undefined,
  method?: string | null,
): MessageBucket | null {
  const s = (status ?? '').trim();
  if (!s) {
    const m = (method ?? '').trim();
    if (m === 'email') return 'own_email';
    if (m === 'phone') return 'call';
    return null;
  }
  if (DRAFT.has(s)) return null;
  if (DELIVERED.has(s)) return 'delivered';
  if (IN_FLIGHT.has(s)) return 'in_flight';
  if (FAILED.has(s)) return 'failed';
  if (OWN_EMAIL.has(s)) return 'own_email';
  if (CALL.has(s)) return 'call';
  if (COPY_OR_FORM.has(s)) return 'copy_or_form';
  return null;
}

export function isLetterBucket(b: RowBucket | null): boolean {
  return b !== null && (LETTER_BUCKETS as readonly RowBucket[]).includes(b);
}

/** Is this a letter sent, going by its status alone? */
export function isMessageSent(status: string | null | undefined, method?: string | null): boolean {
  return isLetterBucket(classifyMessage(status, method));
}

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

export interface MessageRow {
  id?: string;
  campaign_id: string;
  advocate_email?: string | null;
  advocate_name?: string | null;
  advocate_city?: string | null;
  advocate_state?: string | null;
  delivery_status?: string | null;
  delivery_method?: string | null;
  legislator_id?: string | null;
  legislator_name?: string | null;
  legislator_party?: string | null;
  legislator_level?: string | null;
  legislator_chamber?: string | null;
  message_intent?: string | null;
  created_at?: string | null;
}

export interface CountedRow extends MessageRow {
  bucket: RowBucket;
}

/** A `campaign_actions` row: one recorded participation. */
export interface ActionRow {
  id?: string;
  campaign_id: string;
  participant_email?: string | null;
  participant_name?: string | null;
  participant_city?: string | null;
  participant_state?: string | null;
  created_at?: string | null;
}

export const ACTION_COLUMNS = 'id, campaign_id, participant_email, participant_name, participant_city, participant_state, created_at';

/**
 * The message columns a headline count needs. The dashboard shows people,
 * letters, stories and signatures only, so it skips the official, party and
 * intent columns that only the breakdowns read.
 */
export const MESSAGE_COUNT_COLUMNS =
  'id, campaign_id, advocate_email, advocate_name, advocate_city, advocate_state, delivery_status, delivery_method, created_at';

export const MESSAGE_COLUMNS =
  'id, campaign_id, advocate_email, advocate_name, advocate_city, advocate_state, delivery_status, delivery_method, legislator_id, legislator_name, legislator_party, legislator_level, legislator_chamber, message_intent, created_at';

export interface CampaignLink {
  id: string;
  parent_campaign_id?: string | null;
  slug?: string | null;
}

export function isDemoSlug(slug: string | null | undefined): boolean {
  return !!slug && slug.startsWith('demo-');
}

/**
 * The rows that can count anywhere: classified, minus operator and test sends
 * (except on demo campaigns). Drafts and unknown statuses are dropped here.
 * Failed rows stay, marked, so the one place that mentions them ("failed and
 * not counted") applies the same sender rules as everything else.
 */
export function countableRows(rows: MessageRow[], campaigns: CampaignLink[]): CountedRow[] {
  const demoIds = new Set(campaigns.filter((c) => isDemoSlug(c.slug)).map((c) => c.id));
  const out: CountedRow[] = [];
  for (const r of rows) {
    const bucket = classifyMessage(r.delivery_status, r.delivery_method);
    if (!bucket) continue;
    if (!demoIds.has(r.campaign_id) && isOperatorOrTestSender(r)) continue;
    out.push({ ...r, bucket });
  }
  return out;
}

/**
 * Recorded participations as counted rows. Same operator and test rules as
 * messages, and demo campaigns are exempt in the same way.
 */
export function participationRows(actions: ActionRow[], campaigns: CampaignLink[]): CountedRow[] {
  const demoIds = new Set(campaigns.filter((c) => isDemoSlug(c.slug)).map((c) => c.id));
  const out: CountedRow[] = [];
  for (const a of actions) {
    const row: CountedRow = {
      id: a.id ? `action:${a.id}` : undefined,
      campaign_id: a.campaign_id,
      advocate_email: a.participant_email ?? null,
      advocate_name: a.participant_name ?? null,
      advocate_city: a.participant_city ?? null,
      advocate_state: a.participant_state ?? null,
      created_at: a.created_at ?? null,
      bucket: 'participation',
    };
    if (!demoIds.has(a.campaign_id) && isOperatorOrTestSender(row)) continue;
    out.push(row);
  }
  return out;
}

/** A story, as far as counting goes. Only live stories are fetched. */
export interface StoryCountRow {
  id?: string;
  campaign_id: string;
  storyteller_name?: string | null;
  storyteller_email?: string | null;
  status?: string | null;
  revoked_at?: string | null;
  created_at?: string | null;
}

/** A signature, as far as counting goes. Only signatures not withdrawn are fetched. */
export interface SignatureCountRow {
  id?: string;
  campaign_id: string;
  name?: string | null;
  email?: string | null;
  city?: string | null;
  state?: string | null;
  withdrawn_at?: string | null;
  created_at?: string | null;
}

export const STORY_COLUMNS = 'id, campaign_id, storyteller_name, storyteller_email, status, revoked_at, created_at';
export const SIGNATURE_COLUMNS = 'id, campaign_id, name, email, city, state, withdrawn_at, created_at';

/**
 * Live stories as counted rows. A story is live when its status is active and
 * it is not revoked. The operator and test rules read the name and email the
 * row carries. A storyteller is told apart from other people by email only,
 * because a story stores an email only with the storyteller's permission to be
 * contacted: with none, the story is its own person rather than merging with
 * another storyteller who shares a first name.
 */
export function storyRows(stories: StoryCountRow[], campaigns: CampaignLink[]): CountedRow[] {
  const demoIds = new Set(campaigns.filter((c) => isDemoSlug(c.slug)).map((c) => c.id));
  const out: CountedRow[] = [];
  for (const st of stories) {
    if ((st.status ?? 'active') !== 'active' || st.revoked_at) continue;
    const carried = { advocate_email: st.storyteller_email ?? null, advocate_name: st.storyteller_name ?? null };
    if (!demoIds.has(st.campaign_id) && isOperatorOrTestSender(carried)) continue;
    out.push({
      id: st.id ? `story:${st.id}` : undefined,
      campaign_id: st.campaign_id,
      advocate_email: carried.advocate_email,
      advocate_name: null,
      created_at: st.created_at ?? null,
      bucket: 'story',
    });
  }
  return out;
}

/** Signatures not withdrawn, as counted rows. Same sender rules as letters. */
export function signatureRows(signatures: SignatureCountRow[], campaigns: CampaignLink[]): CountedRow[] {
  const demoIds = new Set(campaigns.filter((c) => isDemoSlug(c.slug)).map((c) => c.id));
  const out: CountedRow[] = [];
  for (const sg of signatures) {
    if (sg.withdrawn_at) continue;
    const row: CountedRow = {
      id: sg.id ? `signature:${sg.id}` : undefined,
      campaign_id: sg.campaign_id,
      advocate_email: sg.email ?? null,
      advocate_name: sg.name ?? null,
      advocate_city: sg.city ?? null,
      advocate_state: sg.state ?? null,
      created_at: sg.created_at ?? null,
      bucket: 'signature',
    };
    if (!demoIds.has(sg.campaign_id) && isOperatorOrTestSender(row)) continue;
    out.push(row);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export interface OfficialTally {
  name: string;
  party: string | null;
  level: string | null;
  chamber: string | null;
  /** Letters addressed to this official. */
  letters: number;
}

export interface CountSummary {
  /** People who took part: distinct people with a letter, call, copy or form open. */
  participants: number;
  /** Letters sent: delivered + in flight + own email. */
  messages: number;
  /** Live stories. A story is never a letter. */
  stories: number;
  /** Signatures not withdrawn. A signature is never a letter. */
  signatures: number;
  delivered: number;
  inFlight: number;
  /** Letters the person opened in their own email app. */
  selfSent: number;
  /** Not letters: shown on their own lines. */
  calls: number;
  copiedOrFormOpened: number;
  /** Failed, refused, blocked or skipped. In no total. */
  notDelivered: number;
  /** Officials with at least one letter. */
  officials: number;
  officialLevels: { federal: number; state: number; local: number };
  /** Letters by the official's party. Letters to an official with no party on file are not in it. */
  parties: { democratic: number; republican: number; other: number };
  /** Every official written to, most letters first. */
  topOfficials: OfficialTally[];
  /** Letters by how they travelled, most first. Sums to `messages`. */
  deliveryMethods: Array<{ method: string; count: number }>;
  intents: { persuade: number; thank: number };
  /** Where the people who took part are, as people. */
  states: Array<{ state: string; people: number }>;
  cities: Array<{ city: string; state: string | null; people: number }>;
}

export function emptySummary(): CountSummary {
  return summarizeRows([]);
}

function methodOf(row: CountedRow): string {
  const s = (row.delivery_status ?? '').trim();
  if (s.startsWith('cwc_')) return 'cwc';
  if (s.startsWith('webform_')) return 'webform';
  if (s === 'pending_review') return row.delivery_method === 'webform' ? 'webform' : 'cwc';
  return 'email';
}

/** Ids the participate flow gives to addresses an organization added. */
export function isAddedAddress(id: string | null | undefined): boolean {
  const v = (id ?? '').trim();
  return v.startsWith('fixed:') || v.startsWith('case-contact:');
}

function partyBucket(raw: string | null | undefined): 'democratic' | 'republican' | 'other' | null {
  const p = (raw ?? '').trim();
  if (!p) return null;
  if (/^d/i.test(p)) return 'democratic';
  if (/^r/i.test(p)) return 'republican';
  return 'other';
}

/** The person behind a row. A key two rows share is one person. */
export function personKey(row: MessageRow): string {
  const email = normalizeEmail(row.advocate_email);
  if (email) return `e:${email}`;
  const byPlace = senderKey({ ...row, advocate_email: null });
  // Nothing to tell this person apart by: they stand alone rather than
  // merging with every other nameless row.
  return byPlace.replace(/\|/g, '') === '' ? `x:${row.id ?? ''}` : byPlace;
}

export interface PersonActivity {
  key: string;
  name: string | null;
  city: string | null;
  state: string | null;
  firstMs: number;
  lastMs: number;
  /** Letters (not calls or copies) this person sent. */
  letters: number;
}

function ms(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
}

/**
 * Every person who took part, once. A person is anyone with a letter, call,
 * copy or form open; a failed row does not make someone a participant.
 */
export function personActivity(rows: CountedRow[]): PersonActivity[] {
  const byKey = new Map<string, PersonActivity>();
  // Oldest first, so the place and name on a person come from their first row
  // whatever order the database returned.
  const ordered = rows.filter((r) => r.bucket !== 'failed').sort((a, b) => ms(a.created_at) - ms(b.created_at));
  for (const r of ordered) {
    const key = personKey(r);
    const t = ms(r.created_at);
    const p = byKey.get(key);
    if (!p) {
      byKey.set(key, {
        key,
        name: (r.advocate_name ?? '').trim() || null,
        city: (r.advocate_city ?? '').trim() || null,
        state: (r.advocate_state ?? '').trim() || null,
        firstMs: t,
        lastMs: t,
        letters: isLetterBucket(r.bucket) ? 1 : 0,
      });
      continue;
    }
    p.lastMs = Math.max(p.lastMs, t);
    if (isLetterBucket(r.bucket)) p.letters += 1;
    if (!p.state) p.state = (r.advocate_state ?? '').trim() || null;
    if (!p.city) p.city = (r.advocate_city ?? '').trim() || null;
  }
  return [...byKey.values()];
}

/** Distinct people with a counted row (not a failed one) created in [fromMs, toMs). */
export function peopleInWindow(rows: CountedRow[], fromMs: number, toMs: number): number {
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.bucket === 'failed') continue;
    const t = ms(r.created_at);
    if (t >= fromMs && t < toMs) seen.add(personKey(r));
  }
  return seen.size;
}

/** Pure: counted rows in, every number out. The only place these are computed. */
export function summarizeRows(rows: CountedRow[]): CountSummary {
  let delivered = 0;
  let inFlight = 0;
  let selfSent = 0;
  let calls = 0;
  let copiedOrFormOpened = 0;
  let notDelivered = 0;
  let stories = 0;
  let signatures = 0;
  const parties = { democratic: 0, republican: 0, other: 0 };
  const intents = { persuade: 0, thank: 0 };
  const officials = new Map<string, OfficialTally & { level: string | null }>();
  const methods = new Map<string, number>();

  for (const r of rows) {
    switch (r.bucket) {
      case 'delivered': delivered++; break;
      case 'in_flight': inFlight++; break;
      case 'own_email': selfSent++; break;
      case 'call': calls++; break;
      case 'copy_or_form': copiedOrFormOpened++; break;
      case 'failed': notDelivered++; break;
      case 'story': stories++; break;
      case 'signature': signatures++; break;
    }
    if (!isLetterBucket(r.bucket)) continue;

    // A letter to an address the organization added (a committee inbox) is a
    // letter sent and is listed under the name given, but it is not a
    // legislator, so it has no party.
    const party = isAddedAddress(r.legislator_id) ? null : partyBucket(r.legislator_party);
    if (party) parties[party] += 1;
    if (r.message_intent === 'persuade') intents.persuade += 1;
    else if (r.message_intent === 'thank') intents.thank += 1;
    const m = methodOf(r);
    methods.set(m, (methods.get(m) ?? 0) + 1);

    const name = (r.legislator_name ?? '').trim();
    const id = (r.legislator_id ?? '').trim();
    if (!name && !id) continue;
    const key = id ? `id:${id}` : `n:${name.toLowerCase()}`;
    const existing = officials.get(key);
    if (existing) existing.letters += 1;
    else
      officials.set(key, {
        name: name || id,
        party: (r.legislator_party ?? '').trim() || null,
        level: (r.legislator_level ?? '').trim() || null,
        chamber: (r.legislator_chamber ?? '').trim() || null,
        letters: 1,
      });
  }

  const levels = { federal: 0, state: 0, local: 0 };
  for (const o of officials.values()) {
    if (o.level === 'federal') levels.federal += 1;
    else if (o.level === 'state') levels.state += 1;
    else if (o.level === 'local') levels.local += 1;
  }

  const people = personActivity(rows);
  const stateAgg = new Map<string, number>();
  const cityAgg = new Map<string, { city: string; state: string | null; people: number }>();
  for (const p of people) {
    if (p.state) stateAgg.set(p.state, (stateAgg.get(p.state) ?? 0) + 1);
    if (p.city) {
      const k = `${p.city.toLowerCase()}|${p.state ?? ''}`;
      const c = cityAgg.get(k);
      if (c) c.people += 1;
      else cityAgg.set(k, { city: p.city, state: p.state, people: 1 });
    }
  }

  return {
    participants: people.length,
    messages: delivered + inFlight + selfSent,
    stories,
    signatures,
    delivered,
    inFlight,
    selfSent,
    calls,
    copiedOrFormOpened,
    notDelivered,
    officials: officials.size,
    officialLevels: levels,
    parties,
    topOfficials: [...officials.values()].sort((a, b) => b.letters - a.letters || a.name.localeCompare(b.name)),
    deliveryMethods: [...methods.entries()].map(([method, count]) => ({ method, count })).sort((a, b) => b.count - a.count),
    intents,
    states: [...stateAgg.entries()].map(([state, n]) => ({ state, people: n })).sort((a, b) => b.people - a.people || a.state.localeCompare(b.state)),
    cities: [...cityAgg.values()].sort((a, b) => b.people - a.people || a.city.localeCompare(b.city)),
  };
}

/**
 * The line under "Letters sent" that says what the letters were. Its parts add
 * up to the headline, and what is not a letter is named after it.
 */
export function lettersBreakdownLine(s: Pick<CountSummary, 'delivered' | 'inFlight' | 'selfSent' | 'calls' | 'copiedOrFormOpened' | 'notDelivered'>): string | undefined {
  const n = (v: number) => v.toLocaleString();
  const letters: string[] = [];
  if (s.delivered) letters.push(`${n(s.delivered)} delivered by My Democracy`);
  if (s.inFlight) letters.push(`${n(s.inFlight)} being delivered`);
  if (s.selfSent) letters.push(`${n(s.selfSent)} opened in the person's own email app`);
  const others: string[] = [];
  if (s.calls) others.push(`Calls: ${n(s.calls)}.`);
  if (s.copiedOrFormOpened) others.push(`Text copied or office form opened: ${n(s.copiedOrFormOpened)}.`);
  if (s.notDelivered) others.push(`${n(s.notDelivered)} failed and ${s.notDelivered === 1 ? 'is' : 'are'} not counted.`);
  const first = letters.length ? `${letters.join(' · ')}.` : '';
  const out = [first, ...others].filter(Boolean).join(' ');
  return out || undefined;
}

/* ------------------------------------------------------------------ */
/* Index                                                               */
/* ------------------------------------------------------------------ */

export interface PeopleAndMessages {
  /** Distinct people who took part. */
  participants: number;
  /** Letters sent. */
  messages: number;
  /** Live stories. */
  stories: number;
  /** Signatures not withdrawn. */
  signatures: number;
}

export type PortfolioCounts = PeopleAndMessages;

/**
 * Every page that shows a count reads it from one of these, so the card, the
 * hub, the steps, and both reports cannot disagree.
 */
export interface CountsIndex {
  /** A top-level campaign and all its steps, or a step on its own. */
  initiative(campaignId: string): CountSummary;
  /** Exactly this campaign's own rows, steps not included. */
  own(campaignId: string): CountSummary;
  /** Everything in the set, with people counted once across campaigns. */
  portfolio: CountSummary;
  /** The counted rows behind `initiative`, for lists and files. */
  initiativeRows(campaignId: string): CountedRow[];
  /** The counted rows behind `own`: this campaign only, steps not included. */
  ownRows(campaignId: string): CountedRow[];
}

/** Pure: rows in, index out. */
export function buildCountsIndex(
  campaigns: CampaignLink[],
  rows: MessageRow[],
  actions: ActionRow[] = [],
  stories: StoryCountRow[] = [],
  signatures: SignatureCountRow[] = [],
): CountsIndex {
  const counted = [
    ...countableRows(rows, campaigns),
    ...participationRows(actions, campaigns),
    ...storyRows(stories, campaigns),
    ...signatureRows(signatures, campaigns),
  ];
  const byCampaign = new Map<string, CountedRow[]>();
  for (const r of counted) {
    const list = byCampaign.get(r.campaign_id) ?? [];
    list.push(r);
    byCampaign.set(r.campaign_id, list);
  }
  const childrenOf = new Map<string, string[]>();
  for (const c of campaigns) {
    if (!c.parent_campaign_id) continue;
    const list = childrenOf.get(c.parent_campaign_id) ?? [];
    list.push(c.id);
    childrenOf.set(c.parent_campaign_id, list);
  }
  const rowsFor = (ids: string[]) => ids.flatMap((id) => byCampaign.get(id) ?? []);
  const cache = new Map<string, CountSummary>();
  const memo = (key: string, ids: string[]) => {
    const hit = cache.get(key);
    if (hit) return hit;
    const s = summarizeRows(rowsFor(ids));
    cache.set(key, s);
    return s;
  };
  const initiativeIds = (id: string) => [id, ...(childrenOf.get(id) ?? [])];
  return {
    initiative: (id) => memo(`i:${id}`, initiativeIds(id)),
    own: (id) => memo(`o:${id}`, [id]),
    portfolio: memo('portfolio', campaigns.map((c) => c.id)),
    initiativeRows: (id) => rowsFor(initiativeIds(id)),
    ownRows: (id) => rowsFor([id]),
  };
}

/** Every message row for these campaigns, a page at a time. Null when a read failed. */
export async function fetchMessageRows(
  db: DbClient,
  campaignIds: string[],
  columns: string = MESSAGE_COLUMNS,
): Promise<MessageRow[] | null> {
  if (campaignIds.length === 0) return [];
  return fetchAllRowsIn<MessageRow>(campaignIds, (slice, from, to) =>
    db.from('messages').select(columns).in('campaign_id', slice).order('id').range(from, to),
  );
}

/** Every recorded participation for these campaigns, a page at a time. Null when a read failed. */
export async function fetchActionRows(db: DbClient, campaignIds: string[]): Promise<ActionRow[] | null> {
  if (campaignIds.length === 0) return [];
  return fetchAllRowsIn<ActionRow>(campaignIds, (slice, from, to) =>
    db.from('campaign_actions').select(ACTION_COLUMNS).in('campaign_id', slice).order('id').range(from, to),
  );
}

/** Every live story for these campaigns, a page at a time. Null when a read failed. */
export async function fetchStoryRows(db: DbClient, campaignIds: string[]): Promise<StoryCountRow[] | null> {
  if (campaignIds.length === 0) return [];
  return fetchAllRowsIn<StoryCountRow>(campaignIds, (slice, from, to) =>
    db
      .from('stories')
      .select(STORY_COLUMNS)
      .in('campaign_id', slice)
      .eq('status', 'active')
      .is('revoked_at', null)
      .order('id')
      .range(from, to),
  );
}

/** Every signature not withdrawn for these campaigns, a page at a time. Null when a read failed. */
export async function fetchSignatureRows(db: DbClient, campaignIds: string[]): Promise<SignatureCountRow[] | null> {
  if (campaignIds.length === 0) return [];
  return fetchAllRowsIn<SignatureCountRow>(campaignIds, (slice, from, to) =>
    db
      .from('campaign_signatures')
      .select(SIGNATURE_COLUMNS)
      .in('campaign_id', slice)
      .is('withdrawn_at', null)
      .order('id')
      .range(from, to),
  );
}

/** The four sources of an initiative's rows, read together. Null when any read failed. */
export async function fetchInitiativeSources(
  db: DbClient,
  campaignIds: string[],
  messageColumns: string = MESSAGE_COLUMNS,
) {
  const [rows, actions, stories, signatures] = await Promise.all([
    fetchMessageRows(db, campaignIds, messageColumns),
    fetchActionRows(db, campaignIds),
    fetchStoryRows(db, campaignIds),
    fetchSignatureRows(db, campaignIds),
  ]);
  if (!rows || !actions || !stories || !signatures) return null;
  return { rows, actions, stories, signatures };
}

/**
 * Counts for a set of campaigns, in one paged read. Null when the read failed,
 * so the caller can say so rather than render a zero.
 */
export async function getCountsIndex(
  db: DbClient,
  campaigns: CampaignLink[],
  period: ReportPeriod = ALL_TIME,
  messageColumns: string = MESSAGE_COLUMNS,
): Promise<CountsIndex | null> {
  if (campaigns.length === 0) return buildCountsIndex([], []);
  const ids = campaigns.map((c) => c.id);
  const src = await fetchInitiativeSources(db, ids, messageColumns);
  if (!src) return null;
  // The period limits the rows before they are counted, so every figure still
  // comes from `summarizeRows` and nothing is adjusted afterwards. Stories and
  // signatures are limited by when they were created, like letters.
  return buildCountsIndex(
    campaigns,
    filterByPeriod(src.rows, period),
    filterByPeriod(src.actions, period),
    filterByPeriod(src.stories, period),
    filterByPeriod(src.signatures, period),
  );
}

/** The campaign and its steps, with the slugs the demo rule needs. */
export async function initiativeLinks(db: DbClient, campaignId: string): Promise<CampaignLink[]> {
  try {
    const { data, error } = await db
      .from('campaigns')
      .select('id, slug, parent_campaign_id')
      .or(`id.eq.${campaignId},parent_campaign_id.eq.${campaignId}`);
    if (error || !data || !data.some((c) => c.id === campaignId)) return [{ id: campaignId }];
    return data.map((c) => ({
      id: c.id as string,
      slug: (c.slug as string | null) ?? null,
      parent_campaign_id: (c.parent_campaign_id as string | null) ?? null,
    }));
  } catch {
    // A step lookup that fails should narrow the count to the campaign
    // itself, never take down the page asking for it.
    return [{ id: campaignId }];
  }
}

/** The campaign and every step beneath it. */
export async function initiativeCampaignIds(db: DbClient, campaignId: string): Promise<string[]> {
  try {
    const { data } = await db.from('campaigns').select('id').eq('parent_campaign_id', campaignId);
    return [campaignId, ...(data ?? []).map((c) => c.id as string)];
  } catch {
    return [campaignId];
  }
}

/* ------------------------------------------------------------------ */
/* One initiative                                                      */
/* ------------------------------------------------------------------ */

export interface InitiativeCounts extends CountSummary {
  /** The campaign plus its actions. */
  campaignIds: string[];
}

/**
 * Counts for an initiative. THROWS when the rows cannot be read: a zero that
 * means "could not read" is indistinguishable from a campaign nobody wrote to,
 * and the organization assistant would repeat it as fact. Callers catch it and
 * say the counts are unavailable.
 */
export async function getInitiativeCounts(db: DbClient, campaignId: string): Promise<InitiativeCounts> {
  const links = await initiativeLinks(db, campaignId);
  const campaignIds = links.map((l) => l.id);
  const src = await fetchInitiativeSources(db, campaignIds);
  if (!src) throw new Error('Could not read the letters for this campaign.');
  const summary = buildCountsIndex(links, src.rows, src.actions, src.stories, src.signatures).initiative(campaignId);
  return { ...summary, campaignIds };
}

/**
 * The headline number for a campaign card or tile: how many people. Falls
 * back to the stored counter only when the count could not be taken, so a
 * card never renders blank.
 */
export function participantsLabel(counts: { participants: number }, storedActionCount?: number | null): number {
  return counts.participants || Number(storedActionCount ?? 0) || 0;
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
 * Participants and letters across a whole set of campaigns. Null when the
 * count cannot be taken, so the caller can fall back and relabel rather than
 * render a zero.
 */
export async function getPortfolioCounts(db: DbClient, campaigns: CampaignLink[]): Promise<PortfolioCounts | null> {
  const index = await getCountsIndex(db, campaigns);
  return index
    ? {
        participants: index.portfolio.participants,
        messages: index.portfolio.messages,
        stories: index.portfolio.stories,
        signatures: index.portfolio.signatures,
      }
    : null;
}

/**
 * People who signed in to a campaign and its steps, counted once each by email.
 *
 * This reads `campaign_actions`, one row per visit that took action, and is
 * what the PUBLIC campaign page shows. It is not an organization number: no
 * organization screen uses it. Paged, because an unpaged select stops at
 * PostgREST's row limit without saying so.
 */
export async function countCampaignParticipants(db: DbClient, campaignId: string): Promise<number> {
  const campaignIds = await initiativeCampaignIds(db, campaignId);
  const rows = await fetchAllRowsIn<{ participant_email?: string | null }>(campaignIds, (slice, from, to) =>
    db.from('campaign_actions').select('id, participant_email').in('campaign_id', slice).order('id').range(from, to),
  );
  // The public page shows this, and a page should still render if the read
  // fails, so a failure reads as zero here and nowhere on an organization screen.
  return distinctPeople((rows ?? []).map((r) => r.participant_email ?? null));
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

/* ------------------------------------------------------------------ */
/* What each screen loads                                              */
/* ------------------------------------------------------------------ */

/**
 * The dashboard's numbers: the tile across every campaign, and one pair per
 * top-level campaign for its card. Null when the rows could not be read, so
 * the screen says so instead of showing a stored counter.
 */
export async function loadDashboardCounts(
  db: DbClient,
  campaigns: CampaignLink[],
): Promise<{ portfolio: PeopleAndMessages; byInitiative: Record<string, PeopleAndMessages> } | null> {
  const index = await getCountsIndex(db, campaigns, ALL_TIME, MESSAGE_COUNT_COLUMNS);
  if (!index) return null;
  const pair = (s: CountSummary): PeopleAndMessages => ({
    participants: s.participants,
    messages: s.messages,
    stories: s.stories,
    signatures: s.signatures,
  });
  return {
    portfolio: pair(index.portfolio),
    byInitiative: Object.fromEntries(
      campaigns.filter((c) => !c.parent_campaign_id).map((c) => [c.id, pair(index.initiative(c.id))]),
    ),
  };
}

/**
 * Each action's own letters, stories and signatures, and its people, keyed by
 * campaign id, for the actions list. Null when the rows could not be read.
 */
export async function loadActionCounts(
  db: DbClient,
  campaigns: CampaignLink[],
): Promise<Record<string, PeopleAndMessages> | null> {
  const index = await getCountsIndex(db, campaigns);
  if (!index) return null;
  return Object.fromEntries(
    campaigns
      .filter((c) => c.parent_campaign_id)
      .map((c) => {
        const o = index.own(c.id);
        return [c.id, { participants: o.participants, messages: o.messages, stories: o.stories, signatures: o.signatures }];
      }),
  );
}

/**
 * Everything the campaign hub shows about one initiative: the campaign and its
 * steps, the counted rows, and the summary. Throws when the rows cannot be read.
 */
export async function loadInitiative(
  db: DbClient,
  campaign: { id: string; slug: string },
  childLinks: CampaignLink[],
) {
  const links: CampaignLink[] = [
    { id: campaign.id, slug: campaign.slug },
    ...childLinks.map((c) => ({ ...c, parent_campaign_id: campaign.id })),
  ];
  const ids = links.map((l) => l.id);
  const src = await fetchInitiativeSources(db, ids);
  if (!src) throw new Error('Could not read the letters for this campaign.');
  const index = buildCountsIndex(links, src.rows, src.actions, src.stories, src.signatures);
  return { links, index, counted: index.initiativeRows(campaign.id), summary: index.initiative(campaign.id) };
}
