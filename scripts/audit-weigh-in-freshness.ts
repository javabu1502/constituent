/**
 * Are the live weigh-ins still live questions?
 *
 * A weigh-in asks "Should Congress pass X?". Once X becomes law, is vetoed or
 * fails, the question is answered and asking it makes the site look abandoned.
 * Nothing watched for that: the 2026-11-04 audit found two enacted bills still
 * on /issues, one of them public law since July.
 *
 * Reports by default. --apply closes the resolved ones the way the product
 * closes a campaign: status 'paused' with an outcome and the note from
 * Congress itself, never a delete, so every story, consent record and whip
 * position survives.
 *
 *   npx tsx scripts/audit-weigh-in-freshness.ts [--apply] [--fail-on-flagged]
 *
 * Only federal weigh-ins carrying congress/type/number can be checked against
 * Congress.gov. The report also flags, without ever changing anything:
 *
 *   - wording tied to a moment that has passed ("expected", "this fall",
 *     "next week", a named date that was ahead when the page was last edited)
 *   - a bill whose latest action is newer than the page's last edit
 *   - from the day a Congress ends, every pegged bill of that Congress that
 *     was not enacted
 *   - state bills, ballot measures and questions with no bill attached, which
 *     nothing can check automatically. They are listed on every run with
 *     their age, and count as flagged once they have gone
 *     MANUAL_CHECK_MAX_AGE_DAYS without an edit.
 *
 * --apply still closes only the first group: law, vetoed, failed.
 * --fail-on-flagged exits 1 when the report flags anything, which is how the
 * weekly GitHub workflow turns a finding into an email. --apply is refused
 * under CI.
 */
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import {
  MANUAL_CHECK_MAX_AGE_DAYS,
  actionNewerThanPage,
  ageInDays,
  congressEndDate,
  diedWithCongress,
  findDatedPhrasing,
  isPegged,
  lastEdited,
  manualCheckKind,
  type DatedHit,
} from '../src/lib/weigh-in-freshness';

const apply = process.argv.includes('--apply');
const failOnFlagged = process.argv.includes('--fail-on-flagged');
const CONGRESS_KEY = process.env.CONGRESS_API_KEY;

/**
 * Credentials are read when the script runs, not when it loads, so
 * verdictFor() can be imported and tested without a database or an API key.
 */
function connect() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required.');
  if (!process.env.CONGRESS_API_KEY) throw new Error('CONGRESS_API_KEY is required to read bill status.');
  return createClient(url, key, { auth: { persistSession: false } });
}

type Verdict = 'law' | 'vetoed' | 'failed' | 'pending';

/** Read the verdict out of the bill's own latest action. */
export function verdictFor(latestAction: string | null | undefined): Verdict {
  const t = (latestAction ?? '').toLowerCase();
  if (/became public law|became law|signed by president/.test(t)) return 'law';
  if (/vetoed/.test(t)) return 'vetoed';
  // "Failed of passage", "motion to proceed ... not agreed to", "rejected by".
  if (/failed of passage|failed to pass|rejected by|not agreed to/.test(t)) return 'failed';
  return 'pending';
}

/** What a resolved weigh-in records as its outcome. */
const OUTCOME: Record<Exclude<Verdict, 'pending'>, 'passed' | 'failed' | 'vetoed'> = {
  law: 'passed',
  vetoed: 'vetoed',
  failed: 'failed',
};

interface Row {
  slug: string;
  headline: string;
  bill_ref: string | null;
  bill_congress: number | null;
  bill_type: string | null;
  bill_number: string | null;
  bill_level: string | null;
  bill_state: string | null;
  target_level: string | null;
  action_count: number | null;
  description: string | null;
  case_for: string | null;
  case_against: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** The public text of a page, by field, for the dated-wording check. */
const TEXT_FIELDS = ['headline', 'description', 'case_for', 'case_against'] as const;

interface LatestAction {
  /** Text with the date in brackets: what --apply records as the outcome note. */
  note: string | null;
  date: string | null;
}

async function latestActionFor(r: Row): Promise<LatestAction> {
  const url = `https://api.congress.gov/v3/bill/${r.bill_congress}/${r.bill_type}/${r.bill_number}?format=json&api_key=${CONGRESS_KEY}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`congress.gov ${res.status}`);
  const body = (await res.json()) as { bill?: { latestAction?: { text?: string; actionDate?: string } } };
  const la = body.bill?.latestAction;
  return {
    note: la?.text ? `${la.text}${la.actionDate ? ` (${la.actionDate})` : ''}` : null,
    date: la?.actionDate ?? null,
  };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

async function main(): Promise<void> {
  if (apply && (process.env.CI || process.env.GITHUB_ACTIONS)) {
    throw new Error('--apply is not allowed under CI. The scheduled run only reports.');
  }
  const db = connect();
  const today = new Date();
  const { data, error } = await db
    .from('campaigns')
    .select(
      'slug, headline, bill_ref, bill_congress, bill_type, bill_number, bill_level, bill_state, target_level, action_count, description, case_for, case_against, created_at, updated_at'
    )
    .eq('status', 'active')
    .eq('approval_status', 'approved')
    .eq('visibility', 'public')
    .eq('campaign_type', 'advocacy')
    .is('is_official', true);
  if (error) throw new Error(`fetch failed: ${error.message}`);

  const rows = (data ?? []) as Row[];
  const checkable = rows.filter(isPegged);
  const unchecked = rows.filter((r) => !isPegged(r));

  console.log(`${rows.length} live weigh-ins on ${day(today)}; ${checkable.length} checkable against congress.gov.\n`);

  const resolved: { row: Row; verdict: Exclude<Verdict, 'pending'>; note: string }[] = [];
  const moved: { row: Row; note: string; date: string }[] = [];
  const dead: { row: Row; note: string | null }[] = [];
  const unread: { row: Row; why: string }[] = [];
  for (const row of checkable) {
    let action: LatestAction;
    try {
      action = await latestActionFor(row);
    } catch (e) {
      unread.push({ row, why: (e as Error).message });
      continue;
    }
    const v = verdictFor(action.note);
    if (v !== 'pending') {
      resolved.push({ row, verdict: v, note: action.note ?? v });
    } else if (diedWithCongress(row, false, today)) {
      dead.push({ row, note: action.note });
    } else if (action.date && action.note && actionNewerThanPage(action.date, row)) {
      moved.push({ row, note: action.note, date: action.date });
    }
    // congress.gov allows 5,000/hour; this keeps a wide margin.
    await new Promise((r) => setTimeout(r, 120));
  }

  const label = (row: Row) => `${row.bill_ref ?? '(no ref)'}: ${row.headline}`;

  if (resolved.length === 0) {
    console.log('Every checkable weigh-in is still an open question.');
  } else {
    console.log(`${resolved.length} weigh-in${resolved.length === 1 ? '' : 's'} asking a question that has been answered:\n`);
    for (const { row, verdict, note } of resolved) {
      console.log(`  [${verdict.toUpperCase()}] ${label(row)}`);
      console.log(`         ${note}`);
      console.log(`         actions: ${row.action_count ?? 0}  slug: ${row.slug}`);
    }
  }

  if (dead.length) {
    console.log(`\n${dead.length} pegged to a Congress that has ended, and not enacted. These bills are dead:\n`);
    for (const { row, note } of dead) {
      console.log(`  [DEAD] ${label(row)}`);
      console.log(`         ${row.bill_congress}th Congress ended ${day(congressEndDate(Number(row.bill_congress)))}. Last action: ${note ?? 'none recorded'}`);
      console.log(`         slug: ${row.slug}`);
    }
  }

  if (moved.length) {
    console.log(`\n${moved.length} where the bill has moved since the page was last edited:\n`);
    for (const { row, note } of moved) {
      console.log(`  [MOVED] ${label(row)}`);
      console.log(`         ${note}`);
      console.log(`         page last edited ${day(lastEdited(row))}  slug: ${row.slug}`);
    }
  }

  if (unread.length) {
    console.log(`\n${unread.length} whose status could not be read:\n`);
    for (const { row, why } of unread) console.log(`  [UNREAD] ${row.bill_ref ?? row.slug}: ${why}`);
  }

  // (a) Wording tied to a moment that has passed, on every live page.
  const dated: { row: Row; field: string; hit: DatedHit }[] = [];
  for (const row of rows) {
    for (const field of TEXT_FIELDS) {
      for (const hit of findDatedPhrasing(row[field], today, lastEdited(row))) dated.push({ row, field, hit });
    }
  }
  const stale = dated.filter((d) => d.hit.stale);
  const history = dated.filter((d) => !d.hit.stale);
  const stalePages = new Set(stale.map((d) => d.row.slug));
  if (stale.length) {
    console.log(`\n${stalePages.size} page${stalePages.size === 1 ? '' : 's'} with wording that has gone out of date:\n`);
    for (const slug of stalePages) {
      const mine = stale.filter((d) => d.row.slug === slug);
      console.log(`  [DATED] ${mine[0].row.headline}`);
      for (const { field, hit } of mine) console.log(`         ${field}: "${hit.phrase}" (${hit.reason})`);
      console.log(`         slug: ${slug}`);
    }
  }
  if (history.length) {
    console.log(`\n${history.length} time reference${history.length === 1 ? '' : 's'} to confirm by eye (not flagged: a past date on a page edited since, or wording not yet old enough to expire):`);
    for (const { row, field, hit } of history) console.log(`  ${row.slug}  ${field}: "${hit.phrase}" (${hit.reason})`);
  }

  // (b) Nothing checks these. Listed on every run so they are never assumed fine.
  const overdue = unchecked.filter((r) => ageInDays(r, today) > MANUAL_CHECK_MAX_AGE_DAYS);
  if (unchecked.length) {
    console.log(`\n${unchecked.length} that need a manual check (state bills, ballot measures, and questions with no bill attached):\n`);
    for (const r of unchecked) {
      const age = ageInDays(r, today);
      const late = age > MANUAL_CHECK_MAX_AGE_DAYS ? '[OVERDUE] ' : '';
      const where = [manualCheckKind(r), r.bill_state, r.bill_ref].filter(Boolean).join(', ');
      console.log(`  ${late}${where}: ${r.headline.slice(0, 70)}`);
      console.log(`         last edited ${age} day${age === 1 ? '' : 's'} ago  slug: ${r.slug}`);
    }
    console.log(`\n  A page is overdue after ${MANUAL_CHECK_MAX_AGE_DAYS} days without an edit.`);
  }

  const flagged = resolved.length + dead.length + moved.length + unread.length + stalePages.size + overdue.length;
  console.log(
    `\nFlagged: ${flagged} (answered ${resolved.length}, dead ${dead.length}, moved ${moved.length}, unread ${unread.length}, dated wording ${stalePages.size}, manual check overdue ${overdue.length}).`
  );
  if (failOnFlagged && flagged > 0) process.exitCode = 1;

  if (!apply) {
    if (resolved.length) console.log('\nRe-run with --apply to close these. Nothing was changed.');
    return;
  }

  for (const { row, verdict, note } of resolved) {
    const { error: upErr } = await db
      .from('campaigns')
      .update({ status: 'paused', outcome: OUTCOME[verdict], outcome_note: note.replace(/\.$/, '') })
      .eq('slug', row.slug);
    console.log(upErr ? `  FAILED ${row.slug}: ${upErr.message}` : `  closed ${row.slug} (${OUTCOME[verdict]})`);
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
