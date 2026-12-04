import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deleteImpactSentences, DELETE_IMPACT_FALLBACK } from '@/lib/delete-impact';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
let signedIn: { id: string } | null = null;

/**
 * A small in-memory database with the foreign keys that matter here:
 * campaigns.parent_campaign_id SET NULL, messages.campaign_id SET NULL, and
 * campaign_actions / stories / campaign_signatures CASCADE from a campaign.
 */
function deleteCampaigns(match: (r: Row) => boolean) {
  const gone = new Set(db.campaigns.filter(match).map((r) => r.id));
  db.campaigns = db.campaigns.filter((r) => !gone.has(r.id));
  for (const r of db.campaigns) if (gone.has(r.parent_campaign_id)) r.parent_campaign_id = null;
  for (const m of db.messages) if (gone.has(m.campaign_id)) m.campaign_id = null;
  // Stories and their uses are never deleted by the app; this fake cascades
  // like the database would so a regression that deletes a story campaign
  // shows up as lost stories.
  for (const t of ['campaign_actions', 'stories', 'campaign_signatures', 'story_uses']) {
    db[t] = db[t].filter((r) => !gone.has(r.campaign_id));
  }
}

function from(table: string) {
  let rows = [...(db[table] ?? [])];
  let del = false;
  let orParts: string[][] | null = null;
  const q: Record<string, unknown> = {
    select() { return q; },
    eq(c: string, v: unknown) { rows = rows.filter((r) => r[c] === v); return q; },
    in(c: string, v: unknown[]) { rows = rows.filter((r) => v.includes(r[c])); return q; },
    is(c: string, v: unknown) { rows = rows.filter((r) => (v === null ? r[c] == null : r[c] === v)); return q; },
    or(expr: string) {
      orParts = expr.split(',').map((p) => p.split('.'));
      rows = rows.filter((r) => orParts!.some(([c, , v]) => r[c] === v));
      return del ? run() : q;
    },
    order() { return q; },
    range() { return q; },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    single: async () => ({ data: rows[0] ?? null, error: rows[0] ? null : { message: 'none' } }),
    delete() { del = true; return q; },
    update(patch: Row) {
      return { in: async (c: string, v: unknown[]) => {
        for (const r of db[table]) if (v.includes(r[c])) Object.assign(r, patch);
        return { error: null };
      } };
    },
    then(resolve: (v: unknown) => void) { resolve({ data: rows, error: null }); },
  };
  function run() {
    const ids = new Set(rows.map((r) => r.id));
    deleteCampaigns((r) => ids.has(r.id));
    return Promise.resolve({ error: null });
  }
  return q;
}

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn } }) } }),
}));

const del = async (slug: string) => {
  const { DELETE } = await import('@/app/api/campaigns/[slug]/route');
  const { NextRequest } = await import('next/server');
  return DELETE(new NextRequest(`http://x/api/campaigns/${slug}`, { method: 'DELETE' }), { params: Promise.resolve({ slug }) });
};
const impact = async (slug: string) => {
  const { GET } = await import('@/app/api/campaigns/[slug]/delete-impact/route');
  const { NextRequest } = await import('next/server');
  return GET(new NextRequest(`http://x/api/campaigns/${slug}/delete-impact`), { params: Promise.resolve({ slug }) });
};

const ids = (t: string) => db[t].map((r) => r.id);

beforeEach(() => {
  signedIn = { id: 'owner' };
  const c = (id: string, parent: string | null = null) => ({ id, slug: id, creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: parent, status: 'active' });
  db.campaigns = [c('p'), c('a1', 'p'), c('a2', 'p'), c('a3', 'p'), c('a4', 'p'), c('other'), c('solo')];
  db.messages = [
    { id: 'm1', campaign_id: 'p', delivery_status: 'cwc_delivered', advocate_email: 'a@x.org' },
    { id: 'm2', campaign_id: 'a1', delivery_status: 'cwc_delivered', advocate_email: 'b@x.org' },
    { id: 'm3', campaign_id: 'other', delivery_status: 'cwc_delivered', advocate_email: 'd@x.org' },
  ];
  db.campaign_actions = [{ id: 'x1', campaign_id: 'a1', participant_email: 'b@x.org' }];
  db.stories = [
    { id: 's1', campaign_id: 'a3', status: 'active', revoked_at: null, storyteller_email: 's@x.org' },
    { id: 's3', campaign_id: 'a3', status: 'revoked', revoked_at: '2026-01-01', storyteller_email: 'r@x.org' },
    { id: 's2', campaign_id: 'other', status: 'active', revoked_at: null, storyteller_email: 't@x.org' },
  ];
  db.story_uses = [{ id: 'u1', story_id: 's1', campaign_id: 'a3' }];
  db.campaign_signatures = [{ id: 'g1', campaign_id: 'a2', email: 'g@x.org', withdrawn_at: null }];
  db.org_members = [{ member_user_id: 'teammate', org_user_id: 'owner', role: 'member' }];
});

describe('DELETE /api/campaigns/[slug] with actions', () => {
  it('deletes letter and sign-on actions, keeps the story action detached and closed, keeps letters', async () => {
    expect((await del('p')).status).toBe(200);
    expect(ids('campaigns')).toEqual(['a3', 'other', 'solo']);
    const a3 = db.campaigns.find((x) => x.id === 'a3')!;
    expect(a3.parent_campaign_id).toBeNull();
    expect(a3.status).toBe('paused');
    expect(ids('stories')).toEqual(['s1', 's3', 's2']);
    expect(ids('story_uses')).toEqual(['u1']);
    expect(db.campaign_signatures).toEqual([]);
    expect(ids('campaign_actions')).toEqual([]);
    expect(ids('messages')).toEqual(['m1', 'm2', 'm3']);
    expect(db.messages.map((m) => m.campaign_id)).toEqual([null, null, 'other']);
  });

  it('deletes a story action with zero stories along with the rest', async () => {
    await del('p');
    expect(db.campaigns.some((x) => x.id === 'a4')).toBe(false);
  });

  it('deleting one letter action leaves the parent and siblings alone', async () => {
    expect((await del('a1')).status).toBe(200);
    expect(ids('campaigns')).toEqual(['p', 'a2', 'a3', 'a4', 'other', 'solo']);
    expect(db.campaigns.find((x) => x.id === 'a2')?.parent_campaign_id).toBe('p');
  });

  it('refuses to delete a story action that has stories, and deletes nothing', async () => {
    const res = await del('a3');
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(
      'This story collection has 2 stories, so it cannot be deleted. Close it to stop collecting new ones. The stories and their permissions are kept.',
    );
    expect(db.campaigns).toHaveLength(7);
    expect(db.stories).toHaveLength(3);
  });

  it('refuses a top-level story campaign with stories, and deletes nothing', async () => {
    expect((await del('other')).status).toBe(409);
    expect(ids('stories')).toContain('s2');
    expect(db.campaigns.some((x) => x.id === 'other')).toBe(true);
  });

  it('deletes a story collection with zero stories', async () => {
    expect((await del('solo')).status).toBe(200);
    expect(db.campaigns.some((x) => x.id === 'solo')).toBe(false);
  });

  it('lets a teammate delete, and refuses a stranger', async () => {
    signedIn = { id: 'teammate' };
    expect((await del('p')).status).toBe(200);
    db.campaigns.push({ id: 'z', slug: 'z', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: null, status: 'active' });
    signedIn = { id: 'stranger' };
    expect((await del('z')).status).toBe(403);
    signedIn = null;
    expect((await del('z')).status).toBe(401);
    expect(db.campaigns.some((x) => x.id === 'z')).toBe(true);
  });
});

describe('GET /api/campaigns/[slug]/delete-impact', () => {
  it('counts what is deleted and what is kept', async () => {
    const res = await impact('p');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      actions: 3, letters: 2, signatures: 1, keptCollections: 1, keptStories: 2, ownStories: 0, isAction: false,
    });
  });

  it('reports the stories on a story collection so the dialog can refuse', async () => {
    expect(await (await impact('other')).json()).toMatchObject({ ownStories: 1, actions: 0 });
    expect(await (await impact('a3')).json()).toMatchObject({ ownStories: 2, isAction: true });
  });

  it('is open to a teammate and closed to a stranger', async () => {
    signedIn = { id: 'teammate' };
    expect((await impact('p')).status).toBe(200);
    signedIn = { id: 'stranger' };
    expect((await impact('p')).status).toBe(403);
  });
});

describe('deleteImpactSentences', () => {
  const base = { actions: 0, letters: 0, signatures: 0, keptCollections: 0, keptStories: 0, ownStories: 0, isAction: false };
  const text = (i: typeof base) => {
    const r = deleteImpactSentences(i);
    return [r.gone, r.kept, r.destroyed, r.storiesKept].filter(Boolean).join(' ');
  };

  it('builds the full example', () => {
    expect(text({ ...base, actions: 2, letters: 45, signatures: 30, keptCollections: 1, keptStories: 12 })).toBe(
      'This deletes the campaign and its 2 actions. 45 letters stay in your records but will no longer be linked to a campaign. 30 signatures are deleted and cannot be recovered. Its story collection and 12 stories are kept as a closed story collection on your dashboard.',
    );
  });

  it('uses singular forms', () => {
    expect(text({ ...base, actions: 1, letters: 1, signatures: 1, keptCollections: 1, keptStories: 1 })).toBe(
      'This deletes the campaign and its 1 action. 1 letter stays in your records but will no longer be linked to a campaign. 1 signature is deleted and cannot be recovered. Its story collection and 1 story are kept as a closed story collection on your dashboard.',
    );
    expect(deleteImpactSentences({ ...base, keptCollections: 2, keptStories: 5 }).storiesKept).toBe(
      'Its 2 story collections and 5 stories are kept as closed story collections on your dashboard.',
    );
  });

  it('omits a sentence when its number is zero', () => {
    expect(text(base)).toBe('This deletes the campaign.');
  });

  it('refuses a story collection that holds stories', () => {
    expect(deleteImpactSentences({ ...base, ownStories: 12, isAction: true }).blocked).toBe(
      'This story collection has 12 stories, so it cannot be deleted. Close it to stop collecting new ones. The stories and their permissions are kept.',
    );
    expect(deleteImpactSentences({ ...base, ownStories: 1 }).blocked).toBe(
      'This story collection has 1 story, so it cannot be deleted. Close it to stop collecting new ones. The story and its permissions are kept.',
    );
    expect(deleteImpactSentences(base).blocked).toBeNull();
  });

  it('words an action on its own', () => {
    expect(deleteImpactSentences({ ...base, isAction: true }).gone).toBe('This deletes the action.');
  });

  it('has fallback wording with no numbers and no em dashes', () => {
    for (const v of Object.values(DELETE_IMPACT_FALLBACK)) if (v) expect(v).not.toMatch(/\d|\u2014/);
  });
});
