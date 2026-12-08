import * as path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../.env.local') });
import { createAdminClient } from '../src/lib/supabase';
import * as fs from 'fs';

async function run() {
  const db = createAdminClient();
  const { data: posts } = await db.from('social_posts')
    .select('lane, status, body, link_url, campaign_slug, issue_area, guardrail_report, created_at, posted_at')
    .order('created_at', { ascending: false }).limit(1000);
  const { data: replies } = await db.from('social_replies')
    .select('status, body, created_at, guardrail_report')
    .order('created_at', { ascending: false }).limit(1000);
  fs.writeFileSync(
    '/private/tmp/claude-501/-Users-jaredbusker/5ccd9ad4-46ad-439c-be82-3ec76b951b10/scratchpad/social-db.json',
    JSON.stringify({ posts, replies }),
  );
  const c = (rows: Array<{ status: string }> | null) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) m.set(r.status, (m.get(r.status) ?? 0) + 1);
    return [...m.entries()].map(([k, n]) => `${k}:${n}`).join(' ');
  };
  console.log('posts:', c(posts));
  console.log('replies:', c(replies));
}
run().catch((e) => { console.error(e); process.exit(1); });
