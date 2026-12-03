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
  for (const t of ['campaign_actions', 'stories', 'campaign_signatures']) {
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
  db.campaigns = [
    { id: 'p', slug: 'parent', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: null },
    { id: 'a1', slug: 'a1', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: 'p' },
    { id: 'a2', slug: 'a2', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: 'p' },
    { id: 'a3', slug: 'a3', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: 'p' },
    { id: 'other', slug: 'other', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: null },
  ];
  db.messages = [
    { id: 'm1', campaign_id: 'p', delivery_status: 'cwc_delivered', advocate_email: 'a@x.org' },
    { id: 'm2', campaign_id: 'a1', delivery_status: 'cwc_delivered', advocate_email: 'b@x.org' },
    { id: 'm3', campaign_id: 'a2', delivery_status: 'called', advocate_email: 'c@x.org' },
    { id: 'm4', campaign_id: 'other', delivery_status: 'cwc_delivered', advocate_email: 'd@x.org' },
  ];
  db.campaign_actions = [
    { id: 'x1', campaign_id: 'a1', participant_email: 'b@x.org' },
    { id: 'x2', campaign_id: 'other', participant_email: 'd@x.org' },
  ];
  db.stories = [
    { id: 's1', campaign_id: 'a3', status: 'active', revoked_at: null, storyteller_email: 's@x.org' },
    { id: 's2', campaign_id: 'other', status: 'active', revoked_at: null, storyteller_email: 't@x.org' },
  ];
  db.campaign_signatures = [{ id: 'g1', campaign_id: 'a2', email: 'g@x.org', withdrawn_at: null }];
  db.org_members = [{ member_user_id: 'teammate', org_user_id: 'owner', role: 'member' }];
});

describe('DELETE /api/campaigns/[slug] with actions', () => {
  it('deleting a parent deletes its actions and keeps the letters, detached', async () => {
    expect((await del('parent')).status).toBe(200);
    expect(ids('campaigns')).toEqual(['other']);
    expect(ids('campaign_actions')).toEqual(['x2']);
    expect(ids('stories')).toEqual(['s2']);
    expect(db.campaign_signatures).toEqual([]);
    expect(ids('messages')).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(db.messages.map((m) => m.campaign_id)).toEqual([null, null, null, 'other']);
  });

  it('deleting one action leaves the parent and its siblings alone', async () => {
    expect((await del('a1')).status).toBe(200);
    expect(ids('campaigns')).toEqual(['p', 'a2', 'a3', 'other']);
    expect(db.campaigns.find((c) => c.id === 'a2')?.parent_campaign_id).toBe('p');
    expect(ids('campaign_actions')).toEqual(['x2']);
    expect(db.messages.find((m) => m.id === 'm2')?.campaign_id).toBeNull();
    expect(db.messages.find((m) => m.id === 'm1')?.campaign_id).toBe('p');
  });

  it('deletes a container whose actions are of mixed types', async () => {
    // a1 collects letters, a2 signatures, a3 stories.
    expect((await del('parent')).status).toBe(200);
    expect(db.campaigns.some((c) => ['p', 'a1', 'a2', 'a3'].includes(c.id as string))).toBe(false);
    expect(db.stories.some((s) => s.campaign_id === 'a3')).toBe(false);
    expect(db.campaign_signatures).toHaveLength(0);
    expect(db.campaign_actions.some((a) => a.campaign_id === 'a1')).toBe(false);
  });

  it('lets a teammate with access to the organization delete', async () => {
    signedIn = { id: 'teammate' };
    expect((await del('parent')).status).toBe(200);
    expect(ids('campaigns')).toEqual(['other']);
  });

  it('refuses someone who is not a member, and deletes nothing', async () => {
    signedIn = { id: 'stranger' };
    expect((await del('parent')).status).toBe(403);
    expect(db.campaigns).toHaveLength(5);
    signedIn = null;
    expect((await del('parent')).status).toBe(401);
  });
});

describe('GET /api/campaigns/[slug]/delete-impact', () => {
  it('counts the actions, letters, stories and signatures that a delete touches', async () => {
    const res = await impact('parent');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ actions: 3, letters: 2, stories: 1, signatures: 1, isAction: false });
  });

  it('reports an action as an action with no actions under it', async () => {
    const body = await (await impact('a1')).json();
    expect(body).toMatchObject({ actions: 0, letters: 1, isAction: true });
  });

  it('is open to a teammate and closed to a stranger', async () => {
    signedIn = { id: 'teammate' };
    expect((await impact('parent')).status).toBe(200);
    signedIn = { id: 'stranger' };
    expect((await impact('parent')).status).toBe(403);
  });
});

describe('deleteImpactSentences', () => {
  const base = { actions: 0, letters: 0, stories: 0, signatures: 0, isAction: false };

  it('builds the full example', () => {
    expect(deleteImpactSentences({ ...base, actions: 3, letters: 45, stories: 12, signatures: 30 })).toEqual({
      gone: 'This deletes the campaign and its 3 actions.',
      kept: '45 letters stay in your records but will no longer be linked to a campaign.',
      destroyed: '12 stories and 30 signatures are deleted and cannot be recovered.',
    });
  });

  it('uses singular forms', () => {
    expect(deleteImpactSentences({ ...base, actions: 1, letters: 1, stories: 1 })).toEqual({
      gone: 'This deletes the campaign and its 1 action.',
      kept: '1 letter stays in your records but will no longer be linked to a campaign.',
      destroyed: '1 story is deleted and cannot be recovered.',
    });
    expect(deleteImpactSentences({ ...base, stories: 1, signatures: 1 }).destroyed).toBe(
      '1 story and 1 signature are deleted and cannot be recovered.',
    );
  });

  it('omits a sentence when its number is zero', () => {
    expect(deleteImpactSentences(base)).toEqual({ gone: 'This deletes the campaign.', kept: null, destroyed: null });
    expect(deleteImpactSentences({ ...base, signatures: 2 }).destroyed).toBe('2 signatures are deleted and cannot be recovered.');
  });

  it('words an action on its own', () => {
    expect(deleteImpactSentences({ ...base, isAction: true, letters: 4 }).gone).toBe('This deletes the action.');
  });

  it('has fallback wording with no numbers and no em dashes', () => {
    for (const v of Object.values(DELETE_IMPACT_FALLBACK)) expect(v).not.toMatch(/\d|—/);
  });
});
