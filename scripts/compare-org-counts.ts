/**
 * Compare the organization counts before and after "stories and signatures
 * make people". STRICTLY READ-ONLY: it only calls .select() through the admin
 * client (the fetch helpers in src/lib/campaign-counts.ts are selects). No
 * insert, update, delete or rpc anywhere in this file.
 *
 * It prints counts only. No names, emails, addresses or letter text. The only
 * name printed is the organization's, on its totals line.
 *
 * Usage: npx tsx scripts/compare-org-counts.ts
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (read from .env.local).
 *
 * OLD is the logic on main: the counted rows are the letters, calls, copies,
 * form opens and failed rows from `messages` plus the recorded participations
 * in `campaign_actions`, and "people" is the distinct people among them.
 * Stories and signatures were not in it. That is `summarizeRows` over
 * `countableRows` and `participationRows`, which this branch leaves as they
 * were, so OLD here is main's number.
 *
 * NEW is this branch: the same rows plus live stories (status active, not
 * revoked) and signatures not withdrawn, through `buildCountsIndex`. Letters
 * never change. People change when a storyteller or signer is not already
 * counted. A person is matched across sources by email where one is stored.
 *
 * Columns per top-level campaign (its actions rolled in):
 *   slug | people OLD -> NEW | letters OLD -> NEW | stories (rows; stored counter) | signatures
 * Each section ends with one TOTAL line per organization. Real campaigns and
 * demo campaigns (slug starts with demo-) are printed as separate sections.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import { createAdminClient } from '../src/lib/supabase';
import {
  buildCountsIndex,
  countableRows,
  participationRows,
  fetchInitiativeSources,
  summarizeRows,
  type CountedRow,
} from '../src/lib/campaign-counts';
import { fetchAllRows } from '../src/lib/paged';

type Camp = {
  id: string;
  slug: string;
  parent_campaign_id: string | null;
  creator_id: string | null;
  org_user_id: string | null;
  story_count: number | null;
};

async function all<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  what: string,
): Promise<T[]> {
  const rows = await fetchAllRows<T>(build);
  if (!rows) throw new Error(`Could not read ${what}`);
  return rows;
}

async function section(title: string, db: ReturnType<typeof createAdminClient>, scope: Camp[], orgName: Map<string, string>) {
  console.log(`\n=== ${title} ===`);
  console.log('slug | people OLD -> NEW | letters OLD -> NEW | stories (rows; stored counter) | signatures');
  const ids = new Set(scope.map((c) => c.id));
  const topLevel = scope.filter((c) => !c.parent_campaign_id || !ids.has(c.parent_campaign_id));
  const childrenOf = new Map<string, string[]>();
  for (const c of scope) {
    if (c.parent_campaign_id) childrenOf.set(c.parent_campaign_id, [...(childrenOf.get(c.parent_campaign_id) ?? []), c.id]);
  }
  const src = await fetchInitiativeSources(db, scope.map((c) => c.id));
  if (!src) throw new Error('Could not read the rows for this section');
  const links = scope.map((c) => ({ id: c.id, slug: c.slug, parent_campaign_id: c.parent_campaign_id }));
  const index = buildCountsIndex(links, src.rows, src.actions, src.stories, src.signatures);
  // OLD: main's rows only.
  const oldRows = [...countableRows(src.rows, links), ...participationRows(src.actions, links)];
  const oldBy = new Map<string, CountedRow[]>();
  for (const r of oldRows) oldBy.set(r.campaign_id, [...(oldBy.get(r.campaign_id) ?? []), r]);
  const oldFor = (id: string) => summarizeRows([id, ...(childrenOf.get(id) ?? [])].flatMap((x) => oldBy.get(x) ?? []));

  const byOrg = new Map<string, Camp[]>();
  for (const c of topLevel) {
    const o = (c.org_user_id ?? c.creator_id) as string;
    byOrg.set(o, [...(byOrg.get(o) ?? []), c]);
  }
  for (const [org, camps] of byOrg) {
    const orgOldRows: CountedRow[] = [];
    const orgNewRows: CountedRow[] = [];
    let stored = 0;
    for (const c of camps.sort((a, b) => a.slug.localeCompare(b.slug))) {
      const family = [c.id, ...(childrenOf.get(c.id) ?? [])];
      const o = oldFor(c.id);
      const n = index.initiative(c.id);
      const storedHere = scope.filter((x) => family.includes(x.id)).reduce((t, x) => t + (Number(x.story_count) || 0), 0);
      stored += storedHere;
      console.log(`${c.slug} | ${o.participants} -> ${n.participants} | ${o.messages} -> ${n.messages} | ${n.stories}; ${storedHere} | ${n.signatures}`);
      orgOldRows.push(...family.flatMap((x) => oldBy.get(x) ?? []));
      orgNewRows.push(...index.initiativeRows(c.id));
    }
    const o = summarizeRows(orgOldRows);
    const n = summarizeRows(orgNewRows);
    console.log(
      `TOTAL ${orgName.get(org) ?? '(unknown org)'} | people ${o.participants} -> ${n.participants} | ` +
        `letters ${o.messages} -> ${n.messages} | stories ${n.stories}; ${stored} stored | signatures ${n.signatures}`,
    );
  }
}

async function main() {
  const db = createAdminClient();
  const campaigns = await all<Camp>(
    (from, to) =>
      db
        .from('campaigns')
        .select('id, slug, parent_campaign_id, creator_id, org_user_id, story_count')
        .order('id')
        .range(from, to),
    'campaigns',
  );
  const owned = campaigns.filter((c) => c.org_user_id ?? c.creator_id);
  const owners = [...new Set(owned.map((c) => (c.org_user_id ?? c.creator_id) as string))];
  const orgName = new Map<string, string>();
  for (let i = 0; i < owners.length; i += 100) {
    const slice = owners.slice(i, i + 100);
    const profiles = await all<{ user_id: string; org_name: string | null }>(
      (from, to) => db.from('profiles').select('user_id, org_name').in('user_id', slice).order('user_id').range(from, to),
      'profiles',
    );
    for (const p of profiles) orgName.set(p.user_id, p.org_name || '(no name)');
  }
  const isDemo = (c: Camp) => (c.slug ?? '').startsWith('demo-');
  await section('Real organizations (demo campaigns excluded)', db, owned.filter((c) => !isDemo(c)), orgName);
  await section('Demo campaigns (separate)', db, owned.filter(isDemo), orgName);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
