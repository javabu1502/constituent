/**
 * READ-ONLY. Distribution of the Library of Congress topic on federal letters
 * the platform delivered (or tried to), counts only. Prints no names, emails,
 * addresses or letter text. SELECTs only; nothing is sent or changed.
 *
 *  - "queued topic": what was actually sent, from cwc_send_queue.delivery.message.topics.
 *  - "recomputed": the stored issue_area + issue_subtopic run through the current
 *    function, and through the pre-fix rules, with how each was decided. Campaign
 *    headlines are not joined here (no platform delivery in the window was a campaign).
 */
import dotenv from 'dotenv';
dotenv.config({ path: process.env.CWC_ENV_FILE ?? '.env.local' });
import { createClient } from '@supabase/supabase-js';
import { classifyLocTopic } from '../src/lib/cwc/topics';
import { legacyLocTopicsForIssueArea } from '../src/lib/cwc/__tests__/legacy-topics';

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!);
const tally = (xs: string[]) => JSON.stringify(xs.reduce((m: Record<string, number>, k) => ((m[k] = (m[k] ?? 0) + 1), m), {}));

(async () => {
  const q = await sb.from('cwc_send_queue').select('topics:delivery->message->topics, created_at, status').eq('environment', 'production');
  const rows = (q.data ?? []) as Array<{ topics: string[] | null; created_at: string; status: string }>;
  console.log('queued topic, all time (cwc rows):', rows.length, tally(rows.map((r) => (r.topics ?? ['?'])[0])));
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  console.log('queued topic, last 90d:', tally(rows.filter((r) => r.created_at >= since).map((r) => (r.topics ?? ['?'])[0])));

  const m = await sb.from('messages').select('issue_area, issue_subtopic, issue_topic, campaign_id, created_at').eq('legislator_level', 'federal').or('delivery_status.like.cwc_%,delivery_status.like.webform_%');
  const all = (m.data ?? []) as Array<{ issue_area: string; issue_subtopic: string; issue_topic: string | null; campaign_id: string | null; created_at: string }>;
  for (const [label, set] of [['all time', all], ['last 90d', all.filter((r) => r.created_at >= since)]] as const) {
    for (const [kind, part] of [['contact', set.filter((r) => !r.campaign_id)], ['campaign', set.filter((r) => r.campaign_id)]] as const) {
      const now = part.map((r) => classifyLocTopic(r.issue_area, undefined, r.issue_subtopic));
      const old = part.map((r) => legacyLocTopicsForIssueArea(r.issue_area, undefined, r.issue_subtopic)[0]);
      console.log(`${label} ${kind}: n=${part.length}`);
      console.log('  stored issue_topic:', tally(part.map((r) => r.issue_topic ?? 'null')));
      console.log('  recomputed now, topic:', tally(now.map((x) => x.topic)));
      console.log('  recomputed now, via:', tally(now.map((x) => x.via)));
      console.log('  pre-fix topic:', tally(old), '| pre-fix default:', old.filter((t) => t === 'Government Operations and Politics').length);
      console.log('  changed by the fix:', now.filter((x, i) => x.topic !== old[i]).length);
    }
  }
})().catch((e) => { console.error(e); process.exit(1); });
