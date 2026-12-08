/**
 * Stop or resume CWC delivery to one office.
 *
 *   npx tsx scripts/cwc-office-pause.ts list
 *   npx tsx scripts/cwc-office-pause.ts pause SNV01 "Office asked us to stop on 2026-12-08"
 *   npx tsx scripts/cwc-office-pause.ts resume SNV01
 *
 * A paused office's letters stay queued and go out on the first drain after
 * it is resumed. Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const OFFICE = /^(S[A-Z]{2}0[1-3]|H[A-Z]{2}\d{2})$/;

async function main() {
  const [cmd, rawOffice, ...rest] = process.argv.slice(2);
  const office = rawOffice?.toUpperCase();

  if (cmd === 'list') {
    const { data, error } = await db.from('cwc_office_pause').select('*').order('paused_at');
    if (error) throw error;
    if (!data?.length) console.log('No offices are paused.');
    for (const r of data ?? []) console.log(`${r.office_code}  since ${r.paused_at}  ${r.reason}`);
    return;
  }
  if (!office || !OFFICE.test(office)) throw new Error('Give an office code like SNV01 or HNV02');

  if (cmd === 'pause') {
    const reason = rest.join(' ').trim();
    if (!reason) throw new Error('Say why the office is paused');
    const { error } = await db
      .from('cwc_office_pause')
      .upsert({ office_code: office, reason, paused_by: process.env.USER ?? 'operator', paused_at: new Date().toISOString() });
    if (error) throw error;
    const { count } = await db
      .from('cwc_send_queue')
      .select('id', { count: 'exact', head: true })
      .eq('office_code', office)
      .in('status', ['queued', 'leased', 'held']);
    console.log(`Paused ${office}. ${count ?? 0} letter(s) waiting for it will stay queued.`);
    return;
  }
  if (cmd === 'resume') {
    const { error } = await db.from('cwc_office_pause').delete().eq('office_code', office);
    if (error) throw error;
    // Bring waiting letters forward so the next drain sends them.
    const { data, error: qErr } = await db
      .from('cwc_send_queue')
      .update({ run_after: new Date().toISOString() })
      .eq('office_code', office)
      .eq('status', 'queued')
      .like('last_error', 'office paused:%')
      .select('id');
    if (qErr) throw qErr;
    console.log(`Resumed ${office}. ${data?.length ?? 0} waiting letter(s) go out on the next drain.`);
    return;
  }
  throw new Error('Usage: list | pause <office> <reason> | resume <office>');
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
