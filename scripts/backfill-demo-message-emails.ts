/**
 * Give seeded demo letters the address of the seeded participant they belong to.
 *
 * Why: seeded demo `messages` rows have no advocate_email, while the seeded
 * `campaign_actions` rows do. "People who took part" counts a person from both
 * tables by email, so every seeded person counted twice (the demo org read 1,104
 * people instead of about 570).
 *
 * Touches ONLY `messages` rows whose campaign slug starts with `demo-`, and only
 * two kinds: rows whose advocate_email is null or empty, and rows whose non-empty
 * advocate_email matches no participant_email in their initiative (a mismatch,
 * which also doubles a person). Both are set from the matching `campaign_actions`
 * row (see src/lib/demo-email-match.ts for how a match is made).
 *
 * DEFAULT IS A DRY RUN: it reads, prints counts, and writes nothing.
 *   npx tsx scripts/backfill-demo-message-emails.ts
 * `--apply` first writes a JSON backup of the affected row ids and their old
 * values to backups/, then updates those rows.
 *   npx tsx scripts/backfill-demo-message-emails.ts --apply
 *
 * Counts only. No names, addresses or letter text are printed.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import * as fs from 'fs';
import * as path from 'path';
import { createAdminClient } from '../src/lib/supabase';
import {
  ACTION_COLUMNS,
  buildCountsIndex,
  MESSAGE_COLUMNS,
  type ActionRow,
  type MessageRow,
} from '../src/lib/campaign-counts';
import { fetchAllRows, fetchAllRowsIn } from '../src/lib/paged';
import { matchDemoMessageEmails } from '../src/lib/demo-email-match';

const APPLY = process.argv.includes('--apply');

type Camp = { id: string; slug: string; parent_campaign_id: string | null; creator_id: string | null; org_user_id: string | null };

const isEmpty = (v: string | null | undefined) => !(v ?? '').trim();

async function main() {
  const db = createAdminClient();
  console.log(APPLY ? 'MODE: APPLY (writes after a backup)' : 'MODE: DRY RUN (no writes)');

  const demo = await fetchAllRows<Camp>((from, to) =>
    db.from('campaigns').select('id, slug, parent_campaign_id, creator_id, org_user_id').like('slug', 'demo-%').order('id').range(from, to),
  );
  if (!demo) throw new Error('Could not read campaigns');
  const ids = demo.map((c) => c.id);
  const byId = new Map(demo.map((c) => [c.id, c]));
  const rootOf = (id: string) => byId.get(id)?.parent_campaign_id ?? id;

  const [messages, actions] = await Promise.all([
    fetchAllRowsIn<MessageRow>(ids, (slice, from, to) =>
      db.from('messages').select(MESSAGE_COLUMNS).in('campaign_id', slice).order('id').range(from, to)),
    fetchAllRowsIn<ActionRow>(ids, (slice, from, to) =>
      db.from('campaign_actions').select(ACTION_COLUMNS).in('campaign_id', slice).order('id').range(from, to)),
  ]);
  if (!messages || !actions) throw new Error('Could not read messages or participations');

  const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
  // Every address a participation in each initiative carries.
  const actionEmails = new Map<string, Set<string>>();
  for (const a of actions) {
    const e = norm(a.participant_email);
    if (!e) continue;
    const root = rootOf(a.campaign_id);
    actionEmails.set(root, (actionEmails.get(root) ?? new Set<string>()).add(e));
  }
  const isMismatched = (m: MessageRow) => !isEmpty(m.advocate_email) && !(actionEmails.get(rootOf(m.campaign_id))?.has(norm(m.advocate_email)));
  const targets = messages.filter((m) => isEmpty(m.advocate_email) || isMismatched(m));
  const { emailFor } = matchDemoMessageEmails(
    targets.map((m) => ({ id: m.id as string, campaign_id: m.campaign_id, advocate_name: m.advocate_name, advocate_city: m.advocate_city, advocate_state: m.advocate_state, created_at: m.created_at })),
    actions.map((a) => ({ id: a.id as string, campaign_id: a.campaign_id, participant_email: a.participant_email, created_at: a.created_at })),
    rootOf,
  );

  // What people would read after the update, by the new definition.
  const links = demo.map((c) => ({ id: c.id, slug: c.slug, parent_campaign_id: c.parent_campaign_id }));
  const patched = messages.map((m) => (emailFor.has(m.id as string) ? { ...m, advocate_email: emailFor.get(m.id as string)! } : m));
  const before = buildCountsIndex(links, messages, actions);
  const after = buildCountsIndex(links, patched, actions);

  console.log('slug | demo messages to fix: matched, unmatched | of the matched: empty (would fill), mismatched (would realign) | people now -> after');
  for (const c of demo.filter((c) => !c.parent_campaign_id).sort((a, b) => a.slug.localeCompare(b.slug))) {
    const initiative = new Set([c.id, ...demo.filter((d) => d.parent_campaign_id === c.id).map((d) => d.id)]);
    const mine = targets.filter((m) => initiative.has(m.campaign_id));
    const hit = mine.filter((m) => emailFor.has(m.id as string));
    const matched = hit.length;
    const filled = hit.filter((m) => isEmpty(m.advocate_email)).length;
    console.log(`${c.slug} | ${matched}, ${mine.length - matched} | ${filled}, ${matched - filled} | ${before.initiative(c.id).participants} -> ${after.initiative(c.id).participants}`);
  }
  const matchedAll = targets.filter((m) => emailFor.has(m.id as string)).length;
  const filledAll = targets.filter((m) => emailFor.has(m.id as string) && isEmpty(m.advocate_email)).length;
  console.log(`DEMO TOTAL | ${matchedAll}, ${targets.length - matchedAll} | ${filledAll}, ${matchedAll - filledAll} | people ${before.portfolio.participants} -> ${after.portfolio.participants}`);
  console.log(`match rate: ${targets.length ? Math.round((matchedAll / targets.length) * 1000) / 10 : 100}%`);

  if (!APPLY) {
    console.log('\nDry run only. Nothing was written. Re-run with --apply to update.');
    return;
  }

  // Rows that already carry the matched address need no write.
  const rows = targets.filter((m) => emailFor.has(m.id as string) && norm(m.advocate_email) !== emailFor.get(m.id as string));
  fs.mkdirSync('backups', { recursive: true });
  const file = path.join('backups', `demo-message-emails-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(rows.map((m) => ({ id: m.id, advocate_email: m.advocate_email ?? null })), null, 2));
  console.log(`Backup written: ${file} (${rows.length} rows)`);

  let done = 0;
  for (const m of rows) {
    let q = db
      .from('messages')
      .update({ advocate_email: emailFor.get(m.id as string) })
      .eq('id', m.id as string)
      .in('campaign_id', ids); // never leave the demo campaigns
    // Only overwrite what was read: still empty, or still the same old value.
    q = isEmpty(m.advocate_email) ? q.or('advocate_email.is.null,advocate_email.eq.') : q.eq('advocate_email', m.advocate_email as string);
    const { error } = await q;
    if (error) throw new Error(`Update failed after ${done} rows: ${error.message}`);
    done++;
  }
  console.log(`Updated ${done} rows.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
