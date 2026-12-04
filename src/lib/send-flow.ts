/**
 * What the review, walkthrough and done screens share between the campaign
 * flow and /contact: which group a card belongs to, where the self-send
 * walkthrough stands, and what the done screen may honestly say about each
 * official.
 *
 * Grouping is by the channel a card actually uses, never by level. A senator
 * with no automated route sits with the state legislators, because the person
 * has to press send for both.
 */
import type { Official } from '@/lib/types';
import { salutationTitle } from '@/lib/utils';
import { deliveryStatusInfo } from '@/lib/delivery-status';
import type { CwcButtonState } from '@/lib/cwc-client';

export type SendGroup = 'delivered' | 'self';

export interface CardChannel {
  /** 'cwc' or 'webform' when we deliver the message; null when the person does. */
  channel: 'cwc' | 'webform' | null | undefined;
  /** The office list has not answered yet. Federal offices usually resolve to
   *  our delivery, so the card waits in that group. */
  undecided?: boolean;
  /** The card's own state after a send click. A failed hand-off falls back to
   *  the person's email, so the card moves to the self-send group. */
  cardState?: CwcButtonState;
}

export function sendGroupFor({ channel, undecided, cardState }: CardChannel): SendGroup {
  if (undecided) return 'delivered';
  if (!channel) return 'self';
  return cardState === 'failed' ? 'self' : 'delivered';
}

export function groupOfficials<T extends { id: string }>(
  officials: T[],
  groupOf: (official: T) => SendGroup,
): { delivered: T[]; self: T[] } {
  const delivered: T[] = [];
  const self: T[] = [];
  for (const o of officials) (groupOf(o) === 'delivered' ? delivered : self).push(o);
  return { delivered, self };
}

/** "Sen. Jane Doe", "Rep. Jane Doe", "Assemblymember Jane Doe". */
export function officialDisplayName(official: Pick<Official, 'name' | 'title' | 'level' | 'chamber'>): string {
  if (official.level === 'federal' && official.chamber === 'senate') return `Sen. ${official.name}`;
  if (official.level === 'federal' && official.chamber === 'house') return `Rep. ${official.name}`;
  const title = salutationTitle(official.title);
  return title && title !== 'Honorable' ? `${title} ${official.name}` : official.name;
}

/** True once a card has nothing left for us to wait on before the self-send
 *  walkthrough starts: it was sent, or it ended in a state with no action. */
function deliveredCardSettled(status: string | null | undefined, cardState?: CwcButtonState): boolean {
  return !!status || cardState === 'blocked' || cardState === 'cooldown';
}

export interface Walkthrough {
  total: number;
  /** 1-based position of the next message to open, capped at total. When
   *  everything is opened, `next` is null and `opened === total`. */
  position: number;
  opened: number;
  next: { id: string; name: string } | null;
}

/**
 * Progress through the self-send group, or null when it should not show yet:
 * there is nothing to self-send, or a message we deliver is still waiting.
 */
export function selfSendWalkthrough(
  delivered: Array<{ id: string }>,
  self: Array<Pick<Official, 'id' | 'name' | 'title' | 'level' | 'chamber'>>,
  sentStatus: Record<string, string | undefined>,
  cardStates: Record<string, CwcButtonState | undefined> = {},
): Walkthrough | null {
  if (self.length === 0) return null;
  if (!delivered.every((o) => deliveredCardSettled(sentStatus[o.id], cardStates[o.id]))) return null;
  const opened = self.filter((o) => !!sentStatus[o.id]).length;
  const nextOfficial = self.find((o) => !sentStatus[o.id]) ?? null;
  return {
    total: self.length,
    opened,
    position: Math.min(opened + 1, self.length),
    next: nextOfficial ? { id: nextOfficial.id, name: officialDisplayName(nextOfficial) } : null,
  };
}

/**
 * What the done screen says about one official.
 *  - sent: we delivered it and the office confirmed.
 *  - sending: we have it and it is on its way.
 *  - held, not_delivered: read with the shared delivery-status label, never as sent.
 *  - opened, form_opened, copied, called: the person started it and finishes elsewhere.
 *  - not_started: nothing happened on this card.
 */
export type DoneKind = 'sent' | 'sending' | 'held' | 'not_delivered' | 'opened' | 'form_opened' | 'copied' | 'called' | 'not_started';

export function doneKindFor(status: string | null | undefined): DoneKind {
  if (!status) return 'not_started';
  if (status === 'email_copied' || status === 'copied') return 'copied';
  if (status === 'form_opened' || status === 'website_opened') return 'form_opened';
  if (status === 'called' || status === 'initiated') return 'called';
  const info = deliveryStatusInfo(status);
  if (info.outcome === 'delivered') return 'sent';
  if (info.outcome === 'not_delivered') return 'not_delivered';
  if (info.outcome === 'in_flight') return /held|review/.test(status) ? 'held' : 'sending';
  return 'opened';
}

/** A message counts toward the green check only if it left this screen. */
export function doneKindActed(kind: DoneKind): boolean {
  return kind !== 'not_started' && kind !== 'not_delivered';
}

/** The strings the done screen needs, in the reader's language. */
export interface DoneCopy {
  doneSent: (name: string) => string;
  doneSending: (name: string) => string;
  doneLabelled: (name: string, label: string) => string;
  /** A line for a letter that did not arrive, with what to do next when there is something to do. */
  doneNotDelivered?: (name: string, label: string, next: string | null) => string;
  nextStep?: (status: string) => string | null;
  doneOpened: (name: string) => string;
  doneFormOpened: (name: string) => string;
  doneCopied: (name: string) => string;
  doneCalled: (name: string) => string;
  doneNotSent: (name: string) => string;
  statusLabel: (status: string) => string;
}

export interface DoneLine {
  id: string;
  kind: DoneKind;
  text: string;
  /** True when the row offers a way back to the card. */
  canGoBack: boolean;
}

export function doneLineFor(
  official: Pick<Official, 'id' | 'name' | 'title' | 'level' | 'chamber'>,
  status: string | null | undefined,
  copy: DoneCopy,
): DoneLine {
  const name = officialDisplayName(official);
  const kind = doneKindFor(status);
  const text =
    kind === 'sent' ? copy.doneSent(name)
      : kind === 'sending' ? copy.doneSending(name)
      : kind === 'not_delivered' && copy.doneNotDelivered ? copy.doneNotDelivered(name, copy.statusLabel(status ?? ''), copy.nextStep?.(status ?? '') ?? null)
      : kind === 'held' || kind === 'not_delivered' ? copy.doneLabelled(name, copy.statusLabel(status ?? ''))
      : kind === 'opened' ? copy.doneOpened(name)
      : kind === 'form_opened' ? copy.doneFormOpened(name)
      : kind === 'copied' ? copy.doneCopied(name)
      : kind === 'called' ? copy.doneCalled(name)
      : copy.doneNotSent(name);
  return { id: official.id, kind, text, canGoBack: kind === 'not_started' };
}

export interface DoneSummary {
  lines: DoneLine[];
  /** At least one message was sent or opened. No green check without it. */
  anyActed: boolean;
  /** At least one message is with us (sent, sending or held). */
  anyDeliveredByUs: boolean;
  /** Every official has been acted on. */
  allActed: boolean;
  /** Messages that left this screen: delivered by us, or opened by the person. */
  actedCount: number;
}

export function summarizeDone(
  officials: Array<Pick<Official, 'id' | 'name' | 'title' | 'level' | 'chamber'>>,
  sentStatus: Record<string, string | undefined>,
  copy: DoneCopy,
): DoneSummary {
  const lines = officials.map((o) => doneLineFor(o, sentStatus[o.id], copy));
  return {
    lines,
    anyActed: lines.some((l) => doneKindActed(l.kind)),
    anyDeliveredByUs: lines.some((l) => l.kind === 'sent' || l.kind === 'sending' || l.kind === 'held'),
    allActed: lines.length > 0 && lines.every((l) => doneKindActed(l.kind)),
    actedCount: lines.filter((l) => doneKindActed(l.kind)).length,
  };
}

/** The strings the done headline needs. */
export interface DoneHeadlineCopy {
  sent: string;
  done: string;
  finishInEmail: string;
  /** Optional: every letter is with us but not all are delivered yet. */
  onItsWay?: string;
  nothingSentYet: string;
  sentCount: (sent: number, total: number) => string;
}

/**
 * The done-screen headline, matching the lines under it. "Sent" only when
 * every message is sent or in flight; a count when some are not.
 */
export function doneHeadline(summary: DoneSummary, copy: DoneHeadlineCopy, phone = false): string {
  if (!summary.anyActed) return copy.nothingSentYet;
  if (!summary.allActed) return copy.sentCount(summary.actedCount, summary.lines.length);
  // "Sent" is a claim about every letter. One that was only opened in the
  // person's email app is not sent until they press send there, so a mix of
  // ours and theirs no longer reads "Sent".
  const byUs = summary.lines.every((l) => l.kind === 'sent' || l.kind === 'sending' || l.kind === 'held');
  if (byUs) {
    const everyDelivered = summary.lines.every((l) => l.kind === 'sent');
    return everyDelivered || !copy.onItsWay ? copy.sent : copy.onItsWay;
  }
  return phone ? copy.done : copy.finishInEmail;
}

/**
 * The bracketed prompt a starter draft carries when the person gave no "why".
 * It is an instruction to the writer, so a message that still contains it
 * must not go to an office.
 */
export const STARTER_PLACEHOLDER_EN = '[Add a sentence or two about why this matters to you and what you would like them to do.]';
export const STARTER_PLACEHOLDER_ES = '[Agregue una o dos oraciones sobre por qué esto le importa y qué le gustaría que hicieran.]';

const STARTER_PLACEHOLDER_PATTERN = /\[\s*(?:Add a sentence or two|Agregue una o dos oraciones)[^\]]*\]/i;

export function hasStarterPlaceholder(body: string | null | undefined): boolean {
  return !!body && STARTER_PLACEHOLDER_PATTERN.test(body);
}

/** Where the bracketed prompt sits in a draft, or null when it is gone. */
export function placeholderRange(body: string | null | undefined): { start: number; end: number } | null {
  if (!body) return null;
  const m = STARTER_PLACEHOLDER_PATTERN.exec(body);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}
