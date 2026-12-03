/**
 * Compare the organization counts before and after "one source, one definition
 * of a letter sent". STRICTLY READ-ONLY: it only calls .select() through the
 * admin client. No insert, update, delete or rpc anywhere in this file.
 *
 * It prints counts only. No names, emails, addresses or letter text. The only
 * name printed is the organization's, on its totals line.
 *
 * Usage: npx tsx scripts/compare-org-counts.ts
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (read from .env.local).
 *
 * Columns per top-level campaign (steps rolled in):
 *   slug | letters OLD -> NEW | people OLD -> NEW | NEW breakdown
 * NEW breakdown: delivered, in flight, own email, calls, copy/form, failed,
 * drafts excluded, operator/test rows excluded.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import { createAdminClient } from '../src/lib/supabase';
import {
  classifyMessage,
  countableRows,
  distinctPeople,
  MESSAGE_COLUMNS,
  summarizeRows,
  type CountedRow,
  type MessageRow,
} from '../src/lib/campaign-counts';
import { isOperatorOrTestSender } from '../src/lib/trends-filters';
import { fetchAllRows } from '../src/lib/paged';

/**
 * OLD logic, reproduced from origin/main before this change
 * (src/lib/campaign-counts.ts):
 *   letters = rows whose delivery_status is null or not in OLD_NOT_SENT
 *   people  = distinct participant_email in campaign_actions, plus one for
 *             every row with no email (distinctPeople)
 */
const OLD_NOT_SENT = new Set([
  'drafted', 'initiated',
  'cwc_failed', 'cwc_refused', 'cwc_blocked',
  'webform_failed', 'webform_blocked', 'webform_skipped',
  'cwc_skipped',
]);
const oldIsSent = (status: string | null | undefined) => !OLD_NOT_SENT.has((status ?? '').trim());
const DRAFTS = new Set(['drafted', 'initiated']);

type Camp = {
  id: string;
  slug: string;
  parent_campaign_id: string | null;
  creator_id: string | null;
  org_user_id: string | null;
};

async function all<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  what: string,
): Promise<T[]> {
  const rows = await fetchAllRows<T>(build);
  if (!rows) throw new Error(`Could not read ${what}`);
  return rows;
}

async function main() {
  const db = createAdminClient();

  const campaigns = await all<Camp>(
    (from, to) =>
      db.from('campaigns').select('id, slug, parent_campaign_id, creator_id, org_user_id').order('id').range(from, to),
    'campaigns',
  );
  const real = campaigns.filter((c) => !(c.slug ?? '').startsWith('demo-') && (c.org_user_id ?? c.creator_id));
  const realIds = new Set(real.map((c) => c.id));
  const topLevel = real.filter((c) => !c.parent_campaign_id || !realIds.has(c.parent_campaign_id));
  const childrenOf = new Map<string, string[]>();
  for (const c of real) {
    if (c.parent_campaign_id) {
      const list = childrenOf.get(c.parent_campaign_id) ?? [];
      list.push(c.id);
      childrenOf.set(c.parent_campaign_id, list);
    }
  }

  const owners = [...new Set(real.map((c) => (c.org_user_id ?? c.creator_id) as string))];
  const profiles = await all<{ user_id: string; org_name: string | null }>(
    (from, to) => db.from('profiles').select('user_id, org_name').in('user_id', owners).order('user_id').range(from, to),
    'profiles',
  );
  const orgName = new Map(profiles.map((p) => [p.user_id, p.org_name || '(no name)']));

  const allIds = real.map((c) => c.id);
  // Read in slices so a long IN list stays a valid URL.
  const messages: MessageRow[] = [];
  const actions: Array<{ campaign_id: string; participant_email: string | null }> = [];
  for (let i = 0; i < allIds.length; i += 100) {
    const slice = allIds.slice(i, i + 100);
    messages.push(
      ...(await all<MessageRow>(
        (from, to) => db.from('messages').select(MESSAGE_COLUMNS).in('campaign_id', slice).order('id').range(from, to),
        'messages',
      )),
    );
    actions.push(
      ...(await all<{ campaign_id: string; participant_email: string | null }>(
        (from, to) =>
          db.from('campaign_actions').select('campaign_id, participant_email').in('campaign_id', slice).order('id').range(from, to),
        'campaign_actions',
      )),
    );
  }
  const msgsBy = new Map<string, MessageRow[]>();
  for (const m of messages) msgsBy.set(m.campaign_id, [...(msgsBy.get(m.campaign_id) ?? []), m]);
  const actsBy = new Map<string, string | null[]>();
  for (const a of actions) actsBy.set(a.campaign_id, [...(actsBy.get(a.campaign_id) ?? []), a.participant_email] as never);

  const links = real.map((c) => ({ id: c.id, slug: c.slug, parent_campaign_id: c.parent_campaign_id }));
  const byOrg = new Map<string, Camp[]>();
  for (const c of topLevel) {
    const o = (c.org_user_id ?? c.creator_id) as string;
    byOrg.set(o, [...(byOrg.get(o) ?? []), c]);
  }

  const unknownValues = new Map<string, number>();
  console.log('slug | letters OLD -> NEW | people OLD -> NEW | NEW: delivered, in flight, own email, calls, copy/form, failed | excluded: drafts, operator/test');
  for (const [org, camps] of byOrg) {
    let oldLetters = 0;
    let newLetters = 0;
    const orgRows: CountedRow[] = [];
    const orgOldEmails: Array<string | null> = [];
    for (const c of camps.sort((a, b) => a.slug.localeCompare(b.slug))) {
      const ids = [c.id, ...(childrenOf.get(c.id) ?? [])];
      const raw = ids.flatMap((id) => msgsBy.get(id) ?? []);
      const emails = ids.flatMap((id) => (actsBy.get(id) ?? []) as Array<string | null>);
      const counted = countableRows(raw, links);
      const s = summarizeRows(counted);
      const oldLettersHere = raw.filter((m) => oldIsSent(m.delivery_status)).length;
      const oldPeopleHere = distinctPeople(emails);
      let drafts = 0;
      let operator = 0;
      const demoIds = new Set<string>();
      for (const m of raw) {
        const bucket = classifyMessage(m.delivery_status, m.delivery_method);
        if (!bucket) {
          const st = (m.delivery_status ?? '').trim();
          if (DRAFTS.has(st)) drafts++;
          else {
            const key = `status=${st || '(empty)'} method=${(m.delivery_method ?? '').trim() || '(empty)'}`;
            unknownValues.set(key, (unknownValues.get(key) ?? 0) + 1);
          }
        } else if (!demoIds.has(m.campaign_id) && isOperatorOrTestSender(m)) operator++;
      }
      console.log(
        `${c.slug} | ${oldLettersHere} -> ${s.messages} | ${oldPeopleHere} -> ${s.participants} | ` +
          `${s.delivered}, ${s.inFlight}, ${s.selfSent}, ${s.calls}, ${s.copiedOrFormOpened}, ${s.notDelivered} | ${drafts}, ${operator}`,
      );
      oldLetters += oldLettersHere;
      newLetters += s.messages;
      orgRows.push(...counted);
      orgOldEmails.push(...emails);
    }
    const t = summarizeRows(orgRows);
    console.log(
      `TOTAL ${orgName.get(org) ?? '(unknown org)'} | letters ${oldLetters} -> ${newLetters} | ` +
        `people ${distinctPeople(orgOldEmails)} -> ${t.participants}`,
    );
  }

  console.log('\nRows counted nowhere because the status is not one this code knows (count by distinct value):');
  if (unknownValues.size === 0) console.log('  none');
  for (const [k, v] of [...unknownValues.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
