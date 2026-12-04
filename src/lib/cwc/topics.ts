/**
 * Issue text -> <LibraryOfCongressTopic>.
 *
 * Offices sort and count mail by this field, so a wrong value misfiles a
 * constituent's letter. The 32 values are the congress.gov "policy areas"
 * (https://www.congress.gov/help/field-values/policy-area), and the labelling
 * below follows how the Congressional Research Service assigns the primary
 * policy area to bills, which is the vocabulary an office's own systems use.
 * Decisions that are not obvious, and why:
 *  - Veterans' benefits and VA health care are Armed Forces and National
 *    Security (CRS files VA bills there), not Health.
 *  - Social Security, SSI and TANF are Social Welfare. Medicare and Medicaid
 *    are Health. SNAP and school meals are Agriculture and Food.
 *  - Child care and foster care are Families. Head Start is Education.
 *  - Abortion and fertility are Health. The child tax credit is Taxation.
 *  - School shootings and gun violence are Crime and Law Enforcement.
 *  - Water rights and drought are Water Resources Development; national
 *    parks and public lands are Public Lands and Natural Resources.
 *  - Tribal matters are Native Americans. Disasters and flood insurance are
 *    Emergency Management. Tariffs are Foreign Trade and International Finance.
 *  - Postal service, elections, campaign finance and federal employees are
 *    Government Operations and Politics; term limits and congressional stock
 *    trading are Congress.
 *
 * Resolution order, first hit wins:
 *   1. an exact policy-area name (the issue picker's own category);
 *   2. the normalisation table (older campaign vocabularies);
 *   3. the policy area of the campaign's federal bill, when it is stored;
 *   4. keyword rules, most specific first, whole words only;
 *   5. a topic a model chose at DRAFT time, validated here;
 *   6. the default, which is logged every time it is used.
 * Nothing in this file calls a model or the network, so delivery never does.
 */
import { LOC_TOPIC_SET, type LocTopic } from './constants';

export type TopicVia = 'exact' | 'normalized' | 'bill' | 'keyword' | 'ai' | 'default';

export const DEFAULT_TOPIC: LocTopic = 'Government Operations and Politics';

const NORMALIZE: Record<string, LocTopic> = {
  'families & children': 'Families',
  'families and children': 'Families',
  children: 'Families',
  families: 'Families',
  'civil rights': 'Civil Rights and Liberties, Minority Issues',
  'civil rights and liberties': 'Civil Rights and Liberties, Minority Issues',
  'civil liberties': 'Civil Rights and Liberties, Minority Issues',
  healthcare: 'Health',
  'health care': 'Health',
  health: 'Health',
  'reproductive rights & life': 'Health',
  'mental health': 'Health',
  education: 'Education',
  labor: 'Labor and Employment',
  jobs: 'Labor and Employment',
  employment: 'Labor and Employment',
  economy: 'Economics and Public Finance',
  'foreign policy': 'International Affairs',
  'foreign affairs': 'International Affairs',
  guns: 'Crime and Law Enforcement',
  'gun policy': 'Crime and Law Enforcement',
  'gun safety': 'Crime and Law Enforcement',
  crime: 'Crime and Law Enforcement',
  justice: 'Crime and Law Enforcement',
  'criminal justice': 'Crime and Law Enforcement',
  technology: 'Science, Technology, Communications',
  'technology and online safety': 'Science, Technology, Communications',
  'online safety': 'Science, Technology, Communications',
  environment: 'Environmental Protection',
  climate: 'Environmental Protection',
  'elections and voting': 'Government Operations and Politics',
  elections: 'Government Operations and Politics',
  voting: 'Government Operations and Politics',
  taxation: 'Taxation',
  taxes: 'Taxation',
  infrastructure: 'Transportation and Public Works',
  transportation: 'Transportation and Public Works',
  veterans: 'Armed Forces and National Security',
  military: 'Armed Forces and National Security',
  defense: 'Armed Forces and National Security',
  'national security': 'Armed Forces and National Security',
  housing: 'Housing and Community Development',
  immigration: 'Immigration',
  energy: 'Energy',
  agriculture: 'Agriculture and Food',
  food: 'Agriculture and Food',
  'social security': 'Social Welfare',
  'social services': 'Social Welfare',
  seniors: 'Social Welfare',
  poverty: 'Social Welfare',
  'small business': 'Commerce',
  business: 'Commerce',
  banking: 'Finance and Financial Sector',
  finance: 'Finance and Financial Sector',
  trade: 'Foreign Trade and International Finance',
  tribal: 'Native Americans',
  religion: 'Arts, Culture, Religion',
  arts: 'Arts, Culture, Religion',
  sports: 'Sports and Recreation',
  courts: 'Law',
  // 'other' deliberately absent: it falls through to the keyword rules instead
  // of filing everything under Government Operations (audit 2026-09-28).
};

/** Whole words only: no 'rent' inside 'parent', no 'tax' inside 'taxi'. */
const RULES: Array<[RegExp, LocTopic]> = [
  [/\b(tribal|tribes?|native americans?|alaska natives?|indian (?:health|country|affairs)|reservations?)\b/i, 'Native Americans'],
  [/\b(water rights|water (?:supply|infrastructure|resources)|flood control|dams?|levees?)\b/i, 'Water Resources Development'],
  [/\b(disasters?|fema|hurricanes?|wildfires?|flood(?:s|ing)?|flood insurance|earthquakes?|tornad(?:o|oes)|emergency (?:management|relief|response|preparedness))\b/i, 'Emergency Management'],
  // congress.gov files abortion and fertility under Health (audit 2026-10-23).
  [/\b(abortions?|reproductive|unborn|fetal|fetus|pregnan\w*|conception|contracepti\w*|ivf|planned parenthood)\b/i, 'Health'],
  [/\b(social security|ssi|ssdi|tanf|disability benefits|older americans act)\b/i, 'Social Welfare'],
  [/\b(child tax credit|earned income tax credit|eitc)\b/i, 'Taxation'],
  [/\b(snap|food stamps?|school (?:lunch(?:es)?|meals?|breakfast)|farm bill|farmers?|farms?|farming|agricultur\w*|crops?|usda|ranch\w*|livestock|food (?:safety|assistance|prices?|insecurity)|nutrition)\b/i, 'Agriculture and Food'],
  [/\b(drought|irrigation|colorado river)\b/i, 'Water Resources Development'],
  [/\b(school shootings?|mass shootings?|gun violence|firearms?|guns?|background checks?|assault weapons?|ghost guns?|second amendment)\b/i, 'Crime and Law Enforcement'],
  [/\b(paid (?:family |medical |sick )?leave|sick leave|family leave|minimum wage)\b/i, 'Labor and Employment'],
  [/\b(kids'? (?:online|internet|privacy)|children'?s? (?:online|internet|privacy)|online privacy|internet privacy|data privacy|social media|screen time|coppa|section 230|cyber\w*)\b/i, 'Science, Technology, Communications'],
  [/\b(immigra\w*|asylum|refugees?|daca|dreamers?|border|deport\w*|visas?|citizenship|naturalization)\b/i, 'Immigration'],
  [/\b(veterans?|va (?:health|benefits|hospitals?|care)|military|armed forces|troops?|service ?members?|defense (?:budget|spending|authorization)|pentagon|national security|nuclear weapons?|national guard|gi bill)\b/i, 'Armed Forces and National Security'],
  [/\b(tariffs?|trade (?:deals?|wars?|agreements?|policy|deficit)|imports?|exports?|wto|customs duties)\b/i, 'Foreign Trade and International Finance'],
  [/\b(foreign (?:policy|aid|affairs)|ukraine|israel|gaza|russia|china|nato|united nations|sanctions|embassy|diplomat\w*|human rights abroad)\b/i, 'International Affairs'],
  [/\b(national parks?|public lands?|national forests?|bureau of land management|blm|wilderness|national monuments?|mining|logging|federal lands?)\b/i, 'Public Lands and Natural Resources'],
  [/\b(animals?|pets?|puppy mills?|animal (?:cruelty|welfare)|horses?|dogs?|cats?)\b/i, 'Animals'],
  [/\b(energy|oil|gas prices?|gasoline|natural gas|electricity|solar|wind power|nuclear power|renewables?|electric vehicles?|pipelines?|drilling|coal|utility bills?|power grid)\b/i, 'Energy'],
  [/\b(climate|environment\w*|pollut\w*|clean (?:air|water)|emissions?|epa|carbon|endangered species|wildlife|conservation|recycling|toxic|pfas)\b/i, 'Environmental Protection'],
  [/\b(sports?|betting|gambling|olympics?|athletes?|ncaa|recreation|stadiums?)\b/i, 'Sports and Recreation'],
  [/\b(student (?:loans?|debt|aid)|pell|fafsa|colleges?|universit(?:y|ies)|schools?|teachers?|education|classrooms?|curriculum|tuition|head start|pre-?k|early childhood|charter schools?)\b/i, 'Education'],
  [/\b(health\w*|medicare|medicaid|medical|medications?|hospitals?|drugs?|prescriptions?|pharma\w*|insulin|opioids?|mental|cancer|vaccin\w*|obamacare|aca|nurses?|nursing|doctors?|dental|affordable care act)\b/i, 'Health'],
  [/\b(tax(?:es|ation|payers?)?|irs|tax credits?|estate tax|capital gains)\b/i, 'Taxation'],
  [/\b(housing|rent(?:s|al|ers?)?|renters?|landlords?|evictions?|homeless\w*|mortgages?|section 8|vouchers?|zoning|hud)\b/i, 'Housing and Community Development'],
  [/\b(small business(?:es)?|antitrust|monopol\w*|consumer (?:protection|safety)|mergers?|price gouging|patents?|trademarks?|commerce|franchises?)\b/i, 'Commerce'],
  [/\b(banks?|banking|overdraft|credit (?:cards?|scores?|unions?)|loans?|lending|crypto\w*|bitcoin|stock market|securities|wall street|fdic|cfpb|payday|financial)\b/i, 'Finance and Financial Sector'],
  [/\b(economy|economic|inflation|budgets?|deficits?|national debt|debt ceiling|appropriations?|shutdown|recession|federal reserve|interest rates?|cost of living|stimulus|earmarks?)\b/i, 'Economics and Public Finance'],
  [/\b(jobs?|workers?|wages?|labor|unions?|unemployment|overtime|employment|employers?|workplace|pensions?|collective bargaining|osha|rideshare|gig (?:workers?|economy)|taxi drivers?)\b/i, 'Labor and Employment'],
  [/\b(postal|post office|usps)\b/i, 'Government Operations and Politics'],
  [/\b(highways?|roads?|bridges?|transit|amtrak|railroads?|rail|airlines?|airports?|faa|air traffic|infrastructure|transportation|trucking|vehicles?)\b/i, 'Transportation and Public Works'],
  [/\b(arts?|museums?|nea|neh|humanities|culture|cultural|religio\w*|church(?:es)?|faith|worship|music|films?|libraries|library|public broadcasting|npr|pbs)\b/i, 'Arts, Culture, Religion'],
  [/\b(civil rights|discriminat\w*|lgbtq?\w*|transgender|equality act|equal rights|voting rights|racis\w*|racial|disabilities act|ada|free speech|first amendment|gender identity)\b/i, 'Civil Rights and Liberties, Minority Issues'],
  [/\b(supreme court|judges?|judicial|courts?|judiciary|legal aid|lawsuits?|litigation|justices?|arbitration)\b/i, 'Law'],
  [/\b(crime|criminal|police|policing|prisons?|incarcerat\w*|sentenc\w*|death penalty|fentanyl|trafficking|domestic violence|violence against women|law enforcement|justice|prosecut\w*|hate crimes?|bail)\b/i, 'Crime and Law Enforcement'],
  [/\b(term limits|stock trading|insider trading|filibuster|congressional (?:pay|ethics|stock|term))\b/i, 'Congress'],
  [/\b(elections?|voting|voters?|ballots?|campaign finance|citizens united|dark money|lobby\w*|federal employees?|civil service|census|doge|foia|inspector general|redistrict\w*|gerrymander\w*|democra\w*)\b/i, 'Government Operations and Politics'],
  [/\b(internet|online|broadband|privacy|artificial intelligence|ai|tech(?:nology)?|telecom\w*|5g|spectrum|fcc|nasa|space|research|science|scientific|algorithms?|tiktok|robocalls?)\b/i, 'Science, Technology, Communications'],
  [/\b(famil(?:y|ies)|child ?care|daycare|children|kids|parents?|parenting|foster|adoption|caregivers?|marriage)\b/i, 'Families'],
  [/\b(seniors?|elderly|poverty|welfare|benefits)\b/i, 'Social Welfare'],
  [/\b(history|historical|smithsonian|archives|anthropolog\w*)\b/i, 'Social Sciences and History'],
];

export interface TopicContext {
  /** The federal bill's own congress.gov policy area, when the campaign stores it. */
  billPolicyArea?: string | null;
  /** A topic a model chose at draft time. Validated here; never requested here. */
  aiTopic?: string | null;
}

export function classifyLocTopic(
  raw: string | null | undefined,
  headline?: string,
  subtopic?: string,
  ctx: TopicContext = {},
): { topic: LocTopic; via: TopicVia } {
  const t = (raw || '').trim();
  if (t && LOC_TOPIC_SET.has(t)) return { topic: t as LocTopic, via: 'exact' };
  const mapped = NORMALIZE[t.toLowerCase()];
  if (mapped) return { topic: mapped, via: 'normalized' };
  const bill = (ctx.billPolicyArea || '').trim();
  if (bill && LOC_TOPIC_SET.has(bill)) return { topic: bill as LocTopic, via: 'bill' };
  const haystack = `${t} ${subtopic || ''} ${headline || ''}`;
  for (const [pattern, topic] of RULES) {
    if (pattern.test(haystack)) return { topic, via: 'keyword' };
  }
  const ai = (ctx.aiTopic || '').trim();
  if (ai && LOC_TOPIC_SET.has(ai)) return { topic: ai as LocTopic, via: 'ai' };
  return { topic: DEFAULT_TOPIC, via: 'default' };
}

/**
 * Always returns a non-empty array of VALID LoC topics. The default is rare
 * and is logged each time, without the text that fell through.
 */
export function locTopicsForIssueArea(
  raw: string | null | undefined,
  headline?: string,
  subtopic?: string,
  ctx: TopicContext = {},
): LocTopic[] {
  const { topic, via } = classifyLocTopic(raw, headline, subtopic, ctx);
  if (via === 'default') {
    console.warn('[cwc/topics] default topic used', JSON.stringify({ event: 'topic_default', areaLength: (raw || '').length, hadSubtopic: !!subtopic, hadHeadline: !!headline }));
  }
  return [topic];
}
