/**
 * Which bill an action is about.
 *
 * A campaign has one bill and an action takes it by default. An action can
 * also have a bill of its own, so one campaign can cover a state budget bill
 * and a federal bill at once. The database has no column saying which is
 * which, and every action row already carries a full copy of its bill, so the
 * answer is read from the copy: an action whose bill is the campaign's bill
 * inherits it, and an action with a different bill owns it.
 *
 * Two things keep that reading true:
 * - When a campaign's bill changes, `propagateParentBill` moves every action
 *   that inherited the old bill to the new one, so a copy never goes stale.
 * - An action whose own bill is later set to the campaign's bill is the same
 *   as an inheriting one. Nothing is lost: it follows the campaign from then on.
 */

export interface BillFields {
  bill_level?: string | null;
  bill_state?: string | null;
  bill_ref?: string | null;
  bill_title?: string | null;
  bill_url?: string | null;
}

export interface ActionBill {
  /** True when the action has a bill that is not its campaign's. */
  own: boolean;
  bill_level: string | null;
  bill_state: string | null;
  bill_ref: string | null;
  bill_title: string | null;
  bill_url: string | null;
}

const norm = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The same bill: same reference, level and (for a state bill) state. Two missing bills are the same. */
export function sameBill(a: BillFields | null | undefined, b: BillFields | null | undefined): boolean {
  const ra = norm(a?.bill_ref);
  const rb = norm(b?.bill_ref);
  if (!ra && !rb) return true;
  if (ra !== rb) return false;
  const la = a?.bill_level === 'state' ? 'state' : 'federal';
  const lb = b?.bill_level === 'state' ? 'state' : 'federal';
  if (la !== lb) return false;
  return la !== 'state' || norm(a?.bill_state) === norm(b?.bill_state);
}

/** A stable key for a bill, for listing each distinct bill once. */
export function billKey(b: BillFields): string {
  const level = b.bill_level === 'state' ? `state:${norm(b.bill_state)}` : 'federal';
  return `${level}:${norm(b.bill_ref)}`;
}

/** The action's effective bill, and whether it is the action's own. */
export function actionBill(action: BillFields, parent: BillFields | null | undefined): ActionBill {
  const own = !!parent && !!norm(action.bill_ref) && !sameBill(action, parent);
  return {
    own,
    bill_level: action.bill_level ?? null,
    bill_state: action.bill_state ?? null,
    bill_ref: action.bill_ref ?? null,
    bill_title: action.bill_title ?? null,
    bill_url: action.bill_url ?? null,
  };
}

/** Only the five bill columns, for writing a copy of a bill onto a row. */
export function billColumns(b: BillFields | null | undefined) {
  return {
    bill_level: b?.bill_level ?? null,
    bill_state: b?.bill_level === 'state' ? (b?.bill_state ?? null) : null,
    bill_ref: b?.bill_ref ?? null,
    bill_title: b?.bill_title ?? null,
    bill_url: b?.bill_url ?? null,
  };
}

/** Who a bill's letters go to: a federal bill to Congress, a state bill to that legislature. */
export function targetLevelForBill(b: BillFields | null | undefined): 'federal' | 'state' | null {
  if (!b || !norm(b.bill_ref)) return null;
  return b.bill_level === 'state' ? 'state' : 'federal';
}

type Admin = {
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/**
 * A campaign's bill changed: move the actions that held the old bill to the
 * new one. Actions with a bill of their own are left alone, and so are story
 * collections, which have no bill. A letter action's recipients follow the
 * bill's level, except a committee action, whose committee belongs to the
 * level it was made for.
 */
export async function propagateParentBill(
  admin: Admin,
  parentId: string,
  oldBill: BillFields,
  newBill: BillFields,
): Promise<number> {
  if (sameBill(oldBill, newBill)) return 0;
  const res = await admin
    .from('campaigns')
    .select('id, campaign_type, target_level, target_filter, bill_level, bill_state, bill_ref, bill_title, bill_url')
    .eq('parent_campaign_id', parentId);
  const kids: Array<BillFields & { id: string; campaign_type: string | null; target_level: string | null; target_filter: { type?: string } | null }> =
    Array.isArray(res?.data) ? res.data : [];
  const level = targetLevelForBill(newBill);
  let moved = 0;
  for (const kid of kids) {
    if (kid.campaign_type === 'storytelling') continue;
    if (!sameBill(kid, oldBill)) continue;
    const isCommittee = kid.target_filter?.type === 'committee';
    const update: Record<string, unknown> = { ...billColumns(newBill) };
    if (level && !isCommittee && kid.target_level !== 'both') update.target_level = level;
    const { error } = await admin.from('campaigns').update(update).eq('id', kid.id);
    if (error) throw new Error('Could not update an action to the campaign\'s new bill');
    moved += 1;
  }
  return moved;
}

export interface BillOutcome {
  ref: string;
  title: string | null;
  level: string | null;
  state: string | null;
  result: string | null;
  note: string | null;
  /** The position taken on this bill. */
  direction: string | null;
}

interface OutcomeRow extends BillFields {
  campaign_type?: string | null;
  outcome?: string | null;
  outcome_note?: string | null;
  direction?: string | null;
}

/**
 * The outcomes of the bills the actions of a campaign hold themselves, each
 * distinct bill once. The campaign's own bill is not in this list.
 */
export function ownBillOutcomes(campaign: BillFields, children: OutcomeRow[]): BillOutcome[] {
  const byKey = new Map<string, BillOutcome>();
  for (const kid of children) {
    if (kid.campaign_type === 'storytelling') continue;
    if (!actionBill(kid, campaign).own) continue;
    const key = billKey(kid);
    const prior = byKey.get(key);
    if (prior && (prior.result || !kid.outcome)) continue;
    byKey.set(key, {
      ref: String(kid.bill_ref),
      title: kid.bill_title ?? null,
      level: kid.bill_level ?? null,
      state: kid.bill_state ?? null,
      result: kid.outcome ?? null,
      note: kid.outcome_note ?? null,
      direction: kid.direction ?? null,
    });
  }
  return [...byKey.values()];
}

/** Every distinct bill of a campaign with its outcome: the campaign's own first, then its actions'. */
export function billOutcomes(campaign: OutcomeRow, children: OutcomeRow[]): BillOutcome[] {
  const own = norm(campaign.bill_ref)
    ? [{
        ref: String(campaign.bill_ref),
        title: campaign.bill_title ?? null,
        level: campaign.bill_level ?? null,
        state: campaign.bill_state ?? null,
        result: campaign.outcome ?? null,
        note: campaign.outcome_note ?? null,
        direction: campaign.direction ?? null,
      }]
    : [];
  return [...own, ...ownBillOutcomes(campaign, children)];
}

/** Did the bill end as the position taken on it asked? */
export function outcomeMatchesPosition(result: string, direction: string | null | undefined): boolean {
  return direction === 'oppose' ? result !== 'passed' : result === 'passed';
}

/**
 * The rows with the actions that have a bill of their own left out. Screens
 * that follow a campaign's bill through its actions (where the bill has got
 * to, whether the newest action is behind it) read only the actions that are
 * about that bill.
 */
export function inheritingRows<T extends object>(rows: T[]): T[] {
  type Row = BillFields & { id?: unknown; parent_campaign_id?: unknown };
  const byId = new Map(rows.map((r) => [String((r as Row).id), r as Row]));
  return rows.filter((r) => {
    const row = r as Row;
    if (!row.parent_campaign_id) return true;
    const parent = byId.get(String(row.parent_campaign_id));
    return !parent || !actionBill(row, parent).own;
  });
}

/**
 * An action that takes no position: an action of a campaign, with no
 * direction, that is not an official weigh-in. It behaves as an open-position
 * campaign: the guide asks the person's view and the letter states the
 * person's own, never the organization's.
 */
export function isNeutralAction(c: { is_official?: boolean | null; direction?: string | null; parent_campaign_id?: string | null } | null | undefined): boolean {
  return !!c && !c.is_official && !c.direction && !!c.parent_campaign_id;
}

export interface ActionPosition {
  /** True when the action has a bill of its own, and so a position of its own. */
  own: boolean;
  /** null is neutral: no position. */
  direction: 'support' | 'oppose' | null;
}

const asDirection = (d: string | null | undefined): 'support' | 'oppose' | null => (d === 'support' || d === 'oppose' ? d : null);

/**
 * Where an action stands. An action about its own bill has its own position,
 * which may be none (neutral). An action on its campaign's bill follows the
 * campaign's position as it is now; when the campaign takes none, the action
 * keeps the one it was given.
 */
export function actionPosition(
  action: BillFields & { direction?: string | null },
  parent: (BillFields & { direction?: string | null }) | null | undefined,
): ActionPosition {
  const own = actionBill(action, parent).own;
  if (own || !parent) return { own, direction: asDirection(action.direction) };
  return { own, direction: asDirection(parent.direction) ?? asDirection(action.direction) };
}

/**
 * A campaign's position changed: the actions on the campaign's bill follow
 * it. Actions with a bill of their own keep theirs, and so do story
 * collections. A campaign with no position leaves its actions as they are.
 */
export async function propagateParentPosition(
  admin: Admin,
  parentId: string,
  parentBill: BillFields,
  direction: string | null | undefined,
): Promise<number> {
  const next = asDirection(direction);
  if (!next) return 0;
  const res = await admin
    .from('campaigns')
    .select('id, campaign_type, direction, bill_level, bill_state, bill_ref')
    .eq('parent_campaign_id', parentId);
  const kids: Array<BillFields & { id: string; campaign_type: string | null; direction: string | null }> = Array.isArray(res?.data) ? res.data : [];
  let moved = 0;
  for (const kid of kids) {
    if (kid.campaign_type === 'storytelling' || actionBill(kid, parentBill).own || kid.direction === next) continue;
    const { error } = await admin.from('campaigns').update({ direction: next }).eq('id', kid.id);
    if (error) throw new Error('Could not update an action to the campaign\'s new position');
    moved += 1;
  }
  return moved;
}
