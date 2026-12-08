import { personKey, type CountedRow } from '@/lib/campaign-counts';
import { titleWithBill } from '@/lib/bill-title';
import { WHIP_POSITIONS, emptyWhipTally, type WhipPosition } from '@/lib/whip';

/**
 * The organization's Advocacy page: every official its supporters have
 * written or its team has counted or met, across all of its campaigns, and
 * the vote count for each campaign that has one.
 *
 * Built from what the campaign pages already record: letters (the same
 * counted rows as every report), vote count positions and meeting notes.
 * Nothing here is a new number, so it cannot disagree with a campaign page.
 */

export interface OverviewCampaign {
  id: string;
  slug: string | null;
  headline: string | null;
  bill_ref?: string | null;
  bill_state?: string | null;
  parent_campaign_id?: string | null;
  campaign_type?: string | null;
  outcome?: string | null;
  status?: string | null;
}

export interface PositionRow {
  campaign_id: string;
  legislator_id: string;
  legislator_name: string;
  legislator_party?: string | null;
  legislator_chamber?: string | null;
  position: string;
  updated_at?: string | null;
}

export interface NoteRow {
  campaign_id: string;
  legislator_id?: string | null;
  legislator_name?: string | null;
  hours?: number | null;
  created_at?: string | null;
}

export interface OfficialRow {
  id: string;
  name: string;
  party: string | null;
  chamber: string | null;
  level: string | null;
  /** Letters supporters sent this official, by the definition every report uses. */
  letters: number;
  /** Different people who wrote. */
  people: number;
  /** The team's most recent read of this official, on any campaign. */
  position: WhipPosition | null;
  /** How many campaigns have a position for this official. */
  positionCampaigns: number;
  /** Meetings or calls the team logged. */
  meetings: number;
  hours: number;
  /** The latest letter, position change or meeting. */
  lastContact: string | null;
  /** Two-letter state the official serves, when it can be told. */
  state: string | null;
  /** This official on each campaign, for the expanded row. */
  campaigns: OfficialCampaign[];
  /** False for a roster entry nobody has written, counted or met yet. */
  active: boolean;
}

export interface OfficialCampaign {
  id: string;
  slug: string | null;
  title: string;
  letters: number;
  position: WhipPosition | null;
  meetings: number;
}

/** A legislator from a roster, to list beside the officials with activity. */
export interface RosterEntry {
  id: string;
  name: string;
  party?: string | null;
  chamber?: string | null;
  level?: string | null;
  state?: string | null;
}

export interface CampaignTally {
  id: string;
  slug: string | null;
  title: string;
  tally: Record<WhipPosition, number>;
  counted: number;
  closed: boolean;
}

export interface AdvocacyOverview {
  officials: OfficialRow[];
  voteCounts: CampaignTally[];
  totals: { officials: number; letters: number; meetings: number; hours: number };
}

const later = (a: string | null, b: string | null | undefined): string | null =>
  b && (!a || b > a) ? b : a;

export function buildAdvocacyOverview(input: {
  campaigns: OverviewCampaign[];
  /** Counted letter rows only (see countableRows and isLetterBucket). */
  letters: CountedRow[];
  positions: PositionRow[];
  notes: NoteRow[];
  /** Every legislator in the states the organization works in. Optional. */
  roster?: RosterEntry[];
}): AdvocacyOverview {
  const byId = new Map(input.campaigns.map((c) => [c.id, c]));
  const topOf = (id: string) => byId.get(id)?.parent_campaign_id ?? id;

  type Working = OfficialRow & {
    peopleSet: Set<string>;
    positionAt: string | null;
    states: Map<string, number>;
    perCampaign: Map<string, OfficialCampaign>;
  };
  const rows = new Map<string, Working>();
  const titleOf = (c: OverviewCampaign | undefined) => (c ? titleWithBill(c.bill_ref, c.headline ?? '') || 'Campaign' : 'Campaign');
  const cell = (r: Working, campaignId: string): OfficialCampaign => {
    const top = byId.get(topOf(campaignId));
    const key = top?.id ?? campaignId;
    let c = r.perCampaign.get(key);
    if (!c) {
      c = { id: key, slug: top?.slug ?? null, title: titleOf(top), letters: 0, position: null, meetings: 0 };
      r.perCampaign.set(key, c);
    }
    return c;
  };
  const seeState = (r: Working, code: string | null | undefined) => {
    const st = (code ?? '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(st)) r.states.set(st, (r.states.get(st) ?? 0) + 1);
  };
  const row = (id: string, name: string | null | undefined) => {
    let r = rows.get(id);
    if (!r) {
      r = {
        id, name: name?.trim() || 'Official', party: null, chamber: null, level: null,
        letters: 0, people: 0, position: null, positionCampaigns: 0, meetings: 0, hours: 0, lastContact: null,
        state: null, campaigns: [], active: true,
        peopleSet: new Set(), positionAt: null, states: new Map(), perCampaign: new Map(),
      };
      rows.set(id, r);
    }
    if (r.name === 'Official' && name?.trim()) r.name = name.trim();
    return r;
  };

  for (const m of input.letters) {
    if (!m.legislator_id) continue;
    const r = row(m.legislator_id, m.legislator_name);
    r.letters += 1;
    cell(r, m.campaign_id).letters += 1;
    // A supporter writes their own officials, so their state is the official's.
    seeState(r, m.advocate_state);
    r.peopleSet.add(personKey(m));
    r.party ??= m.legislator_party ?? null;
    r.chamber ??= m.legislator_chamber ?? null;
    r.level ??= m.legislator_level ?? null;
    r.lastContact = later(r.lastContact, m.created_at);
  }

  const tallies = new Map<string, CampaignTally>();
  for (const p of input.positions) {
    if (!(WHIP_POSITIONS as readonly string[]).includes(p.position)) continue;
    const position = p.position as WhipPosition;
    const r = row(p.legislator_id, p.legislator_name);
    r.party ??= p.legislator_party ?? null;
    r.chamber ??= p.legislator_chamber ?? null;
    const pc = cell(r, p.campaign_id);
    pc.position = position;
    if (r.states.size === 0) seeState(r, byId.get(topOf(p.campaign_id))?.bill_state);
    if (!r.positionAt || (p.updated_at ?? '') > r.positionAt) {
      r.position = position;
      r.positionAt = p.updated_at ?? r.positionAt ?? '';
    }
    r.lastContact = later(r.lastContact, p.updated_at);

    const top = byId.get(topOf(p.campaign_id));
    if (!top) continue;
    let t = tallies.get(top.id);
    if (!t) {
      t = {
        id: top.id,
        slug: top.slug,
        title: titleWithBill(top.bill_ref, top.headline ?? '') || 'Campaign',
        tally: emptyWhipTally(),
        counted: 0,
        closed: !!top.outcome || (top.status ?? 'active') !== 'active',
      };
      tallies.set(top.id, t);
    }
    t.tally[position] += 1;
    t.counted += 1;
  }

  let meetings = 0;
  let hours = 0;
  for (const n of input.notes) {
    // A note with no official is a conversation with a partner organization.
    // Those stay on the campaign's partners panel.
    if (!n.legislator_id) continue;
    meetings += 1;
    hours += Number(n.hours ?? 0);
    const r = row(n.legislator_id, n.legislator_name);
    r.meetings += 1;
    r.hours += Number(n.hours ?? 0);
    cell(r, n.campaign_id).meetings += 1;
    if (r.states.size === 0) seeState(r, byId.get(topOf(n.campaign_id))?.bill_state);
    r.lastContact = later(r.lastContact, n.created_at);
  }

  const rosterById = new Map((input.roster ?? []).map((e) => [e.id, e]));
  const officials: OfficialRow[] = [...rows.values()]
    .map(({ peopleSet, positionAt: _at, states, perCampaign, ...r }) => {
      const known = rosterById.get(r.id);
      const campaignsFor = [...perCampaign.values()].sort((x, y) => y.letters - x.letters || x.title.localeCompare(y.title));
      return {
        ...r,
        party: r.party ?? known?.party ?? null,
        chamber: r.chamber ?? known?.chamber ?? null,
        level: r.level ?? known?.level ?? null,
        state: known?.state ?? [...states.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null,
        people: peopleSet.size,
        positionCampaigns: campaignsFor.filter((c) => c.position !== null).length,
        campaigns: campaignsFor,
      };
    })
    .sort((a, b) => b.letters - a.letters || b.meetings - a.meetings || a.name.localeCompare(b.name));
  const activeCount = officials.length;

  // The rest of the roster: legislators with nothing recorded yet.
  for (const e of input.roster ?? []) {
    if (rows.has(e.id)) continue;
    officials.push({
      id: e.id, name: e.name, party: e.party ?? null, chamber: e.chamber ?? null, level: e.level ?? null,
      letters: 0, people: 0, position: null, positionCampaigns: 0, meetings: 0, hours: 0, lastContact: null,
      state: e.state ?? null, campaigns: [], active: false,
    });
  }

  return {
    officials,
    // Open campaigns first, then the most counted.
    voteCounts: [...tallies.values()].sort((a, b) => Number(a.closed) - Number(b.closed) || b.counted - a.counted),
    totals: { officials: activeCount, letters: input.letters.length, meetings, hours },
  };
}
