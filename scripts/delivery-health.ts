/**
 * READ-ONLY delivery health report. Prints counts, statuses, ages and office
 * codes only: never names, emails, addresses or letter text.
 *
 * It performs SELECTs against the database named by .env.local and nothing
 * else: no insert, update, delete, no CWC / Senate / House / web-form / email
 * call, and it never touches the cron or the GitHub workflows.
 *
 * Usage: npx tsx scripts/delivery-health.ts
 *        npx tsx scripts/delivery-health.ts --list-affected   (adds message ids)
 */
import dotenv from 'dotenv';
dotenv.config({ path: process.env.CWC_ENV_FILE ?? '.env.local' });
import { createHash } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { getAllFederalLegislators } from '../src/lib/legislators';
import { resolveOfficeCode } from '../src/lib/cwc/offices';
import { SENT_TO_CONGRESS_STATUSES } from '../src/lib/cwc/message-status';

const LIST = process.argv.includes('--list-affected');
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!);
const NOW = Date.now();
const H = 3600_000;
const hrs = (iso: string | null) => (iso ? Math.round(((NOW - new Date(iso).getTime()) / H) * 10) / 10 : null);
const h16 = (s: string) => createHash('sha256').update(s.trim().toLowerCase()).digest('hex').slice(0, 12);

async function all<T>(table: string, select: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const q = sb.from(table).select(select).range(from, from + 999);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

function tally<T>(rows: T[], key: (r: T) => string): Record<string, number> {
  const t: Record<string, number> = {};
  for (const r of rows) t[key(r)] = (t[key(r)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(t).sort((a, b) => b[1] - a[1]));
}

function errorClass(e: string | null): string {
  if (!e) return '(none)';
  const s = e.toLowerCase();
  if (s.includes('attempts exhausted')) return 'attempts exhausted';
  if (s.includes('verification failed')) return 'address did not verify';
  if (s.includes('http 400')) return 'CWC 400 schema/content';
  if (s.includes('http 401') || s.includes('http 403')) return 'CWC 401/403 key or IP';
  if (s.includes('http 5') || s.includes('endpoint error')) return 'CWC 5xx';
  if (s.includes('environment mismatch')) return 'environment mismatch';
  if (s.includes('not on the active-offices')) return 'office not on CWC list';
  if (s.includes('captcha')) return 'captcha';
  if (s.includes('validation')) return 'form validation';
  if (s.includes('deadline') || s.includes('exceeded')) return 'worker deadline';
  if (s.includes('no_form') || s.includes('no form')) return 'no form found';
  return `other: ${e.slice(0, 0)}unclassified`;
}

interface Msg { id: string; delivery_status: string | null; delivery_method: string | null; legislator_level: string | null; legislator_chamber: string | null; legislator_id: string | null; advocate_email: string | null; created_at: string; campaign_id: string | null }
interface CwcQ { id: number; status: string; office_code: string; environment: string; attempts: number; max_attempts: number; run_after: string | null; lease_expires_at: string | null; last_error: string | null; created_at: string; updated_at: string; message_key: string; mid: string | null; em: string | null }
interface WfQ { id: number; status: string; official_id: string; attempts: number; max_attempts: number; run_after: string | null; lease_expires_at: string | null; last_error: string | null; created_at: string; updated_at: string; message_key: string; mid: string | null; em: string | null }

(async () => {
  const msgs = await all<Msg>('messages', 'id, delivery_status, delivery_method, legislator_level, legislator_chamber, legislator_id, advocate_email, created_at, campaign_id');
  const cq = await all<CwcQ>('cwc_send_queue', 'id, status, office_code, environment, attempts, max_attempts, run_after, lease_expires_at, last_error, created_at, updated_at, message_key, mid:delivery->>messageId, em:delivery->constituent->>email');
  const wq = await all<WfQ>('webform_send_queue', 'id, status, official_id, attempts, max_attempts, run_after, lease_expires_at, last_error, created_at, updated_at, message_key, mid:message->>messageId, em:constituent->>email');

  const d30 = NOW - 30 * 24 * H;
  const recent = msgs.filter((m) => new Date(m.created_at).getTime() >= d30);
  const lvl = (m: Msg) => m.legislator_level ?? 'unknown';
  console.log('== 1. MESSAGES ==');
  console.log('total', msgs.length, '| last 30d', recent.length);
  for (const [label, rows] of [['all time', msgs], ['last 30 days', recent]] as const) {
    for (const level of ['federal', 'state', 'local']) {
      const r = rows.filter((m) => lvl(m) === level);
      console.log(`-- ${label} / ${level} (${r.length}) by status:`, JSON.stringify(tally(r, (m) => m.delivery_status ?? 'null')));
      console.log(`   by method:`, JSON.stringify(tally(r, (m) => m.delivery_method ?? 'null')));
    }
  }

  console.log('\n== 2. QUEUES ==');
  const cqProd = cq.filter((r) => r.environment === 'production');
  console.log('cwc_send_queue rows', cq.length, '(production', cqProd.length + ')', 'by status:', JSON.stringify(tally(cq, (r) => `${r.environment}:${r.status}`)));
  console.log('webform_send_queue rows', wq.length, 'by status:', JSON.stringify(tally(wq, (r) => r.status)));
  const LEASE_GRACE = 0;
  for (const [name, rows] of [['cwc', cq], ['webform', wq]] as const) {
    for (const st of ['queued', 'leased', 'held']) {
      const r = (rows as Array<CwcQ | WfQ>).filter((x) => x.status === st);
      if (!r.length) continue;
      const oldest = Math.max(...r.map((x) => hrs(x.created_at) ?? 0));
      const oldestUpd = Math.max(...r.map((x) => hrs(x.updated_at) ?? 0));
      console.log(`${name} ${st}: ${r.length}, oldest created ${oldest}h, oldest untouched ${oldestUpd}h`);
    }
    const pastDue = (rows as Array<CwcQ | WfQ>).filter((x) => x.status === 'queued' && x.run_after && NOW - new Date(x.run_after).getTime() > H);
    const expired = (rows as Array<CwcQ | WfQ>).filter((x) => x.status === 'leased' && x.lease_expires_at && new Date(x.lease_expires_at).getTime() < NOW - LEASE_GRACE);
    console.log(`${name}: queued with run_after >1h past: ${pastDue.length} (oldest ${pastDue.length ? Math.max(...pastDue.map((x) => hrs(x.run_after) ?? 0)) : 0}h); leased with expired lease: ${expired.length}`);
    console.log(`${name} attempts distribution:`, JSON.stringify(tally(rows as Array<CwcQ | WfQ>, (x) => String(x.attempts))));
    const term = (rows as Array<CwcQ | WfQ>).filter((x) => ['failed', 'refused', 'routed'].includes(x.status));
    console.log(`${name} terminal failure rows by status+class:`, JSON.stringify(tally(term, (x) => `${x.status} / ${errorClass(x.last_error)}`)));
    if (name === 'cwc') console.log('   failed/refused/routed by office:', JSON.stringify(tally(term as CwcQ[], (x) => `${x.status}:${x.office_code}`)));
  }
  const lastCwcTouch = cqProd.length ? Math.min(...cqProd.map((r) => hrs(r.updated_at) ?? 9e9)) : null;
  const lastWfTouch = wq.length ? Math.min(...wq.map((r) => hrs(r.updated_at) ?? 9e9)) : null;
  console.log('most recent cwc queue row update (h ago):', lastCwcTouch, '| webform:', lastWfTouch);
  const sentCwc = cqProd.filter((r) => r.status === 'sent');
  console.log('most recent cwc "sent" (h ago):', sentCwc.length ? Math.min(...sentCwc.map((r) => hrs(r.updated_at) ?? 9e9)) : null);
  const sentWf = wq.filter((r) => r.status === 'sent');
  console.log('most recent webform "sent" (h ago):', sentWf.length ? Math.min(...sentWf.map((r) => hrs(r.updated_at) ?? 9e9)) : null);

  console.log('\n== 3. MISMATCHES ==');
  const byId = new Map(msgs.map((m) => [m.id, m]));
  const deliveredStatus = new Set(['cwc_delivered', 'webform_delivered']);
  const msgIdsWithSent = new Set<string>();
  for (const r of cqProd) if (r.status === 'sent' && r.mid) msgIdsWithSent.add(r.mid);
  for (const r of wq) if (r.status === 'sent' && r.mid) msgIdsWithSent.add(r.mid);
  const aff: Record<string, string[]> = {};
  const add = (k: string, id: string) => (aff[k] ??= []).push(id);

  for (const m of msgs) if (deliveredStatus.has(m.delivery_status ?? '') && !msgIdsWithSent.has(m.id)) add('A. delivered message with no successful queue row (by messageId)', m.id);
  for (const r of [...cqProd.filter((x) => x.status === 'sent'), ...wq.filter((x) => x.status === 'sent')]) {
    if (!r.mid) { add('B0. sent queue row carries no messageId (cannot be matched)', String(r.id)); continue; }
    const m = byId.get(r.mid);
    if (!m) add('B1. sent queue row whose message id is not in messages', String(r.id));
    else if (!deliveredStatus.has(m.delivery_status ?? '')) add(`B2. sent queue row, message status is ${m.delivery_status}`, m.id);
  }
  const NONTERM = new Set(['cwc_submitted', 'webform_submitted', 'cwc_queued', 'webform_queued', 'initiated', 'pending_review']);
  for (const m of msgs) if (NONTERM.has(m.delivery_status ?? '') && NOW - new Date(m.created_at).getTime() > 24 * H) add(`C. platform-status ${m.delivery_status} older than 24h`, m.id);
  for (const m of msgs) if ((m.delivery_status === 'cwc_held' || m.delivery_status === 'webform_held') && NOW - new Date(m.created_at).getTime() > 24 * H) add(`C2. held older than 24h (${m.delivery_status})`, m.id);
  const queued = new Set<string>();
  for (const r of cq) if (r.mid) queued.add(r.mid);
  for (const r of wq) if (r.mid) queued.add(r.mid);
  for (const m of msgs) {
    if (m.legislator_level === 'federal' && (m.delivery_status ?? '').match(/^(cwc|webform)_/) && !queued.has(m.id)) add(`D. federal ${m.delivery_status} with no queue row by id`, m.id);
  }
  // Messages that say routed-like or stuck by queue status
  for (const r of cq) if (r.status === 'routed' && r.mid) add(`R. cwc queue row routed; message status ${byId.get(r.mid)?.delivery_status}`, r.mid);

  // Duplicates: same sender, same office, same day, delivered/in-flight more than once.
  const dupKey = new Map<string, string[]>();
  for (const m of msgs) {
    if (!m.advocate_email || !SENT_TO_CONGRESS_STATUSES.has(m.delivery_status ?? '')) continue;
    if (!(m.delivery_status ?? '').match(/^(cwc|webform)_/)) continue;
    const k = `${h16(m.advocate_email)}|${m.legislator_id}|${m.created_at.slice(0, 10)}`;
    (dupKey.get(k) ?? dupKey.set(k, []).get(k)!).push(m.id);
  }
  for (const ids of dupKey.values()) if (ids.length > 1) ids.forEach((id) => add('E. same sender+office+day, more than one platform-delivered message row', id));
  const qDup = new Map<string, number[]>();
  for (const r of [...cqProd.filter((x) => x.status === 'sent').map((x) => ({ ...x, o: x.office_code })), ...wq.filter((x) => x.status === 'sent').map((x) => ({ ...x, o: x.official_id }))]) {
    if (!r.em) continue;
    const k = `${h16(r.em)}|${r.o}|${r.updated_at.slice(0, 10)}`;
    (qDup.get(k) ?? qDup.set(k, []).get(k)!).push(r.id);
  }
  let qdups = 0, qdupExtra = 0;
  for (const ids of qDup.values()) if (ids.length > 1) { qdups++; qdupExtra += ids.length - 1; }
  console.log(`F. QUEUE: sender+office+day groups with more than one delivered queue row (actual duplicate letters at an office): ${qdups} groups, ${qdupExtra} extra deliveries`);

  const roster = getAllFederalLegislators();
  const knownCodes = new Set<string>();
  const knownIds = new Set(roster.map((l) => l.id));
  for (const l of roster) { const c = resolveOfficeCode(l as Parameters<typeof resolveOfficeCode>[0]); if (c.ok) knownCodes.add(c.code); }
  const badOffice = cq.filter((r) => !knownCodes.has(r.office_code));
  console.log('G. cwc queue rows whose office_code is not in the current roster codes:', badOffice.length, JSON.stringify(tally(badOffice, (r) => r.office_code)));
  const badWf = wq.filter((r) => !knownIds.has(r.official_id));
  console.log('G2. webform queue rows whose official_id is not in the current roster:', badWf.length);
  const fedMsgs = msgs.filter((m) => m.legislator_level === 'federal' && m.legislator_id);
  const orphLeg = fedMsgs.filter((m) => !knownIds.has(m.legislator_id!));
  console.log('G3. federal messages whose legislator_id is not in the current roster (member left):', orphLeg.length);

  for (const [k, ids] of Object.entries(aff).sort()) {
    const sample = LIST ? ' ids: ' + ids.join(',') : '';
    console.log(`${k}: ${ids.length}${sample}`);
  }
  // Message-level status vs queue-level truth, for rows where we can match.
  const mism = tally(
    [...cqProd, ...wq.map((w) => ({ ...w, office_code: w.official_id }))].filter((r) => r.mid && byId.has(r.mid)),
    (r) => `queue ${r.status} -> message ${byId.get(r.mid!)!.delivery_status}`,
  );
  console.log('queue status -> message status matrix:', JSON.stringify(mism));

  console.log('\n== 4. COVERAGE (offline) ==');
  const sentOffices = new Set(sentCwc.map((r) => r.office_code));
  console.log('production CWC offices with at least one "sent" row (proven by real traffic):', sentOffices.size, [...sentOffices].sort().join(','));
  console.log('production CWC offices with any queue row:', new Set(cqProd.map((r) => r.office_code)).size);
  const wfOfficials = new Set(wq.map((r) => r.official_id));
  console.log('webform officials with any queue row:', wfOfficials.size, '| with a sent row:', new Set(sentWf.map((r) => r.official_id)).size);
})().catch((e) => { console.error(e); process.exit(1); });
