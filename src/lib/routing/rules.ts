/**
 * Deterministic first step of routing. Pure and client-safe.
 *
 * Order: an explicit bill reference, then casework, then an explicit body
 * name. Each rule names the body that holds the power. When nothing fires the
 * caller asks the model. The personal story is never read here: only the
 * issue and the ask, so a detail in the story cannot move the letter.
 */
import { detectBillRefs } from '@/lib/bill-refs';
import { detectCasework } from '@/lib/casework';
import type { BodyId, Classification, Lang, RouteInput } from './types';
import { levelOf } from './types';

const T = {
  billState: {
    en: 'you named a state bill, and only the state legislature can pass it',
    es: 'usted mencionó un proyecto de ley estatal, y solo la legislatura estatal puede aprobarlo',
  },
  billFederalHouse: {
    en: 'you named a bill that is before the U.S. House, and only House members can act on it',
    es: 'usted mencionó un proyecto de ley de la Cámara de Representantes, y solo sus miembros pueden actuar sobre él',
  },
  billFederalSenate: {
    en: 'you named a bill that is before the U.S. Senate, and only senators can act on it',
    es: 'usted mencionó un proyecto de ley del Senado, y solo los senadores pueden actuar sobre él',
  },
  billFederal: {
    en: 'you named a federal bill, and only Congress can pass it',
    es: 'usted mencionó un proyecto de ley federal, y solo el Congreso puede aprobarlo',
  },
  billBoth: {
    en: 'you named both a state bill and a federal bill',
    es: 'usted mencionó un proyecto de ley estatal y uno federal',
  },
  caseworkFederal: {
    en: 'federal agencies answer to Congress, and congressional offices help with cases like yours',
    es: 'las agencias federales responden ante el Congreso, y las oficinas del Congreso ayudan con casos como el suyo',
  },
  caseworkState: {
    en: 'state agencies answer to state legislators, who help with cases like yours',
    es: 'las agencias estatales responden ante los legisladores estatales, quienes ayudan con casos como el suyo',
  },
  federalTopic: {
    en: 'Congress sets the rules for the federal program you named',
    es: 'el Congreso fija las reglas del programa federal que usted mencionó',
  },
  named: {
    en: 'you asked that body to act',
    es: 'usted le pidió a ese cuerpo que actúe',
  },
} as const;

/** Explicit body names, matched on the issue and the ask only. */
const BODY_PATTERNS: Array<[BodyId, RegExp]> = [
  [
    'city_council',
    /\b(?:city|town|village) (?:council|commission|board)\b|\bcity council(?:members?|men|women)?\b|\bmayor\b|\bayuntamiento\b|\bconcejo (?:municipal|de la ciudad)\b|\bconcejales?\b/i,
  ],
  [
    'county_commission',
    /\bcounty (?:commissions?|commissioners?|board of supervisors|supervisors|council)\b|\bboard of (?:county )?(?:commissioners|supervisors)\b|\bcomisi[oó]n del condado\b|\bcomisionados? del condado\b|\bsupervisores del condado\b/i,
  ],
  [
    'school_board',
    /\bschool (?:board|committee)\b|\bboard of (?:education|trustees)\b|\bschool district(?:'s)? board\b|\bjunta escolar\b|\bjunta de (?:educaci[oó]n|la escuela)\b|\bconsejo escolar\b/i,
  ],
  [
    'state_legislature',
    /\b(?:state )?legislature\b|\bgeneral assembly\b|\bstate (?:senators?|reps?|representatives?|lawmakers|assembly(?:man|woman|members?)?)\b|\bstatehouse\b|\bstate house\b|\blegislatura\b|\blegisladores estatales\b|\bsenadores? estatales?\b/i,
  ],
  ['us_congress', /\bcongress\b|\bcongressional\b|\bcongreso\b/i],
  ['us_senate', /\b(?:my|our|dear|both|u\.?s\.?|federal)\s+senators?\b|\bthank you,? senator\b|\bmis senadores\b|\bmi senador(?:a)?\b/i],
  ['us_house', /\b(?:my|our)\s+(?:u\.?s\.?\s+)?(?:congress(?:man|woman|person)|representative|rep)\b|\bu\.?s\.? representative\b|\bmi representante\b/i],
];

/**
 * Federal programs and agencies named outright. Only counts as positive
 * evidence of a federal matter when nothing in the words points at a state or
 * local body; otherwise the model and the double check decide.
 */
const FEDERAL_TOPIC =
  /\b(?:social security|medicare|veterans affairs|va hospitals?|the va|irs|uscis|federal student (?:loans?|aid)|student loan forgiveness|fafsa|tariffs?|farm bill|federal (?:budget|government|law|funding|minimum wage|taxes?|reserve)|debt ceiling|border patrol)\b/i;
/**
 * More programs and agencies that exist only at the federal level. Same rule as
 * above: no state or local word anywhere in the issue or ask. Immigration
 * courts are federal (Executive Office for Immigration Review); Head Start is
 * created and funded by Congress and paid to grantees by HHS.
 */
const FEDERAL_AGENCY_TOPIC =
  /\b(?:early head start|head start|immigration (?:courts?|judges?)|executive office for immigration review|eoir|fema|usps|(?:u\.?s\.? )?postal service|pell grants?|supplemental security income|social security disability|ssdi)\b/i;
/** Acronyms matched case-sensitively: "ice" and "idea" are ordinary words. */
const FEDERAL_ACRONYM = /\b(?:ICE|CBP|SSI)\b/;
/**
 * Federal-state programs (Medicaid and SNAP are the model case). Congress
 * writes the rules and the federal share, states run the offices. The program
 * name alone is not evidence; it counts only together with the word "federal",
 * so a state office casework or state policy ask stays with the model.
 */
const FEDERAL_STATE_PROGRAM_NAME = /\b(?:Medicaid|SNAP|WIC|CHIP|TANF|CCDBG|IDEA|Title I|Title 1)\b/;
const FEDERAL_STATE_PROGRAM_LONG = /\b(?:medicaid|child care and development (?:block )?grant|individuals with disabilities education act)\b/i;
const FEDERAL_WORD = /\bfederal\b/i;
const STATE_OR_LOCAL_MARK = /\b(?:state|statewide|legislature|county|city|town|municipal|local|school (?:board|district)|mayor|council|sheriff|jail|police)\b/i;

/** Names that, when generic ("my representative"), are only a medium-confidence signal. */
const GENERIC = new Set<BodyId>(['us_senate', 'us_house']);

function pick(lang: Lang | undefined, k: keyof typeof T): string {
  return T[k][lang === 'es' ? 'es' : 'en'];
}

export function askText(input: Pick<RouteInput, 'issue' | 'ask'>): string {
  return [input.issue, input.ask].filter(Boolean).join(' ').trim();
}

/**
 * Returns a classification when a rule fires, null when the model is needed.
 * A bill that conflicts with a body the person named, or two different named
 * bodies, is left to the model: the person's words disagree with each other.
 */
export function classifyByRules(input: RouteInput): Classification | null {
  const text = askText(input);
  if (!text) return null;
  const named = namedBodies(text);

  const bills = detectBillRefs(text);
  if (bills.state.length > 0 || bills.federal.length > 0) {
    const wantsState = bills.state.length > 0;
    const wantsFed = bills.federal.length > 0;
    const namedLevels = new Set(named.map((b) => levelOf(b)));
    const conflicts = (wantsState && !wantsFed && [...namedLevels].some((l) => l === 'federal')) || (wantsFed && !wantsState && [...namedLevels].some((l) => l === 'state'));
    if (!conflicts) {
      if (wantsState && wantsFed) {
        return { ok: true, source: 'rule', rule: 'bill_both', bodies: ['state_legislature', 'us_congress'], confidence: 'high', reason: pick(input.lang, 'billBoth') };
      }
      if (wantsState) {
        return { ok: true, source: 'rule', rule: 'bill_state', bodies: ['state_legislature'], confidence: 'high', reason: pick(input.lang, 'billState') };
      }
      const refs = bills.federal.map((r) => r.toLowerCase().replace(/[\s.]/g, ''));
      const house = refs.every((r) => r.startsWith('h'));
      const senate = refs.every((r) => r.startsWith('s'));
      if (house) return { ok: true, source: 'rule', rule: 'bill_federal_house', bodies: ['us_house'], confidence: 'high', reason: pick(input.lang, 'billFederalHouse') };
      if (senate) return { ok: true, source: 'rule', rule: 'bill_federal_senate', bodies: ['us_senate'], confidence: 'high', reason: pick(input.lang, 'billFederalSenate') };
      return { ok: true, source: 'rule', rule: 'bill_federal', bodies: ['us_congress'], confidence: 'high', reason: pick(input.lang, 'billFederal') };
    }
    return null;
  }

  const cw = detectCasework(text);
  if (cw.isCasework && cw.level) {
    return cw.level === 'federal'
      ? { ok: true, source: 'rule', rule: 'casework_federal', bodies: ['us_congress'], confidence: 'high', reason: pick(input.lang, 'caseworkFederal') }
      : { ok: true, source: 'rule', rule: 'casework_state', bodies: ['state_legislature'], confidence: 'high', reason: pick(input.lang, 'caseworkState') };
  }

  const federalTopic =
    FEDERAL_TOPIC.test(text) ||
    FEDERAL_AGENCY_TOPIC.test(text) ||
    FEDERAL_ACRONYM.test(text) ||
    (FEDERAL_WORD.test(text) && (FEDERAL_STATE_PROGRAM_NAME.test(text) || FEDERAL_STATE_PROGRAM_LONG.test(text)));
  if (named.length === 0 && federalTopic && !STATE_OR_LOCAL_MARK.test(text)) {
    return { ok: true, source: 'rule', rule: 'federal_topic', bodies: ['us_congress'], confidence: 'high', reason: pick(input.lang, 'federalTopic') };
  }
  if (named.length === 1) {
    const body = named[0];
    return {
      ok: true,
      source: 'rule',
      rule: `named_${body}`,
      bodies: [body],
      confidence: GENERIC.has(body) ? 'medium' : 'high',
      reason: pick(input.lang, 'named'),
    };
  }
  return null;
}

/** Bodies the words name, in a stable order. Exported for tests. */
export function namedBodies(text: string): BodyId[] {
  const found: BodyId[] = [];
  for (const [body, re] of BODY_PATTERNS) if (re.test(text)) found.push(body);
  // "state senator" contains "senator": the state pattern wins over the generic federal one.
  const hasState = found.includes('state_legislature');
  const hasCongress = found.includes('us_congress');
  return found.filter((b) => !(hasState && (b === 'us_senate' || b === 'us_house')) && !(hasCongress && (b === 'us_senate' || b === 'us_house')));
}
