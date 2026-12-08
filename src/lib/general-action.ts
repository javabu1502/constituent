import { actionKind, isTopic } from '@/lib/campaign-actions';

/**
 * The general action: a letter action every supporter can use, because it
 * writes to each supporter's own officials.
 *
 * Jared, 2026-12-08: an action aimed at named officials, one party or a
 * committee turns away every supporter those officials do not represent. They
 * need somewhere to write. So a campaign's first letter action has to be one
 * anybody can use, and a supporter turned away from a narrow action is sent
 * to it.
 *
 * A campaign made the older way is its own general action: its own link
 * writes to each supporter's own officials. A campaign made of actions has no
 * letter of its own, so one of its actions has to be the general one.
 */

export interface ActionRow {
  slug: string;
  campaign_type: string | null;
  status?: string | null;
  approval_status?: string | null;
  recipient_email?: string | null;
  target_filter?: {
    type?: string;
    officials?: unknown[];
    party?: string;
    committee_id?: string;
    recipients?: { email?: string }[];
  } | null;
  created_at?: string | null;
}

/** True when the organization named an address that takes letters from supporters with no matching official. */
function hasAddress(row: Pick<ActionRow, 'recipient_email' | 'target_filter'>): boolean {
  return !!row.recipient_email || (row.target_filter?.recipients ?? []).some((r) => !!r?.email);
}

/** True when some supporters cannot send a letter through this action. */
export function isNarrowTarget(row: Pick<ActionRow, 'recipient_email' | 'target_filter'>): boolean {
  const tf = row.target_filter;
  if (!tf || hasAddress(row)) return false;
  if (tf.type === 'committee') return !!tf.committee_id;
  if (tf.type === 'officials') return (tf.officials ?? []).length > 0;
  if (tf.type === 'party') return !!tf.party;
  return false;
}

function isOpen(row: ActionRow): boolean {
  return (row.status ?? 'active') === 'active' && (row.approval_status ?? 'approved') === 'approved';
}

/** An open letter action that every supporter can use. */
export function isGeneralAction(row: ActionRow): boolean {
  return actionKind(row.campaign_type) === 'letter' && !isTopic(row.campaign_type) && isOpen(row) && !isNarrowTarget(row);
}

/**
 * The action a supporter is sent to when a narrow one has no one for them:
 * the campaign's own link when it writes letters to everyone, otherwise its
 * oldest general action. Null when the campaign has none.
 */
export function pickGeneralAction<T extends ActionRow>(campaign: T, actions: T[]): T | null {
  if (isGeneralAction(campaign)) return campaign;
  return (
    actions
      .filter(isGeneralAction)
      .sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))[0] ?? null
  );
}

export const NEEDS_GENERAL_ACTION = 'needs_general_action';

/** Shown to the organization when a narrow action is tried first. */
export const NEEDS_GENERAL_ACTION_MESSAGE =
  'This campaign needs a general action first: one that writes to each supporter\'s own officials. Supporters these officials do not represent are sent there.';
