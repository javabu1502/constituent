/**
 * Fill in the summary and pull quote on stories saved before those columns
 * existed (2026-12-03), for one organization.
 *
 * Each story goes through deriveStoryExtras, the same function a new story
 * goes through at submit: a quote is kept only if it is word for word in the
 * story, and a story not credited by full name has its summary redacted or
 * dropped. Only blank fields are written. Nothing is printed but counts and
 * story ids: no story text, no names.
 *
 * Usage:
 *   npx tsx scripts/backfill-story-extras.ts <org-slug>            # counts only, writes nothing
 *   npx tsx scripts/backfill-story-extras.ts <org-slug> --apply    # writes, after saving a backup
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_KEY and ANTHROPIC_API_KEY.
 */
import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import { deriveStoryExtras } from '../src/lib/story-extras';
import type { AttributionLevel } from '../src/lib/types';

async function main() {
  const orgSlug = process.argv[2];
  const apply = process.argv.includes('--apply');
  if (!orgSlug || orgSlug.startsWith('--')) throw new Error('Give the organization slug');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: org } = await db.from('profiles').select('user_id, org_name').eq('org_slug', orgSlug).maybeSingle();
  if (!org) throw new Error(`No organization with slug ${orgSlug}`);
  const { data: campaigns } = await db
    .from('campaigns')
    .select('id, slug')
    .or(`org_user_id.eq.${org.user_id},creator_id.eq.${org.user_id}`)
    .eq('campaign_type', 'storytelling');
  const ids = (campaigns ?? []).map((c) => c.id as string);
  if (ids.length === 0) throw new Error('This organization has no story campaigns');

  const { data: stories, error } = await db
    .from('stories')
    .select('id, campaign_id, body, attribution_level, storyteller_name, language, summary, pull_quote, status')
    .in('campaign_id', ids)
    .eq('status', 'active')
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  const todo = (stories ?? []).filter((s) => !s.summary || !s.pull_quote);
  console.log(`${org.org_name}: ${stories?.length ?? 0} active stories in ${ids.length} campaigns, ${todo.length} missing a summary or a quote.`);
  if (!apply) {
    console.log('Counts only. Nothing written. Re-run with --apply to fill them in.');
    return;
  }
  if (todo.length === 0) return;

  const backup = `backups/story-extras-before-${orgSlug}-${new Date().toISOString().slice(0, 10)}.json`;
  fs.writeFileSync(backup, JSON.stringify(todo.map((s) => ({ id: s.id, summary: s.summary, pull_quote: s.pull_quote })), null, 2));
  console.log(`Backup of the current values: ${backup}`);

  let summaries = 0;
  let quotes = 0;
  for (const s of todo) {
    const extras = await deriveStoryExtras(String(s.body ?? ''), s.attribution_level as AttributionLevel, s.storyteller_name as string | null, {
      // A batch has no person waiting, so each call gets more time than at submit.
      timeoutMs: 30000,
      redactTimeoutMs: 30000,
    });
    const patch: Record<string, string> = {};
    if (!s.summary && extras.summary) patch.summary = extras.summary;
    if (!s.pull_quote && extras.pull_quote) patch.pull_quote = extras.pull_quote;
    if (Object.keys(patch).length > 0) {
      const { error: upErr } = await db.from('stories').update(patch).eq('id', s.id);
      if (upErr) throw new Error(`update failed for ${s.id}: ${upErr.message}`);
    }
    if (patch.summary) summaries++;
    if (patch.pull_quote) quotes++;
    console.log(`  ${s.id} (${s.language ?? 'en'}, ${s.attribution_level}): summary ${patch.summary ? 'added' : s.summary ? 'kept' : 'none'}, quote ${patch.pull_quote ? 'added' : s.pull_quote ? 'kept' : 'none'}`);
  }
  console.log(`Done. ${summaries} summaries and ${quotes} quotes added across ${todo.length} stories.`);
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
