/**
 * Rename the nine weigh-in slugs and flag four issues as bill-specific.
 *
 *   cd /Users/jaredbusker/constituent && npx tsx /Users/jaredbusker/constituent-weighin/scripts/rename-weigh-in-slugs-2026-12-03.ts [--apply]
 *
 * Dry run by default. Env is read from the current directory's .env.local.
 * Idempotent: a pair already renamed is reported as done and left alone.
 * The old slugs keep working through src/lib/campaign-slug-redirects.ts, which
 * redirects only once the new slug exists.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const req = createRequire(path.join(process.cwd(), 'noop.js'));
const dotenv = req('dotenv');
const { createClient } = req('@supabase/supabase-js');

dotenv.config({ path: path.join(process.cwd(), '.env.local') });

const BACKUP_DIR = '/Users/jaredbusker/constituent/backups';
const apply = process.argv.slice(2).includes('--apply');

const RENAMES: [string, string][] = [
  ['ban-congressional-stock-trading-8h4n6c', 'congressional-stock-trading-ban'],
  ['demand-a-vote-on-tariffs-7p3q8w', 'congress-approve-new-tariffs'],
  ['end-the-shutdown-cycle-pass-a-real-budget', 'automatic-funding-to-prevent-shutdowns'],
  ['humane-immigration-reform', 'dignity-act-immigration-reform'],
  ['no-data-centers-w7bwco', 'data-center-grid-costs'],
  ['pass-the-child-care-for-working-families-act-oz6pan', 'child-care-for-working-families-act'],
  ['protect-fed-independence', 'federal-reserve-gao-audit'],
  ['protect-healthcare-restore-aca-subsidies', 'enhanced-aca-subsidies-extension'],
  ['real-guardrails-for-ai-9k2m4x', 'federal-preemption-of-state-ai-laws'],
];
// Slugs as they will read after the renames.
const BILL_SPECIFIC = [
  'dignity-act-immigration-reform',
  'keep-social-security-solvent-ss3k7n',
  'child-care-for-working-families-act',
  'federal-reserve-gao-audit',
];

type Row = Record<string, unknown> & { id: string; slug: string };
const COLS = 'id, slug, is_official, is_bill_specific, bill_congress, bill_type, bill_number, updated_at';

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env in .env.local');
  const db = createClient(url, key, { auth: { persistSession: false } });

  const get = async (slug: string): Promise<Row | null> => {
    const { data, error } = await db.from('campaigns').select(COLS).eq('slug', slug).maybeSingle();
    if (error) throw new Error(`lookup ${slug}: ${error.message}`);
    return (data as Row) ?? null;
  };

  const renames: { from: string; to: string; row: Row }[] = [];
  const done: string[] = [];
  const problems: string[] = [];

  for (const [from, to] of RENAMES) {
    const [oldRow, newRow] = [await get(from), await get(to)];
    if (!oldRow && newRow) { done.push(`${from} -> ${to}`); continue; }
    if (!oldRow) { problems.push(`${from}: old slug not found`); continue; }
    if (!oldRow.is_official) { problems.push(`${from}: row is not official`); continue; }
    if (newRow) { problems.push(`${from}: new slug ${to} is already taken`); continue; }
    renames.push({ from, to, row: oldRow });
  }

  const flags: { slug: string; row: Row }[] = [];
  const flagDone: string[] = [];
  const flagSkipped: string[] = [];
  for (const slug of BILL_SPECIFIC) {
    // After a pending rename the row still has its old slug.
    const pending = renames.find((r) => r.to === slug);
    const row = pending ? pending.row : await get(slug);
    if (!row) { flagSkipped.push(`${slug}: not found`); continue; }
    if (row.is_bill_specific === true) { flagDone.push(slug); continue; }
    if (!row.bill_congress || !row.bill_type || !row.bill_number) {
      flagSkipped.push(`${slug}: missing bill_congress/bill_type/bill_number`);
      continue;
    }
    flags.push({ slug, row });
  }

  console.log(apply ? 'APPLY' : 'DRY RUN');
  console.log(`Renames to do: ${renames.length}`);
  renames.forEach((r) => console.log(`  ${r.from} -> ${r.to}`));
  console.log(`Renames already done: ${done.length}`);
  done.forEach((d) => console.log(`  ${d}`));
  console.log(`Rename problems: ${problems.length}`);
  problems.forEach((p) => console.log(`  ${p}`));
  console.log(`is_bill_specific to set: ${flags.length}`);
  flags.forEach((f) => console.log(`  ${f.slug}`));
  console.log(`is_bill_specific already true: ${flagDone.length}`);
  flagDone.forEach((f) => console.log(`  ${f}`));
  console.log(`is_bill_specific skipped: ${flagSkipped.length}`);
  flagSkipped.forEach((f) => console.log(`  ${f}`));

  if (!apply) { console.log('\nNothing written. Re-run with --apply.'); return; }
  if (problems.length) { console.log('\nResolve the problems above before applying.'); process.exitCode = 1; return; }

  const affected = new Map<string, Row>();
  renames.forEach((r) => affected.set(r.row.id, r.row));
  flags.forEach((f) => affected.set(f.row.id, f.row));
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const backupPath = path.join(BACKUP_DIR, 'weigh-in-slug-rename-2026-12-03-pre-apply.json');
  if (!fs.existsSync(backupPath)) fs.writeFileSync(backupPath, JSON.stringify([...affected.values()], null, 2));
  else console.log(`Backup already exists, keeping: ${backupPath}`);

  const now = () => new Date().toISOString();
  let failures = 0;
  for (const r of renames) {
    const { error } = await db.from('campaigns').update({ slug: r.to, updated_at: now() }).eq('id', r.row.id).eq('slug', r.from);
    const check = error ? null : await get(r.to);
    const ok = !!check && check.id === r.row.id;
    console.log(`${ok ? 'ok  ' : 'FAIL'} rename ${r.from} -> ${r.to}${error ? ` (${error.message})` : ''}`);
    if (!ok) failures++;
  }
  for (const f of flags) {
    const { error } = await db.from('campaigns').update({ is_bill_specific: true, updated_at: now() }).eq('id', f.row.id);
    const { data } = await db.from('campaigns').select('is_bill_specific').eq('id', f.row.id).single();
    const ok = !error && data?.is_bill_specific === true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} is_bill_specific ${f.slug}${error ? ` (${error.message})` : ''}`);
    if (!ok) failures++;
  }
  if (failures) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
