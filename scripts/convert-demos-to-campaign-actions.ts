/**
 * Put every sample campaign on the demo account into the current shape: a
 * campaign that holds actions (campaign_type 'topic'). Jared, 2026-12-08:
 * "make all the examples/demos fit under the new campaign".
 *
 * A sample made the older way is one letter campaign whose own page takes
 * letters. For each of those:
 *   1. the letters and participations recorded on the campaign itself move to
 *      an action every supporter can use, so every count stays the same.
 *      When the campaign already has such an action and holds almost nothing
 *      itself, they go there. Otherwise a new general action is added with
 *      the campaign's own letter settings;
 *   2. the campaign becomes a container.
 * Vote counts, meeting notes, partners and outcomes stay on the campaign.
 *
 * The sample story collection that stood alone gets a campaign to sit under.
 *
 * Only rows whose slug starts with demo- are touched. A backup of every row
 * and every moved id is written before anything changes.
 *
 * Usage:
 *   npx tsx scripts/convert-demos-to-campaign-actions.ts           # plan only
 *   npx tsx scripts/convert-demos-to-campaign-actions.ts --apply
 */
import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';

const OWNER = '5b807805-8a66-4497-8f46-cf9b92bff610'; // the demo organization
type Row = Record<string, unknown>;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY;
if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY are required');
const db = createClient(url, key, { auth: { persistSession: false } });

function generalHeadline(c: Row): string {
  const ref = (c.bill_ref as string | null) ?? null;
  if (!ref) return String(c.headline);
  return c.target_level === 'federal' ? `Write to your members of Congress about ${ref}` : `Write to your legislators about ${ref}`;
}
const generalSlug = (slug: string) => `${slug.replace(/-parent$/, '')}-general`;

async function ids(table: string, campaignId: string): Promise<string[]> {
  const out: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select('id').eq('campaign_id', campaignId).order('id').range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []).map((r) => String(r.id)));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const { data: all, error } = await db.from('campaigns').select('*').or(`org_user_id.eq.${OWNER},creator_id.eq.${OWNER}`).like('slug', 'demo-%');
  if (error) throw new Error(error.message);
  const rows = (all ?? []) as Row[];
  const tops = rows.filter((r) => !r.parent_campaign_id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const letters = tops.filter((r) => r.campaign_type === 'advocacy');
  const stories = tops.filter((r) => r.campaign_type === 'storytelling');
  const taken = new Set(rows.map((r) => String(r.slug)));

  // An action every supporter can use: a letter action with no committee,
  // named officials or party, or one with an address for everyone else.
  const open = (r: Row) => r.status === 'active' && r.approval_status === 'approved';
  const narrow = (r: Row) => {
    const tf = r.target_filter as { type?: string; recipients?: { email?: string }[] } | null;
    if (!tf || (tf.recipients ?? []).some((x) => x?.email)) return false;
    return tf.type === 'committee' || tf.type === 'officials' || tf.type === 'party';
  };
  const existingGeneral = (c: Row) =>
    rows
      .filter((r) => r.parent_campaign_id === c.id && r.campaign_type === 'advocacy' && open(r) && !narrow(r))
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0] ?? null;

  const plan: { campaign: Row; into: Row | null; slug: string; headline: string; messages: string[]; actions: string[] }[] = [];
  for (const c of letters) {
    const messages = await ids('messages', String(c.id));
    const actions = await ids('campaign_actions', String(c.id));
    const have = existingGeneral(c);
    // A stray row or two joins the action that is already there. A campaign
    // whose own page holds its letters gets a general action of its own.
    const into = have && messages.length + actions.length <= 2 ? have : null;
    const slug = into ? String(into.slug) : generalSlug(String(c.slug));
    if (!into && taken.has(slug)) throw new Error(`${slug} already exists. Has this already been run?`);
    plan.push({ campaign: c, into, slug, headline: into ? String(into.headline) : generalHeadline(c), messages, actions });
  }

  console.log(`${tops.length} sample campaigns: ${letters.length} letter campaigns to convert, ${stories.length} story collection to place under a campaign.`);
  for (const p of plan) {
    console.log(
      p.into
        ? `  ${p.campaign.slug}\n    = keeps "${p.headline}" as its general action (${p.actions.length} people, ${p.messages.length} letters move to it)`
        : `  ${p.campaign.slug}\n    + ${p.slug}: "${p.headline}" (${p.actions.length} people, ${p.messages.length} letters move to it)`,
    );
  }
  for (const s of stories) console.log(`  ${s.slug}\n    + placed under a new campaign "${s.headline}"`);
  if (!apply) {
    console.log('\nPlan only. Nothing written. Re-run with --apply.');
    return;
  }

  const backup = `backups/demos-before-campaign-actions-${new Date().toISOString().slice(0, 10)}.json`;
  fs.writeFileSync(backup, JSON.stringify({
    campaigns: [...letters, ...stories],
    moved: plan.map((p) => ({ from: p.campaign.id, slug: p.slug, created: !p.into, messages: p.messages, actions: p.actions })),
  }));
  console.log(`\nBackup: ${backup}`);

  for (const p of plan) {
    const c = p.campaign;
    let made: { id: string };
    if (p.into) {
      made = { id: String(p.into.id) };
      if (p.actions.length > 0) {
        await db.from('campaigns').update({ action_count: Number(p.into.action_count ?? 0) + p.actions.length }).eq('id', made.id);
      }
    } else {
      const { id: _id, slug: _slug, updated_at: _u, ...copy } = c;
      void _id; void _slug; void _u;
      const { data, error: insErr } = await db
        .from('campaigns')
        .insert({
          ...copy,
          slug: p.slug,
          headline: p.headline,
          parent_campaign_id: c.id,
          stage_goal: 'custom',
          action_count: p.actions.length,
          // These belong to the campaign, not to one of its actions.
          outcome: null,
          outcome_note: null,
          custom_domain: null,
        })
        .select('id')
        .single();
      if (insErr || !data) throw new Error(`insert ${p.slug}: ${insErr?.message}`);
      made = { id: String(data.id) };
    }
    for (const table of ['messages', 'campaign_actions'] as const) {
      const { error: mvErr } = await db.from(table).update({ campaign_id: made.id }).eq('campaign_id', c.id);
      if (mvErr) throw new Error(`move ${table} for ${c.slug}: ${mvErr.message}`);
    }
    const { error: upErr } = await db.from('campaigns').update({ campaign_type: 'topic' }).eq('id', c.id);
    if (upErr) throw new Error(`convert ${c.slug}: ${upErr.message}`);
    console.log(`  converted ${c.slug} -> ${p.slug}`);
  }

  for (const s of stories) {
    const slug = `${String(s.slug)}-campaign`;
    const { data: made, error: insErr } = await db
      .from('campaigns')
      .insert({
        creator_id: s.creator_id,
        org_user_id: s.org_user_id,
        campaign_type: 'topic',
        slug,
        headline: s.headline,
        description: s.description,
        issue_area: s.issue_area,
        issue_subtopic: s.issue_subtopic,
        language: s.language,
        // The column is required. A campaign made of actions carries a level even when none of its actions writes to officials.
        target_level: s.target_level ?? 'state',
        bill_state: s.bill_state ?? null,
        visibility: s.visibility,
        approval_status: s.approval_status,
        status: s.status,
        org_name: s.org_name,
        brand_color: s.brand_color,
        distribution_plan: s.distribution_plan,
        created_at: new Date(Date.parse(String(s.created_at)) - 60_000).toISOString(),
        action_count: 0,
      })
      .select('id')
      .single();
    if (insErr || !made) throw new Error(`insert ${slug}: ${insErr?.message}`);
    const { error: upErr } = await db.from('campaigns').update({ parent_campaign_id: made.id }).eq('id', s.id);
    if (upErr) throw new Error(`place ${s.slug}: ${upErr.message}`);
    console.log(`  placed ${s.slug} under ${slug}`);
  }
  console.log('Done.');
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
