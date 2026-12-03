import { isCampaignClosed } from '@/lib/campaign-close';

/**
 * Is this campaign still asking people to do something?
 *
 * Four org screens answered that four ways. The Manage badge read
 * `approval_status` and said "Live" about a bill that had passed. The whip
 * board said "passes if the whip holds" about a finished bill. The bill
 * panel suggested recruiting cosponsors on a bill whose record said "no
 * further action allowed". The public "Open actions" page listed every row
 * with `status = 'active'`, so defeated and failed bills sat in it.
 *
 * One answer, from the three places the truth can live:
 *   - `campaigns.outcome`: the organisation recorded how it ended;
 *   - `campaigns.status`: the organisation closed it (anything but 'active');
 *   - the bill's own record: the newest official action says the bill is
 *     finished, even if nobody has recorded an outcome yet.
 */

export type CampaignPhase = 'open' | 'decided' | 'closed';

export type CampaignOutcome = 'passed' | 'failed' | 'died_committee' | 'vetoed' | 'withdrawn';

const OUTCOMES: ReadonlySet<string> = new Set(['passed', 'failed', 'died_committee', 'vetoed', 'withdrawn']);

export interface PhaseInput {
  status?: string | null;
  outcome?: string | null;
  /** Newest official action on the bill, when the caller has it. */
  latestBillAction?: string | null;
}

export interface PhaseInfo {
  phase: CampaignPhase;
  /** True only while the campaign is still collecting and the bill is live. */
  open: boolean;
  /** The recorded outcome, when there is one. */
  outcome: CampaignOutcome | null;
  /** Why it is not open: what the record says, for callers with no outcome. */
  reason: 'outcome' | 'bill_record' | 'closed' | null;
}

/**
 * Newest-action text that ends a bill. Deliberately conservative: a phrase
 * that merely sounds negative ("amended", "reprinted") must not close a
 * campaign, and a false "finished" hides the suggestions an organiser needs.
 */
const FINAL_BILL_ACTION =
  /no further action allowed|\bdied\b|\bdies\b|indefinitely postponed|\bfailed (?:to pass|passage)\b|\bvetoed\b|\bveto (?:sustained|override failed)\b|withdrawn from (?:consideration|further consideration)|bill (?:was )?withdrawn|signed by (?:the )?governor|governor signed|approved by (?:the )?governor|became (?:public )?law|chaptered|enacted|public law no/i;

export function billActionIsFinal(latestAction: string | null | undefined): boolean {
  return !!latestAction && FINAL_BILL_ACTION.test(latestAction);
}

export function campaignPhase(input: PhaseInput): PhaseInfo {
  const outcome = input.outcome && OUTCOMES.has(input.outcome) ? (input.outcome as CampaignOutcome) : null;
  if (outcome) return { phase: 'decided', open: false, outcome, reason: 'outcome' };
  if (billActionIsFinal(input.latestBillAction)) {
    return { phase: 'decided', open: false, outcome: null, reason: 'bill_record' };
  }
  if (isCampaignClosed(input.status)) return { phase: 'closed', open: false, outcome: null, reason: 'closed' };
  return { phase: 'open', open: true, outcome: null, reason: null };
}

/** The one yes/no: may this campaign be listed as something to do now? */
export function isCampaignOpen(input: PhaseInput): boolean {
  return campaignPhase(input).open;
}

/**
 * How it ended, in words an organiser would use. `direction` matters: a bill
 * the organisation opposed that failed is a win, and "Failed" would read as
 * a loss.
 */
export function outcomeLabel(outcome: string | null | undefined, direction?: string | null): string | null {
  if (!outcome || !OUTCOMES.has(outcome)) return null;
  const oppose = direction === 'oppose';
  switch (outcome) {
    case 'passed':
      return oppose ? 'Passed. You opposed it.' : 'Passed';
    case 'died_committee':
      return oppose ? 'Died in committee. You opposed it.' : 'Died in committee';
    case 'failed':
      return oppose ? 'Failed. You opposed it.' : 'Failed';
    case 'vetoed':
      return 'Vetoed';
    default:
      return 'Withdrawn';
  }
}

/**
 * How a decided campaign ended, for badges and forecasts; null while it is
 * open or merely closed by the organisation. A decided bill with no recorded
 * outcome (the record says it is finished, nobody has logged it) reads
 * "Finished".
 */
export function decidedLabel(input: PhaseInput & { direction?: string | null }): string | null {
  const info = campaignPhase(input);
  if (info.phase !== 'decided') return null;
  return info.outcome ? outcomeLabel(info.outcome, input.direction) : 'Finished';
}

/**
 * The sentence under a whip tally. An open bill gets the forecast; a finished
 * one gets how it ended, because "passes if the whip holds" about a bill
 * that already passed is the product not knowing what day it is.
 */
export function whipForecast(
  tally: { supportive: number; majority: number },
  finished: string | null,
): string {
  if (finished) return `Final result: ${finished}.`;
  return tally.supportive >= tally.majority
    ? ''
    : `${tally.majority - tally.supportive} more are needed for a majority.`;
}
