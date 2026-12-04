/**
 * What the guided interview thinks the conversation is about.
 *
 * These two functions decide what a conversation is about for anything
 * that wants to look the subject up. The /contact interview no longer
 * injects bill research (2026-12-02: the lookup returned the same five
 * unrelated bills for every topic), so nothing in production calls them
 * today. They are kept correct and tested for when research returns.
 *
 * Lifted out of the route 2026-12-02 so they can be tested: a Next.js route
 * file may only export handlers and route config, so nothing here could be
 * imported by a test while it lived there.
 */

/**
 * Scan the person's own messages for the issue category.
 *
 * Whole words only. Substring matching read "Nevada " as the VA and
 * "parent" as rent (live test, 2026-12-02). Only the person's turns are
 * read: the guide's wording is ours and says nothing about their subject.
 */
const ISSUE_CATEGORIES: Record<string, string[]> = {
  'Healthcare': ['salud', 'seguro médico', 'hospital', 'medicina', 'healthcare', 'health care', 'insurance', 'medical', 'hospital', 'medicare', 'medicaid', 'prescription', 'drug prices', 'mental health', 'nurse', 'nursing', 'staffing ratio'],
  'Education': ['educación', 'escuela', 'maestro', 'maestra', 'estudiante', 'education', 'school', 'student', 'teacher', 'college', 'university', 'tuition', 'student loan'],
  'Environment': ['environment', 'climate', 'pollution', 'clean energy', 'renewable', 'emissions', 'water quality', 'conservation', 'landfill', 'river', 'wildfire'],
  'Housing': ['alquiler', 'renta', 'vivienda', 'desalojo', 'hipoteca', 'housing', 'rent', 'affordable housing', 'homeless', 'mortgage', 'eviction', 'zoning'],
  'Immigration': ['inmigración', 'inmigrante', 'frontera', 'immigration', 'immigrant', 'border', 'visa', 'asylum', 'daca', 'citizenship', 'deportation'],
  'Economy': ['economía', 'salario', 'impuesto', 'inflación', 'desempleo', 'economy', 'jobs', 'wages', 'minimum wage', 'inflation', 'taxes', 'tax', 'unemployment', 'cost of living'],
  'Criminal Justice': ['criminal justice', 'police', 'prison', 'incarceration', 'sentencing', 'bail', 'reform'],
  'Gun Policy': ['gun', 'firearm', 'second amendment', 'background check', 'gun violence', 'gun control'],
  'Veterans': ['veterano', 'veterana', 'veteran', 'military', 'va', 'service member'],
  'Civil Rights': ['civil rights', 'discrimination', 'voting rights', 'equality', 'lgbtq', 'disability'],
  'Transportation': ['transporte', 'carretera', 'transportation', 'infrastructure', 'roads', 'transit', 'highway', 'bridge', 'pothole', 'bus', 'bus route', 'sidewalk'],
  'Social Security': ['social security', 'retirement', 'pension', 'seniors'],
  'Agriculture': ['agriculture', 'farming', 'farm bill', 'food stamp', 'snap', 'rural'],
  'Local Government': ['permiso', 'ayuntamiento', 'permit', 'permits', 'building department', 'planning department', 'code enforcement', 'city hall', 'business license', 'business licence', 'city council', 'public works'],
  'Children & Families': ['guardería', 'cuidado infantil', 'child care', 'childcare', 'day care', 'daycare', 'foster care', 'child welfare', 'paid family leave', 'parental leave', 'preschool', 'pre-k', 'child tax credit'],
  'Technology': ['technology', 'privacy', 'data', 'ai', 'artificial intelligence', 'social media', 'internet'],
};

function keywordPattern(keyword: string): RegExp {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  // A trailing plural still counts ("schools", "taxes"); a longer word does not.
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:s|es)?(?![\\p{L}\\p{N}])`, 'u');
}

const CATEGORY_PATTERNS: Array<[string, RegExp[]]> = Object.entries(ISSUE_CATEGORIES).map(
  ([category, keywords]) => [category, keywords.map(keywordPattern)],
);

export function detectIssueCategory(messages: { role: string; content: string }[]): string | null {
  // Usually the issue is clear within the person's first few messages.
  const text = messages
    .slice(0, 6)
    .filter((m) => m.role === 'user')
    .map((m) => m.content.toLowerCase())
    .join(' ');

  let bestMatch: string | null = null;
  let bestCount = 0;

  for (const [category, patterns] of CATEGORY_PATTERNS) {
    const count = patterns.filter((re) => re.test(text)).length;
    if (count > bestCount) {
      bestCount = count;
      bestMatch = category;
    }
  }

  return bestCount > 0 ? bestMatch : null;
}

export function detectSpecificIssue(messages: { role: string; content: string }[]): string {
  // Use the first substantive user message as the issue description
  for (const msg of messages) {
    if (msg.role === 'user' && msg.content.length > 10) {
      return msg.content.slice(0, 200);
    }
  }
  return '';
}
