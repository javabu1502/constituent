/**
 * Run the feature checks and record the result in docs/feature-list.json.
 *
 *   scripts/init.sh          bring the local server up first
 *   npx tsx scripts/feature-check.ts    run every automated check (about 40 cents on the owner's Anthropic API key: ask first)
 *   npx tsx scripts/feature-check.ts F-22 F-23    run only these
 *
 * The rule this file exists to keep: a feature's "passes" becomes true only
 * when its own check ran in this run and passed. A check that failed, was
 * skipped, or did not run sets it to false. Features with no automated check
 * are left exactly as they are: those are changed by hand, with evidence.
 *
 * Exits 1 when any automated check did not pass, or when a check and the
 * list disagree about which features exist.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const LIST = path.join(ROOT, 'docs/feature-list.json');
const REPORT = path.join(ROOT, 'test-results/features.json');

type Feature = { id: string; area: string; description: string; check: string; passes: boolean; last_checked: string | null; note?: string };
type Spec = { title: string; ok: boolean; tests: { results: { status: string }[] }[] };
type Suite = { specs?: Spec[]; suites?: Suite[] };

const only = process.argv.slice(2).filter((a) => /^F-\d+$/.test(a));
const doc = JSON.parse(fs.readFileSync(LIST, 'utf8')) as { features: Feature[] };

fs.rmSync(REPORT, { force: true });
const args = ['playwright', 'test', '-c', 'playwright.features.config.ts'];
if (only.length) args.push('-g', `(${only.join('|')})\\b`);
spawnSync('npx', args, { cwd: ROOT, stdio: 'inherit' });

if (!fs.existsSync(REPORT)) {
  console.error('\nFAILED: the checks produced no report. Is the local server up? Run scripts/init.sh first.');
  process.exit(1);
}

const ran = new Map<string, boolean>();
const walk = (s: Suite) => {
  for (const spec of s.specs ?? []) {
    const id = spec.title.match(/^F-\d+/)?.[0];
    if (!id) continue;
    // The final attempt of each test decides (the config allows one retry). Passed means it ran and passed.
    // Skipped (an earlier stage of the same journey failed) is not a pass.
    const finals = spec.tests.map((t) => t.results[t.results.length - 1]?.status);
    ran.set(id, finals.length > 0 && finals.every((x) => x === 'passed'));
  }
  for (const child of s.suites ?? []) walk(child);
};
walk(JSON.parse(fs.readFileSync(REPORT, 'utf8')) as Suite);

const today = new Date().toISOString().slice(0, 10);
const problems: string[] = [];
const known = new Set(doc.features.map((f) => f.id));
for (const id of ran.keys()) if (!known.has(id)) problems.push(`a check exists for ${id}, which is not in the feature list`);

for (const f of doc.features) {
  if (f.check !== 'auto') continue;
  if (only.length && !only.includes(f.id)) continue;
  if (!ran.has(f.id)) {
    f.passes = false;
    problems.push(`${f.id} is marked auto but no check ran for it`);
    continue;
  }
  f.passes = ran.get(f.id)!;
  f.last_checked = today;
  if (!f.passes) problems.push(`${f.id} did not pass: ${f.description}`);
}
fs.writeFileSync(LIST, JSON.stringify(doc, null, 2) + '\n');

const auto = doc.features.filter((f) => f.check === 'auto');
const passing = doc.features.filter((f) => f.passes);
console.log(`\n${doc.features.length} features. ${passing.length} passing, ${auto.filter((f) => f.passes).length} of ${auto.length} automated checks passing.`);
const unchecked = doc.features.filter((f) => f.check !== 'auto' && !f.passes);
console.log(`${unchecked.length} have no automated check and are not marked passing:`);
for (const f of unchecked) console.log(`  ${f.id}  [${f.check}]  ${f.description}`);

if (problems.length) {
  console.error(`\n${problems.length} PROBLEM${problems.length === 1 ? '' : 'S'}:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('\nevery automated check passed');
