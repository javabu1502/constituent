/**
 * Apply the pre-reviewed 2026-12-02 weigh-in text corrections.
 *
 *   cd /Users/jaredbusker/constituent && npx tsx <this file> [--apply] [--dir <patch dir>]
 *
 * Dry run by default. Env is read from the current directory's .env.local.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Resolve packages from the cwd (the constituent repo), since this file lives in a worktree without node_modules.
const req = createRequire(path.join(process.cwd(), 'noop.js'));
const dotenv = req('dotenv');
const { createClient } = req('@supabase/supabase-js');

dotenv.config({ path: path.join(process.cwd(), '.env.local') });

const SCRATCH = '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/weighin';
const BACKUP_DIR = '/Users/jaredbusker/constituent/backups';
const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const dirIdx = argv.indexOf('--dir');
const DIR = dirIdx >= 0 ? argv[dirIdx + 1] : path.join(__dirname, 'data/weigh-in-corrections-2026-12-02');

const ALLOWED = new Set([
  'headline', 'description', 'case_for', 'case_against', 'source_for_label', 'source_for_url',
  'source_against_label', 'source_against_url', 'issue_area', 'target_level', 'bill_level', 'bill_state',
  'bill_ref', 'bill_title', 'bill_url', 'bill_congress', 'bill_type', 'bill_number', 'is_bill_specific',
  'message_template', 'ask',
]);
const OUTCOMES = new Set(['passed', 'failed', 'died_committee', 'vetoed', 'withdrawn']);
const INT_COLS = ['bill_number', 'bill_congress'];

// Overrides: the Nevada ballot-question figures could not be confirmed from the
// Nevada Secretary of State directly, so the note is hard-coded to the wording
// the owner approved rather than whatever the patch file says.
const OVERRIDES: Record<string, { outcome_note: string }> = {
  'nevada-question-6-abortion-rights': {
    outcome_note: 'Nevada voters approved Question 6 on November 3, 2026. It was the second of two required approvals for the constitutional amendment.',
  },
  'nevada-question-7-voter-id': {
    outcome_note: 'Nevada voters approved Question 7 on November 3, 2026. It was the second of two required approvals for the constitutional amendment.',
  },
};

interface Entry { slug: string; action: 'close' | 'update'; set?: Record<string, unknown>; outcome?: string | null; outcome_note?: string | null; rename_slug?: string | null }
type Cols = Record<string, unknown>;
interface Plan { slug: string; action: string; id?: string; cols: Cols; before: Cols; row: Cols }
interface LogEntry { slug: string; id?: string; written: Cols; at: string }

const short = (v: unknown) => {
  const s = v === null || v === undefined ? 'null' : String(v);
  return `${JSON.stringify(s.length > 90 ? s.slice(0, 90) + '…' : s)} (${s.length})`;
};

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required (.env.local in cwd).');
  const db = createClient(url, key, { auth: { persistSession: false } });

  const entries: Entry[] = [];
  for (const f of ['patches-part1.json', 'patches-part2.json', 'patches-part3.json']) {
    entries.push(...JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
  }

  const rejected: string[] = [];
  const skipped: string[] = [];
  const alreadyClosed: string[] = [];
  const deferredBill: string[] = [];
  const deferredRename: string[] = [];
  const warnings: string[] = [];
  const plans: Plan[] = [];
  let updates = 0, closes = 0;

  for (const e of entries) {
    const slug = e.slug;
    const reject = (why: string) => rejected.push(`${slug}: ${why}`);
    if (!slug || (e.action !== 'close' && e.action !== 'update')) { reject(`bad slug/action (${e.action})`); continue; }
    const set: Cols = { ...(e.set ?? {}) };
    const bad = Object.keys(set).filter((k) => !ALLOWED.has(k));
    if (bad.length) { reject(`disallowed column(s): ${bad.join(', ')}`); continue; }

    if (e.rename_slug) deferredRename.push(`${slug} -> ${e.rename_slug}`);
    if (set.is_bill_specific === true) { delete set.is_bill_specific; deferredBill.push(slug); }

    let err = '';
    for (const k of INT_COLS) {
      if (k in set && set[k] !== null && set[k] !== '') {
        const n = Number(set[k]);
        if (!Number.isInteger(n)) err = `${k} not an integer: ${set[k]}`;
        else set[k] = n;
      } else if (k in set) set[k] = null;
    }
    for (const k of Object.keys(set)) {
      if (k.startsWith('source_') && set[k] === '') set[k] = null;
    }
    const cols: Cols = { ...set };

    if (e.action === 'close') {
      const ov = OVERRIDES[slug];
      const note = ov ? ov.outcome_note : e.outcome_note;
      if (!e.outcome || !OUTCOMES.has(e.outcome)) err = err || `invalid outcome ${e.outcome}`;
      if (!note || !String(note).trim()) err = err || 'empty outcome_note';
      cols.status = 'paused';
      cols.outcome = e.outcome;
      cols.outcome_note = note;
    }
    for (const [k, v] of Object.entries(cols)) {
      if (typeof v === 'string' && v.includes('—')) err = err || `em dash in ${k}`;
    }
    if (err) { reject(err); continue; }

    const { data: row, error } = await db.from('campaigns').select('*').eq('slug', slug).eq('is_official', true).maybeSingle();
    if (error) throw new Error(`lookup ${slug}: ${error.message}`);
    if (!row) { skipped.push(`${slug}: not found (official)`); continue; }
    if (row.status !== 'active') {
      if (e.action === 'close' && row.status === 'paused' && row.outcome_note === cols.outcome_note) alreadyClosed.push(slug);
      else skipped.push(`${slug}: status is ${row.status}`);
      continue;
    }
    const keep = Object.keys(cols);
    const before: Cols = {};
    for (const k of keep) before[k] = row[k] ?? null;

    // Sanity checks for the report
    if ('headline' in cols && !String(cols.headline).trim().endsWith('?')) warnings.push(`${slug}: headline not a question`);
    for (const k of ['source_for_url', 'source_against_url', 'bill_url']) {
      if (cols[k] && !/^https?:\/\//.test(String(cols[k]))) warnings.push(`${slug}: ${k} not http(s): ${cols[k]}`);
    }
    if ('description' in cols && String(cols.description ?? '').length < 40) warnings.push(`${slug}: description under 40 chars`);
    for (const k of INT_COLS) if (k in cols && typeof before[k] === 'string') warnings.push(`${slug}: ${k} column currently holds string; check column type`);

    // Skip no-op columns
    const changed: Cols = {};
    for (const [k, v] of Object.entries(cols)) if (String(before[k] ?? null) !== String(v ?? null) || (before[k] === null) !== (v === null)) changed[k] = v;
    plans.push({ slug, action: e.action, id: row.id, cols: changed, before, row });
    if (e.action === 'close') closes++; else updates++;
  }

  console.log(`Mode: ${apply ? 'APPLY' : 'DRY RUN'}   dir: ${DIR}\n`);
  for (const p of plans) {
    console.log(`${p.slug}  [${p.action}]`);
    const keys = Object.keys(p.cols);
    if (!keys.length) console.log('  (no changes)');
    for (const k of keys) console.log(`  ${k}: ${short(p.before[k])} -> ${short(p.cols[k])}`);
  }

  console.log('\n--- Totals ---');
  console.log(`entries: ${entries.length}`);
  console.log(`updates: ${updates}`);
  console.log(`closes: ${closes}`);
  console.log(`rejected: ${rejected.length}`);
  console.log(`deferred (bill card): ${deferredBill.length}`);
  console.log(`deferred (slug rename): ${deferredRename.length}`);
  console.log(`skipped (missing/inactive): ${skipped.length}`);
  console.log(`already closed: ${alreadyClosed.length}`);
  const list = (t: string, a: string[]) => { if (a.length) { console.log(`\n${t}:`); a.forEach((x) => console.log('  ' + x)); } };
  list('rejected', rejected);
  list('skipped', skipped);
  list('already closed', alreadyClosed);
  list('deferred: bill card', deferredBill);
  list('deferred: slug rename', deferredRename);
  list('warnings', warnings);

  fs.mkdirSync(SCRATCH, { recursive: true });
  const report = plans.map((p) => ({ slug: p.slug, action: p.action, changes: Object.fromEntries(Object.keys(p.cols).map((k) => [k, { before: p.before[k], after: p.cols[k] }])) }));
  fs.writeFileSync(path.join(SCRATCH, 'dry-run.json'), JSON.stringify({ rejected, skipped, alreadyClosed, deferredBill, deferredRename, warnings, plans: report }, null, 2));
  console.log(`\nFull before/after: ${path.join(SCRATCH, 'dry-run.json')}`);

  if (!apply) { console.log('\nDry run only. Re-run with --apply to write.'); return; }

  // ---- APPLY ----
  const todo = plans.filter((p) => Object.keys(p.cols).length);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const backupPath = path.join(BACKUP_DIR, 'weigh-in-corrections-2026-12-02-pre-apply.json');
  if (!fs.existsSync(backupPath)) {
    fs.writeFileSync(backupPath, JSON.stringify(plans.map((p) => p.row), null, 2));
  } else console.log(`Backup already exists, keeping: ${backupPath}`);
  const log: LogEntry[] = [];
  for (const p of todo) {
    const { data, error } = await db.from('campaigns').update({ ...p.cols, updated_at: new Date().toISOString() }).eq('id', p.id!).eq('status', 'active').select('id');
    if (error) { console.error(`STOP: ${p.slug}: ${error.message}`); break; }
    if (!data?.length) { console.error(`STOP: ${p.slug}: no row updated (no longer active?)`); break; }
    log.push({ slug: p.slug, id: p.id, written: p.cols, at: new Date().toISOString() });
    console.log(`wrote ${p.slug}`);
  }
  let mismatches = 0;
  for (const l of log) {
    const { data } = await db.from('campaigns').select('*').eq('id', l.id).single();
    for (const [k, v] of Object.entries(l.written)) {
      if (String((data as Cols | null)?.[k] ?? null) !== String(v ?? null)) { mismatches++; console.error(`MISMATCH ${l.slug}.${k}`); }
    }
  }
  fs.writeFileSync(path.join(BACKUP_DIR, 'weigh-in-corrections-2026-12-02-applied-log.json'), JSON.stringify({ log, rejected, deferredBill, deferredRename, mismatches }, null, 2));
  console.log(`\nApplied ${log.length}/${todo.length}; mismatches: ${mismatches}`);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
