import type { LocTopic } from '../constants';

/**
 * Labelled set for the LoC topic. Each case is what the send path actually
 * has: the issue_area (a picker category, a legacy label or free text), the
 * subtopic / ask, and the campaign headline. Expected labels follow the
 * congress.gov policy-area definitions
 * (https://www.congress.gov/help/field-values/policy-area) and how the
 * Congressional Research Service assigns the primary policy area to bills;
 * the judgment calls are listed at the top of topics.ts.
 */
export type TopicCase = [issueArea: string, subtopic: string, headline: string, expected: LocTopic];

const AG = 'Agriculture and Food', AN = 'Animals', AF = 'Armed Forces and National Security', ART = 'Arts, Culture, Religion';
const CR = 'Civil Rights and Liberties, Minority Issues', CO = 'Commerce', CG = 'Congress', CL = 'Crime and Law Enforcement';
const EC = 'Economics and Public Finance', ED = 'Education', EM = 'Emergency Management', EN = 'Energy', EP = 'Environmental Protection';
const FA = 'Families', FI = 'Finance and Financial Sector', FT = 'Foreign Trade and International Finance', GO = 'Government Operations and Politics';
const HE = 'Health', HO = 'Housing and Community Development', IM = 'Immigration', IA = 'International Affairs', LA = 'Labor and Employment';
const LW = 'Law', NA = 'Native Americans', PL = 'Public Lands and Natural Resources', ST = 'Science, Technology, Communications';
const SH = 'Social Sciences and History', SW = 'Social Welfare', SP = 'Sports and Recreation', TX = 'Taxation';
const TR = 'Transportation and Public Works', WR = 'Water Resources Development';

export const TOPIC_CASES: TopicCase[] = [
  // The traps named by the owner
  ['Other', "veterans' health care wait times", '', AF],
  ['Other', 'school shooting prevention', '', CL],
  ['Other', 'student loans forgiveness', '', ED],
  ['Other', 'protect Social Security benefits', '', SW],
  ['Other', 'Medicare coverage cuts', '', HE],
  ['Other', 'immigration detention of children', '', IM],
  ['Other', 'farm bill SNAP funding', '', AG],
  ['Other', 'child care costs for working parents', '', FA],
  ['Other', 'housing vouchers for low income families', '', HO],
  ['Other', 'internet privacy for kids', '', ST],
  ['Other', 'abortion access', '', HE],
  ['Other', 'border wall funding', '', IM],
  ['Other', 'postal service delivery delays', '', GO],
  ['Other', 'tribal lands and sovereignty', '', NA],
  ['Other', 'disaster relief after the hurricane', '', EM],
  ['Other', 'trade tariffs on imports', '', FT],
  ['Other', 'banking fees and overdraft charges', '', FI],
  ['Other', 'energy prices', '', EN],
  ['Other', 'water rights on the Colorado River', '', WR],
  ['Other', 'sports betting regulation', '', SP],
  ['Other', 'arts funding for the NEA', '', ART],
  // Substring traps
  ['Other', 'protect parents who care for disabled kids', '', FA],
  ['Other', 'taxi and rideshare driver pay', '', LA],
  ['Other', 'the rent is too high', '', HO],
  ['Other', 'my parent needs a nursing home', '', HE],
  ['Other', 'reduce the deficit', '', EC],
  ['Other', 'ban assault weapons', '', CL],
  // Agriculture and Food
  ['Other', 'help family farmers survive drought prices', '', AG],
  ['Other', 'school lunch funding', '', AG],
  ['Other', 'food safety inspections at USDA', '', AG],
  // Animals
  ['Other', 'end puppy mills', '', AN],
  ['Other', 'stop animal cruelty in factory facilities', '', AN],
  // Armed Forces and National Security
  ['Other', 'increase military pay for troops', '', AF],
  ['Other', 'the defense budget and the Pentagon', '', AF],
  ['Other', 'GI Bill housing allowance', '', AF],
  ['Other', 'nuclear weapons modernization', '', AF],
  // Arts, Culture, Religion
  ['Other', 'protect religious freedom for churches', '', ART],
  ['Other', 'fund public broadcasting and libraries', '', ART],
  // Civil Rights
  ['Other', 'pass the Equality Act for LGBTQ people', '', CR],
  ['Other', 'restore the Voting Rights Act', '', CR],
  ['Other', 'enforce the Americans with Disabilities Act', '', CR],
  ['Civil rights', 'end racial discrimination in hiring', '', CR],
  // Commerce
  ['Other', 'break up monopolies with antitrust law', '', CO],
  ['Other', 'help small businesses get started', '', CO],
  ['Other', 'stop price gouging', '', CO],
  // Congress
  ['Other', 'ban stock trading by members of Congress', '', CG],
  ['Other', 'impose term limits', '', CG],
  ['Other', 'end the filibuster', '', CG],
  // Crime and Law Enforcement
  ['Other', 'police reform and accountability', '', CL],
  ['Other', 'stop fentanyl trafficking', '', CL],
  ['Other', 'abolish the death penalty', '', CL],
  ['Other', 'reauthorize the Violence Against Women Act', '', CL],
  ['guns', 'universal background checks', '', CL],
  // Economics and Public Finance
  ['Other', 'avoid a government shutdown', '', EC],
  ['Other', 'inflation and the cost of living', '', EC],
  ['Other', 'raise the debt ceiling responsibly', '', EC],
  // Education
  ['Other', 'fund Pell grants for college students', '', ED],
  ['Other', 'pay our teachers more', '', ED],
  ['Other', 'Head Start funding', '', ED],
  ['Education', 'charter school accountability', '', ED],
  // Emergency Management
  ['Other', 'reform flood insurance', '', EM],
  ['Other', 'wildfire response funding for FEMA', '', EM],
  // Energy
  ['Other', 'lower gas prices at the pump', '', EN],
  ['Other', 'support solar and wind power', '', EN],
  ['Other', 'build the oil pipeline', '', EN],
  // Environmental Protection
  ['Other', 'act on climate change', '', EP],
  ['Other', 'keep PFAS out of drinking water', '', EP],
  ['Other', 'protect the endangered species act', '', EP],
  // Families
  ['Other', 'support foster care and adoption', '', FA],
  ['Other', 'help families with newborns', '', FA],
  // Finance and Financial Sector
  ['Other', 'regulate crypto exchanges', '', FI],
  ['Other', 'cap credit card interest rates', '', FI],
  // Foreign Trade
  ['Other', 'a fair trade agreement with Mexico and Canada', '', FT],
  ['Other', 'the trade deficit with China', '', FT],
  // Government Operations and Politics
  ['Other', 'get dark money out of campaign finance', '', GO],
  ['Other', 'protect federal employees and civil service', '', GO],
  ['Other', 'election security and voter access', '', GO],
  ['Other', 'end partisan gerrymandering', '', GO],
  // Health
  ['Other', 'lower prescription drug prices', '', HE],
  ['Other', 'fund mental health services', '', HE],
  ['Other', 'save the Affordable Care Act', '', HE],
  ['Other', 'insulin copays', '', HE],
  // Housing
  ['Other', 'prevent evictions and help renters', '', HO],
  ['Other', 'fund homeless shelters', '', HO],
  // Immigration
  ['Other', 'a path to citizenship for Dreamers', '', IM],
  ['Other', 'fix the asylum process', '', IM],
  // International Affairs
  ['Other', 'continue aid to Ukraine', '', IA],
  ['Other', 'sanctions on Russia', '', IA],
  // Labor and Employment
  ['Other', 'raise the minimum wage', '', LA],
  ['Other', 'paid family leave', '', LA],
  ['Other', 'protect union organizing rights', '', LA],
  ['Other', 'extend unemployment insurance', '', LA],
  // Law
  ['Other', 'Supreme Court ethics reform', '', LW],
  ['Other', 'fund legal aid for tenants', '', LW],
  // Native Americans
  ['Other', 'fund Indian Health Service', '', NA],
  // Public Lands
  ['Other', 'protect national parks and public lands', '', PL],
  ['Other', 'oppose mining near the wilderness', '', PL],
  // Science, Technology, Communications
  ['Other', 'regulate artificial intelligence', '', ST],
  ['Other', 'expand rural broadband', '', ST],
  ['Other', 'fund NASA and space research', '', ST],
  // Social Sciences and History
  ['Other', 'preserve the Smithsonian archives', '', SH],
  // Social Welfare
  ['Other', 'increase SSI payments', '', SW],
  ['Other', 'support seniors on fixed incomes', '', SW],
  // Sports
  ['Other', 'protect college athletes', '', SP],
  // Taxation
  ['Other', 'extend the child tax credit', '', TX],
  ['Other', 'repeal the estate tax', '', TX],
  ['Other', 'property tax relief', '', TX],
  // Transportation and Public Works
  ['Other', 'fund Amtrak and passenger rail', '', TR],
  ['Other', 'repair roads and bridges', '', TR],
  ['Other', 'fix air traffic control delays', '', TR],
  // Water Resources Development
  ['Other', 'fund levees and flood control dams', '', WR],
  // Picker category, exact names win
  ['Health', 'something', '', HE],
  ['Housing and Community Development', '', '', HO],
  // Headline carries the meaning
  ['Other', '', 'Protect Medicare from cuts', HE],
  ['Other', '', 'Fund the National Park Service', PL],
  ['Other', '', 'Stop the tariffs', FT],
  // Legacy vocabulary
  ['guns', '', '', CL],
  ['veterans', '', '', AF],
  ['Families & Children', '', '', FA],
];
