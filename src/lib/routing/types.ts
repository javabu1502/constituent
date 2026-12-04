/**
 * Routing for the /contact flow: which body can act on what the person asked.
 * Pure types. The decision is made by rules.ts, classify.ts and resolve.ts.
 */

export type Level = 'federal' | 'state' | 'local';
export type Chamber = 'senate' | 'house' | 'both';
export type LocalBody = 'city' | 'county' | 'school';
export type Lang = 'en' | 'es';

/** Bodies the product has officials data for. */
export const REACHABLE_BODIES = [
  'us_congress',
  'us_senate',
  'us_house',
  'state_legislature',
  'city_council',
  'county_commission',
  'school_board',
] as const;

/** Bodies that decide things but have no roster in the product. */
export const UNREACHABLE_BODIES = [
  'utility_regulator',
  'transit_board',
  'special_district',
  'planning_commission',
  'state_agency',
  'federal_agency',
  'court',
  'governor',
] as const;

export type ReachableBody = (typeof REACHABLE_BODIES)[number];
export type UnreachableBody = (typeof UNREACHABLE_BODIES)[number];
/** 'unclear' means no body could be named from the words. */
export type BodyId = ReachableBody | UnreachableBody | 'unclear';

export const ALL_BODIES: readonly BodyId[] = [...REACHABLE_BODIES, ...UNREACHABLE_BODIES, 'unclear'];

export type Confidence = 'high' | 'medium' | 'low';

export interface RouteInput {
  issue: string;
  ask?: string;
  /** Picker category label. Shown to the model as a hint only. */
  category?: string;
  /** Two-letter state of the person's address. */
  state?: string;
  city?: string;
  county?: string;
  /** Local bodies the officials lookup actually returned for this address. */
  localBodies?: LocalBody[];
  lang?: Lang;
  /** The drafted letter's own stated jurisdiction reason, when a draft exists. Used only by the double check. */
  draftReason?: string;
}

export const isFederalBody = (b: BodyId): boolean => b === 'us_congress' || b === 'us_senate' || b === 'us_house' || b === 'federal_agency';

export const isReachable = (b: BodyId): b is ReachableBody => (REACHABLE_BODIES as readonly string[]).includes(b);

export function levelOf(b: BodyId): Level | null {
  switch (b) {
    case 'us_congress':
    case 'us_senate':
    case 'us_house':
    case 'federal_agency':
      return 'federal';
    case 'state_legislature':
    case 'state_agency':
    case 'utility_regulator':
    case 'governor':
      return 'state';
    case 'city_council':
    case 'county_commission':
    case 'school_board':
    case 'planning_commission':
    case 'transit_board':
    case 'special_district':
      return 'local';
    default:
      return null;
  }
}

export function localBodyOf(b: BodyId): LocalBody | null {
  return b === 'city_council' ? 'city' : b === 'county_commission' ? 'county' : b === 'school_board' ? 'school' : null;
}

export function chamberOf(b: BodyId): Chamber | null {
  return b === 'us_senate' ? 'senate' : b === 'us_house' ? 'house' : b === 'us_congress' ? 'both' : null;
}

/** A first-step answer: from a deterministic rule or from the model. */
export interface Classification {
  ok: true;
  source: 'rule' | 'model';
  /** Rule name when a rule fired. */
  rule?: string;
  /** One body, or several when the person named several bodies explicitly. */
  bodies: BodyId[];
  confidence: Confidence;
  /** The action being asked for (model only). */
  power?: string;
  /** A "because" clause in the person's language, no leading "because". */
  reason: string;
}
export interface ClassifyFailure {
  ok: false;
  error: 'truncated' | 'invalid' | 'api';
  detail?: string;
}
export type ClassifyResult = Classification | ClassifyFailure;

export interface CheckAnswer {
  ok: true;
  agrees: boolean;
  body: BodyId;
  confidence: Confidence;
  reason: string;
}
export type CheckResult = CheckAnswer | ClassifyFailure;

export interface RoutingTargets {
  levels: Level[];
  localBodies: LocalBody[];
  /** Set when only one chamber can act. */
  chamber: Chamber | null;
}

export type RoutingStatus = 'routed' | 'unclear' | 'unreachable';

export interface RoutingDecision {
  status: RoutingStatus;
  /** True when the person should be shown a way to change it. */
  needsConfirmation: boolean;
  /** The body that holds the power ('unclear' when none could be named). */
  bodies: BodyId[];
  /** Who actually gets the letter. Empty when the product cannot reach the body. */
  targets: RoutingTargets;
  /** Set when the letter goes to a body that influences, rather than holds, the power. */
  viaBody?: BodyId;
  confidence: Confidence;
  /** 'rule:<name>' | 'model' | 'failed' */
  source: string;
  /**
   * What supports the decision, for the delivery layer to record:
   * 'rule:<name>', 'rule+double_check', 'model+double_check', 'model',
   * 'demoted:not_federal' or 'none'.
   */
  basis: string;
  /**
   * True only when the matter is federal on positive evidence: a federal bill,
   * an explicit federal body or program, federal casework, or the model answering
   * federal with high confidence and the double check agreeing. Read it with
   * isFederalMatter(), not directly.
   */
  federalOk: boolean;
  reason: string;
  check: { ran: boolean; agreed: boolean | null; changed: boolean };
}

export type ModelFn = (req: {
  system: string;
  user: string;
  maxTokens: number;
  feature: string;
}) => Promise<{ text: string; stopReason: string | null }>;
