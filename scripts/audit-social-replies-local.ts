import * as path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../.env.local') });
import { createAdminClient } from '../src/lib/supabase';
import * as fs from 'fs';

async function run() {
  const db = createAdminClient();
  const { data, error } = await db.from('social_replies').select('*').order('created_at', { ascending: false }).limit(1000);
  if (error) { console.error('ERROR:', error.message); return; }
  console.log('rows:', data?.length, 'cols:', data?.[0] ? Object.keys(data[0]).join(',') : 'n/a');
  fs.writeFileSync('/private/tmp/claude-501/-Users-jaredbusker/5ccd9ad4-46ad-439c-be82-3ec76b951b10/scratchpad/social-replies.json', JSON.stringify(data));
  const m = new Map<string, number>();
  for (const r of data ?? []) m.set(r.status, (m.get(r.status) ?? 0) + 1);
  console.log('status:', [...m.entries()].map(([k, n]) => `${k}:${n}`).join(' '));
}
run().catch((e) => { console.error(e); process.exit(1); });
