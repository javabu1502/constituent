/**
 * One vocabulary for what happened to a message, used by every surface that
 * shows it: the constituent's dashboard, the organization's analytics, the
 * CSV export and the impact report.
 *
 * It exists because those surfaces disagreed. The constituent dashboard was
 * taught the delivery statuses; the organization screens were not, so a
 * refused message printed as "Cwc refused" on a green bar next to the
 * delivered ones. An organization reporting reach to a funder, or telling an
 * office how many of its constituents wrote in, has to be able to tell a
 * message that arrived from one that never did.
 */

/** Did the office get it, is it still moving, or did it never arrive. */
export type DeliveryOutcome = 'delivered' | 'in_flight' | 'not_delivered' | 'self_sent';

export interface DeliveryStatusInfo {
  /** Plain label for a person to read. */
  label: string;
  outcome: DeliveryOutcome;
}

const STATUSES: Record<string, DeliveryStatusInfo> = {
  // The legacy catch-all, written before there were delivery channels. Every
  // row that carries it was sent by the person from their own mail app, and
  // many are state-legislature messages, so it cannot claim Congress or
  // claim confirmation. It said "Delivered to Congress" and counted as
  // delivered, which made the demo report overstate what the product did.
  sent: { label: 'Sent from their own email', outcome: 'self_sent' },

  // Handed to the office by us, and confirmed.
  cwc_delivered: { label: 'Delivered to Congress', outcome: 'delivered' },
  webform_delivered: { label: 'Delivered to the office', outcome: 'delivered' },

  // Accepted by the pipeline, not yet confirmed by the office.
  cwc_submitted: { label: 'Sending to Congress', outcome: 'in_flight' },
  webform_submitted: { label: 'Sending to the office', outcome: 'in_flight' },
  // Queued for the send worker, so on its way and not yet submitted.
  cwc_queued: { label: 'Sending to Congress', outcome: 'in_flight' },
  webform_queued: { label: 'Sending to the office', outcome: 'in_flight' },
  cwc_held: { label: 'Being checked before delivery', outcome: 'in_flight' },
  webform_held: { label: 'Being checked before delivery', outcome: 'in_flight' },
  pending_review: { label: 'Being checked before delivery', outcome: 'in_flight' },

  // Never reached an office.
  cwc_refused: { label: 'Address not found', outcome: 'not_delivered' },
  cwc_failed: { label: 'Not delivered', outcome: 'not_delivered' },
  webform_failed: { label: 'Not delivered', outcome: 'not_delivered' },
  cwc_blocked: { label: 'Not sent', outcome: 'not_delivered' },
  webform_blocked: { label: 'Not sent', outcome: 'not_delivered' },
  // The payload could not be built: no last name on file, or an office we
  // could not map. These were labelled "Sent by email instead" and counted as
  // mail the person sent themselves, which is a claim about an action they
  // never took. `message-status.ts` has always called them not delivered, and
  // the two files have to agree or every build failure vanishes from the
  // not-delivered column on an organization's report.
  cwc_skipped: { label: 'We could not send this', outcome: 'not_delivered' },
  // A second letter to an office that already has one from this person for
  // the same campaign, or nearly the same letter that week. The first one
  // counts; this one is not sent and not counted.
  cwc_duplicate: { label: 'Already sent to this office', outcome: 'not_delivered' },
  // Sent by someone not signed in: it waits until they confirm their email.
  // The office does not have it, so it is not counted as sent until then.
  cwc_awaiting_confirmation: { label: 'Waiting for email confirmation', outcome: 'not_delivered' },
  webform_awaiting_confirmation: { label: 'Waiting for email confirmation', outcome: 'not_delivered' },
  cwc_unconfirmed: { label: 'Email never confirmed', outcome: 'not_delivered' },
  webform_unconfirmed: { label: 'Email never confirmed', outcome: 'not_delivered' },
  webform_skipped: { label: 'We could not send this', outcome: 'not_delivered' },

  // The person sent it themselves, so we cannot know whether it arrived.
  email_opened: { label: 'Opened in their email app', outcome: 'self_sent' },
  email_copied: { label: 'Copied to send', outcome: 'self_sent' },
  form_opened: { label: 'Opened the office form', outcome: 'self_sent' },
  website_opened: { label: 'Opened the office website', outcome: 'self_sent' },
  called: { label: 'Called the office', outcome: 'self_sent' },
  initiated: { label: 'Started', outcome: 'self_sent' },

  // Legacy values still accepted by the send schema and still present in old
  // rows. Without entries here they printed as raw column text.
  drafted: { label: 'Drafted', outcome: 'self_sent' },
  opened: { label: 'Opened in their email app', outcome: 'self_sent' },
  copied: { label: 'Copied to send', outcome: 'self_sent' },
};

export function deliveryStatusInfo(status: string | null | undefined): DeliveryStatusInfo {
  const key = (status ?? '').trim();
  return STATUSES[key] ?? { label: key ? key.replace(/_/g, ' ') : 'Unknown', outcome: 'self_sent' };
}

/**
 * What the writer can do about a status that needs something from them, or
 * null when there is nothing to do. A label says what happened; without this a
 * "Not delivered" row was a dead end.
 */
export function deliveryNextStep(status: string | null | undefined): string | null {
  const key = (status ?? '').trim();
  switch (key) {
    case 'cwc_refused':
      return 'The office could not confirm your street address. Check the house number, then write to them again.';
    case 'cwc_failed':
    case 'webform_failed':
      return 'We could not deliver this letter. Write to them again and press Open in my email to send it yourself.';
    case 'cwc_skipped':
    case 'webform_skipped':
      return 'We could not prepare this letter for delivery. Write to them again and use Open in my email.';
    case 'cwc_blocked':
    case 'webform_blocked':
      return 'This letter was not delivered. You can send it yourself from your own email.';
    case 'cwc_held':
    case 'webform_held':
    case 'pending_review':
      return 'We are checking it first. You do not need to do anything.';
    default:
      return null;
  }
}

export function deliveryStatusLabel(status: string | null | undefined): string {
  return deliveryStatusInfo(status).label;
}

/** Tailwind background for a bar or chip, by what the status means. */
export function deliveryOutcomeBarClass(outcome: DeliveryOutcome): string {
  switch (outcome) {
    case 'delivered': return 'bg-green-500';
    case 'in_flight': return 'bg-blue-500';
    case 'not_delivered': return 'bg-red-500';
    default: return 'bg-gray-400';
  }
}

export interface DeliveryTally {
  delivered: number;
  inFlight: number;
  notDelivered: number;
  selfSent: number;
  total: number;
}

/** Count a set of messages by what actually happened to them. */
export function tallyDelivery(statuses: Array<string | null | undefined>): DeliveryTally {
  const t: DeliveryTally = { delivered: 0, inFlight: 0, notDelivered: 0, selfSent: 0, total: 0 };
  for (const s of statuses) {
    t.total++;
    switch (deliveryStatusInfo(s).outcome) {
      case 'delivered': t.delivered++; break;
      case 'in_flight': t.inFlight++; break;
      case 'not_delivered': t.notDelivered++; break;
      default: t.selfSent++; break;
    }
  }
  return t;
}

/** Every status that means this outcome. Used for exact grouped counts. */
export function statusesForOutcome(outcome: DeliveryOutcome): string[] {
  return Object.entries(STATUSES).filter(([, v]) => v.outcome === outcome).map(([k]) => k);
}

/** Every status this vocabulary knows. Anything else counts as self_sent. */
export function knownStatuses(): string[] {
  return Object.keys(STATUSES);
}

/**
 * How far a message got, as a number, so a later click cannot undo an
 * earlier one.
 *
 * One person engaging one official produces several of these. She opens her
 * mail app, copies the text, comes back and opens it again. On 2026-11-13 one
 * constituent writing to five officials produced ten rows that way, and every
 * count on the site read it as ten messages.
 *
 * Copying is not sending, and opening twice is not writing twice, so the
 * strongest status wins and the rest only update the row that exists.
 */
const STATUS_RANK: Record<string, number> = {
  email_copied: 1,
  website_opened: 1,
  form_opened: 1,
  email_opened: 2,
  called: 2,
  // Pressing Send to Congress after opening the email app is a stronger claim
  // than the open. At the default rank of 2 it tied with email_opened and the
  // row stayed "Opened in their email app" while the queue delivered it.
  cwc_submitted: 3,
  webform_submitted: 3,
  cwc_held: 3,
  webform_held: 3,
  cwc_queued: 3,
  webform_queued: 3,
  cwc_refused: 4,
  cwc_failed: 4,
  webform_failed: 4,
  cwc_delivered: 5,
  webform_delivered: 5,
};

export function deliveryStatusRank(status: string | null | undefined): number {
  if (!status) return 0;
  return STATUS_RANK[status] ?? 2;
}

/** True when `next` says more than `current` and should replace it. */
export function isStrongerStatus(next: string | null | undefined, current: string | null | undefined): boolean {
  return deliveryStatusRank(next) > deliveryStatusRank(current);
}

/**
 * Plain words for how a letter travelled, for every screen and file that
 * shows it. `phone` and `webform` are stored values; a reader never sees them.
 */
const METHOD_LABELS: Record<string, string> = {
  email: "From the person's own email",
  webform: "Through the office's web form",
  form: "Through the office's web form",
  website: "Through the office's website",
  phone: 'By phone',
  cwc: 'Delivered to Congress by My Democracy',
};

export function deliveryMethodLabel(method: string | null | undefined): string {
  const key = (method ?? '').trim();
  return METHOD_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Not recorded');
}

/** "federal" is the level a person reads. Anything else prints as a plain word. */
export function officialLevelLabel(level: string | null | undefined): string {
  switch ((level ?? '').trim()) {
    case 'federal': return 'Federal';
    case 'state': return 'State';
    case 'local': return 'Local';
    case '': return '';
    default: return String(level).replace(/_/g, ' ');
  }
}

/** Stored chamber values are `senate`, `house`, `upper` and `lower`. */
export function officialChamberLabel(chamber: string | null | undefined): string {
  switch ((chamber ?? '').trim()) {
    case 'senate':
    case 'upper': return 'Senate';
    case 'house': return 'House';
    case 'lower': return 'House or Assembly';
    case '': return '';
    default: return String(chamber).replace(/_/g, ' ');
  }
}
