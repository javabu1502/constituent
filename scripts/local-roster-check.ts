/**
 * Which local rosters are out of date, and which are about to be.
 *
 *   npx tsx scripts/local-roster-check.ts              # report
 *   npx tsx scripts/local-roster-check.ts --markdown   # the same, as Markdown for an issue
 *   npx tsx scripts/local-roster-check.ts --today 2027-01-05
 *
 * A body is stale when election winners have taken office since its oldest
 * seat was verified. The dates come from each state's calendar in
 * src/data/local/recipes/. Exits 1 when any body is stale or does not match
 * its recipe, so a weekly job can open an issue. Reads files only.
 */
import { bodyStatus, loadRecipes, unmatched, type BodyReport } from '../src/lib/local-recipes';

const args = process.argv.slice(2);
const markdown = args.includes('--markdown');
const todayArg = args[args.indexOf('--today') + 1];
const today = args.includes('--today') && /^\d{4}-\d{2}-\d{2}$/.test(todayArg ?? '') ? todayArg : new Date().toISOString().slice(0, 10);

const stale: Array<BodyReport & { state: string }> = [];
const upcoming: Array<BodyReport & { state: string }> = [];
const problems: string[] = [];
let total = 0;

for (const { state, recipes, bodies } of loadRecipes()) {
  const { noRecipe, noBody } = unmatched(recipes.bodies, bodies);
  for (const n of noRecipe) problems.push(`${state}: "${n}" has no recipe`);
  for (const n of noBody) problems.push(`${state}: the recipe "${n}" has no body in the roster`);
  const byName = new Map(recipes.bodies.map((r) => [r.name, r]));
  for (const body of bodies) {
    const recipe = byName.get(body.name);
    if (!recipe) continue;
    total += 1;
    const r = bodyStatus(recipe, body, recipes.calendar, today);
    for (const p of r.problems) problems.push(`${state}: ${body.name} ${p}`);
    if (r.status.kind === 'stale') stale.push({ ...r, state });
    if (r.status.kind === 'upcoming') upcoming.push({ ...r, state });
  }
}

const line = (r: BodyReport & { state: string }) => {
  const s = r.status;
  const when =
    s.kind === 'stale' ? `new members seated ${s.since} (election ${s.election}${s.confidence === 'to-verify' ? ', date to verify' : ''})`
    : s.kind === 'upcoming' ? `election ${s.election}, seated ${s.seated}${s.confidence === 'to-verify' ? ' (date to verify)' : ''}`
    : '';
  const unv = r.unverifiedSeats ? `, ${r.unverifiedSeats} unverified` : '';
  return `${r.state} ${r.name}: ${r.seats} seats, verified ${r.verifiedAt ?? 'never'}${unv}; ${when}`;
};

const out: string[] = [];
const h = (t: string) => out.push(markdown ? `\n### ${t}\n` : `\n${t}:`);
const item = (t: string) => out.push(markdown ? `- ${t}` : `  ${t}`);
out.push(markdown ? `## Local roster check, ${today}` : `local roster check, ${today}: ${total} bodies`);
out.push(`${stale.length} stale, ${upcoming.length} with an election or seating in the next 60 days, ${problems.length} problems.`);
if (stale.length) { h('Stale: refresh these'); stale.forEach((r) => item(line(r))); }
if (upcoming.length) { h('Coming up'); upcoming.forEach((r) => item(line(r))); }
if (problems.length) { h('Problems'); problems.forEach(item); }
if (markdown) out.push('\nHow to refresh a body: docs/local-rosters.md');
console.log(out.join('\n'));
process.exit(stale.length || problems.length ? 1 : 0);
