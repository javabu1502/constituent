/**
 * Live routing evaluation over src/lib/__tests__/routing/fixtures.json.
 *
 *   npx tsx scripts/eval/routing-live.ts --router=old            (no model calls)
 *   npx tsx scripts/eval/routing-live.ts --router=new --max-calls=260 --budget-file=/path/calls.json --out=/path/new.json
 *
 * "old" is the router the contact flow used before the routing module:
 * chooseRecipientLevels over the issue, category and ask, then
 * chooseLocalOfficials on a stub roster. "new" is decideRouting with the real
 * model. Every request to api.anthropic.com is counted in --budget-file, shared
 * across runs, and the script stops before passing --max-calls in total.
 * Needs ANTHROPIC_API_KEY (read from .env.local; never printed).
 */
import * as fs from 'fs';
import { createHash } from 'crypto';

for (const line of fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8').split('\n') : []) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';

import { chooseRecipientLevels } from '../../src/lib/issue-jurisdiction';
import { chooseLocalOfficials, localBodyKind } from '../../src/lib/local-routing';
import { decideRouting } from '../../src/lib/routing';
import { anthropicRoutingModel } from '../../src/lib/routing/model';
import type { ModelFn } from '../../src/lib/routing/types';
import { scoreAll, type Fixture, type Outcome } from '../../src/lib/__tests__/routing/scorer';
import fixtures from '../../src/lib/__tests__/routing/fixtures.json';

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const router = arg('router') ?? 'new';
const maxCalls = Number(arg('max-calls') ?? 0);
const budgetFile = arg('budget-file');
const out = arg('out');
const only = arg('only')?.split(',');
// Identical requests are answered from this file instead of the API, so a re-score or a resumed run costs nothing.
const cacheFile = arg('cache-file');
const cache: Record<string, { text: string; stopReason: string | null }> = cacheFile && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};

function used(): number {
  return budgetFile && fs.existsSync(budgetFile) ? JSON.parse(fs.readFileSync(budgetFile, 'utf8')).calls : 0;
}
function bump() {
  if (!budgetFile) return;
  const n = used() + 1;
  if (maxCalls && n > maxCalls) throw new Error(`call budget ${maxCalls} reached`);
  fs.writeFileSync(budgetFile, JSON.stringify({ calls: n }));
}

const STUB = [
  { level: 'local', office: 'Reno City Council, Ward 1', title: 'Council Member' },
  { level: 'local', office: 'Washoe County Commission, District 5', title: 'Commissioner' },
  { level: 'local', office: 'Washoe County School District Board of Trustees, District A', title: 'Trustee' },
] as never[];
const KIND = { school_district: 'school', city: 'city', county: 'county', other: 'other' } as const;

function oldRouter(f: Fixture): Outcome {
  const issue = f.issue ?? f.text;
  const levels = chooseRecipientLevels({ issue, issueCategory: f.category, ask: f.ask });
  const text = `${issue} ${f.category} ${f.ask ?? ''}`;
  const localBodies = levels.includes('local') ? [...new Set(chooseLocalOfficials(STUB, text).map((o) => KIND[localBodyKind(o)]))].filter((k) => k !== 'other') : [];
  return { status: 'routed', levels, localBodies, chamber: null, needsConfirmation: false, calls: 0, source: 'old' };
}

async function main() {
  const list = (fixtures as unknown as Fixture[]).filter((f) => !only || only.includes(f.id));
  const outcomes: Record<string, Outcome> = {};
  const detail: Record<string, unknown> = {};
  let i = 0;
  const work = async () => {
    for (;;) {
      const f = list[i++];
      if (!f) return;
      if (router === 'old') {
        outcomes[f.id] = oldRouter(f);
        continue;
      }
      let calls = 0;
      const counted: ModelFn = async (req) => {
        calls++;
        const key = createHash('sha1').update(`${req.system}\0${req.user}\0${req.maxTokens}`).digest('hex');
        if (cache[key]) return cache[key];
        bump();
        const r = await anthropicRoutingModel(req);
        cache[key] = r;
        if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(cache));
        return r;
      };
      const d = await decideRouting(
        { issue: f.issue ?? f.text, ask: f.ask, category: f.category, state: f.userState, city: f.city ?? undefined, county: f.county ?? undefined, localBodies: ['city', 'county', 'school'], lang: /[¿¡áéíóúñ]/i.test(f.text) || /^(los|la|el|mi|necesito|quiero)\b/i.test(f.text) ? 'es' : 'en' },
        counted,
      );
      outcomes[f.id] = {
        status: d.status,
        levels: d.targets.levels,
        localBodies: d.targets.localBodies,
        chamber: d.targets.chamber,
        needsConfirmation: d.needsConfirmation,
        viaBody: d.viaBody,
        calls,
        source: d.source,
        check: d.check,
      };
      detail[f.id] = { bodies: d.bodies, confidence: d.confidence, reason: d.reason };
    }
  };
  await Promise.all(Array.from({ length: router === 'old' ? 1 : 4 }, work));
  const s = scoreAll(list, outcomes);
  console.log(`router=${router} n=${list.length} callsUsedTotal=${used()}`);
  console.table([s.overall]);
  console.table(s.byGroup);
  console.log('FEDERAL SAFETY', JSON.stringify(s.federal));
  console.log({ cannotReachHandled: s.cannotReachHandled, unclearHandled: s.unclearHandled, chamberRight: s.chamberRight, doubleCheck: s.doubleCheck, callsPerLetter: s.callsPerLetter });
  if (out) fs.writeFileSync(out, JSON.stringify({ router, summary: { ...s, rows: undefined }, outcomes, detail, fails: s.rows.filter((r) => !r.j.exact).map((r) => ({ id: r.f.id, text: r.f.text, want: r.f.expect, got: r.o, body: detail[r.f.id] })) }, null, 1));
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
