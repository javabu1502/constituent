/**
 * What the closed notice says, worked out apart from the component so the
 * wording can be tested.
 *
 * A weigh-in closed with an outcome is a question that has been answered.
 * The notice states what happened in the words recorded when it was closed
 * (`outcome_note`). The fixed outcome sentences are the fallback, and they
 * speak of "the legislation", which is wrong for a ballot question: voters
 * decide those, and no legislature passed anything.
 */
import { participateCopy } from '@/lib/copy/participate';
import { isBallotMeasure } from '@/lib/ballot-measure';

export { isBallotMeasure };

/**
 * The recorded note as a sentence. Notes written from a bill's latest action
 * end with the date in brackets, "Became Public Law No: 119-21. (2025-07-04)",
 * which reads as "Became Public Law No: 119-21 on July 4, 2025."
 */
export function outcomeStatement(note: string | null | undefined, language?: string | null): string {
  const text = (note ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const dated = text.match(/^(.*?)[.\s]*\((\d{4})-(\d{2})-(\d{2})\)\.?$/);
  if (dated) {
    const [, body, y, m, d] = dated;
    const when = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (body && !Number.isNaN(when.getTime())) {
      const es = language === 'es';
      const date = when.toLocaleDateString(es ? 'es-US' : 'en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
      return es ? `${body} (${date}).` : `${body} on ${date}.`;
    }
  }
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export interface ClosedNoticeContent {
  /** True for an official weigh-in whose question was answered. */
  decided: boolean;
  heading: string;
  /** What happened. Shown directly under the heading when decided. */
  statement: string;
  /** "You can no longer write about it here." */
  body: string;
  /** The separate "How it ended" block, for campaigns that are not weigh-ins. */
  outcomeHeading: string;
  outcomeLine: string;
}

export function closedNoticeContent(input: {
  language: string | null | undefined;
  isStory: boolean;
  isOfficial?: boolean | null;
  outcome: string | null | undefined;
  outcomeNote?: string | null;
  billRef?: string | null;
  billLevel?: string | null;
  billCongress?: number | null;
}): ClosedNoticeContent {
  const t = participateCopy(input.language);
  const ballot = isBallotMeasure({
    bill_ref: input.billRef,
    bill_level: input.billLevel,
    bill_congress: input.billCongress,
  });
  const body = input.isStory ? t.closedBodyStories : t.closedBodyActions;
  const fixedLine = input.outcome ? t.closedOutcome(input.outcome, ballot) : '';

  if (input.isOfficial && input.outcome) {
    return {
      decided: true,
      heading: t.closedDecidedHeading,
      // The organizer's note on an organization's campaign is theirs and is
      // not published. On an official weigh-in it is the public record.
      statement: outcomeStatement(input.outcomeNote, input.language) || fixedLine,
      body,
      outcomeHeading: '',
      outcomeLine: '',
    };
  }

  return {
    decided: false,
    heading: t.closedHeading,
    statement: '',
    body,
    outcomeHeading: fixedLine ? t.closedOutcomeHeading : '',
    outcomeLine: fixedLine,
  };
}
