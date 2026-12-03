import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * What sits under a campaign is an "action". These files are what an
 * organization sees, and none of them may call one a "step".
 */
const root = join(__dirname, '..', '..');
const FILES = [
  'src/components/dashboard/CampaignCard.tsx',
  'src/components/dashboard/CampaignCardMenu.tsx',
  'src/components/dashboard/OrgDashboard.tsx',
  'src/components/dashboard/OrgReportView.tsx',
  'src/components/dashboard/LegislatorIntelView.tsx',
  'src/components/layout/OrgNav.tsx',
  'src/components/campaign/CampaignStages.tsx',
  'src/components/campaign/CampaignForm.tsx',
  'src/components/campaign/CloseCampaignButton.tsx',
  'src/components/campaign/DeleteCampaignButton.tsx',
  'src/components/campaign/BillStatusPanel.tsx',
  'src/components/campaign/ActionSetupPanel.tsx',
  'src/app/dashboard/actions/page.tsx',
  'src/app/campaign/create/page.tsx',
  'src/app/campaign/[slug]/report/page.tsx',
  'src/app/api/campaigns/[slug]/route.ts',
  'src/app/api/campaigns/[slug]/status/route.ts',
  'src/lib/stages.ts',
  'src/lib/letter-anatomy.ts',
  'src/lib/schemas.ts',
  'src/lib/org-assistant/tools.ts',
  'src/lib/org-assistant/prompt.ts',
  'src/lib/campaign-updates.ts',
];

// Words that may stay. A wizard's own step counter and "next step" are not
// about a campaign's actions.
const ALLOWED = [/step by step/i, /Step \d+ of \d+/, /next steps?\b/i, /first step/i];

/** Strip comments, then find user-visible text that says step or steps. */
function offenders(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const hits: string[] = [];
  const re = /(['"`>])([^'"`<>\n]*\b[Ss]teps?\b[^'"`<>\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const text = m[2];
    if (ALLOWED.some((a) => a.test(text))) continue;
    hits.push(text.trim());
  }
  // JSX text on its own line.
  for (const line of code.split('\n')) {
    const t = line.trim();
    if (/^[A-Za-z][^=<>{}();]*\b[Ss]teps?\b/.test(t) && !ALLOWED.some((a) => a.test(t))) hits.push(t);
  }
  return hits;
}

describe('org-facing wording', () => {
  for (const f of FILES) {
    it(`${f} never calls an action a step`, () => {
      expect(offenders(readFileSync(join(root, f), 'utf8'))).toEqual([]);
    });
  }

  it('lists every dashboard component under the check or the allowlist', () => {
    const dir = join(root, 'src/components/dashboard');
    const unchecked = readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && statSync(join(dir, f)).isFile())
      .map((f) => `src/components/dashboard/${f}`)
      .filter((f) => !FILES.includes(f))
      .filter((f) => offenders(readFileSync(join(root, f), 'utf8')).length > 0);
    // Wizard counters in the tour and the checklist, and number inputs' `step` attribute.
    expect(unchecked.sort()).toEqual([
      'src/components/dashboard/GettingStartedChecklist.tsx',
      'src/components/dashboard/LogMeeting.tsx',
      'src/components/dashboard/WelcomeTour.tsx',
    ].filter((f) => unchecked.includes(f)));
  });

  it('the nav says Actions and points at /dashboard/actions', () => {
    const nav = readFileSync(join(root, 'src/components/layout/OrgNav.tsx'), 'utf8');
    expect(nav).toContain("{ href: '/dashboard/actions', label: 'Actions' }");
  });

  it('the supporter email does not call the action a step', () => {
    const src = readFileSync(join(root, 'src/lib/campaign-updates.ts'), 'utf8');
    expect(src).not.toMatch(/\b[Ss]teps?\b/);
  });
});
