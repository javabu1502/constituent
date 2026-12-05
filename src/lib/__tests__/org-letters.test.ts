import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { query, tables, type Row } from './fake-db';

/**
 * Organizations read a letter only when its sender was shown the disclosure and
 * did not opt out (messages.share_with_org = true). All people here are invented.
 */

let signedIn: { id: string } | null = { id: 'owner' };
let canAct = true;
let columnMissing = false;
const deletes: Array<[string, Record<string, unknown>]> = [];

// When the column is missing, any read that filters on it errors, as the real
// database does.
function guarded(table: string) {
  const q = query(table) as Record<string, (...a: unknown[]) => unknown>;
  q.delete = () => {
    const filters: Record<string, unknown> = {};
    const d: Record<string, unknown> = {};
    d.eq = (k: string, v: unknown) => { filters[k] = v; return d; };
    d.then = (res: (v: unknown) => void) => { deletes.push([table, filters]); res({ error: null }); };
    return d;
  };
  const realEq = q.eq;
  q.eq = (col: unknown, val: unknown) => {
    if (columnMissing && col === 'share_with_org') {
      const dead: Record<string, unknown> = {};
      const fail = { data: null, error: { message: 'column messages.share_with_org does not exist' } };
      for (const m of ['select', 'in', 'eq', 'order', 'limit', 'is', 'neq']) dead[m] = () => dead;
      dead.range = async () => fail;
      dead.maybeSingle = async () => fail;
      dead.single = async () => fail;
      dead.then = (res: (v: unknown) => void) => res(fail);
      return dead;
    }
    return realEq(col, val);
  };
  return q;
}

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => guarded(t) }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn } }) } }),
}));
vi.mock('@/lib/org-context', () => ({ canActForCampaign: async () => canAct }));

const mockClaude = vi.fn(async (..._a: unknown[]) => '{"summary":"x","themes":[]}');
vi.mock('@/lib/claude', () => ({
  callClaude: (...a: unknown[]) => mockClaude(...a),
  extractJSON: (s: string) => JSON.parse(s),
  deDash: (s: string) => s,
}));

function msg(id: string, extra: Row = {}): Row {
  return {
    id,
    campaign_id: 'p',
    advocate_name: 'Person ' + id,
    advocate_email: id + '@example.org',
    advocate_city: 'Exampleville',
    advocate_state: 'NV',
    delivery_status: 'cwc_delivered',
    delivery_method: 'cwc',
    legislator_id: 'L1',
    legislator_name: 'Sen. One',
    legislator_party: 'Democratic',
    legislator_level: 'federal',
    legislator_chamber: 'senate',
    message_intent: null,
    created_at: '2026-12-10T10:00:00Z',
    message_body: 'Letter text ' + id,
    ...extra,
  };
}

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  signedIn = { id: 'owner' };
  canAct = true;
  columnMissing = false;
  deletes.length = 0;
  mockClaude.mockClear();
  tables.campaigns = [{ id: 'p', slug: 'hb-1', creator_id: 'owner', org_user_id: 'owner', parent_campaign_id: null, is_official: false, headline: 'H' }];
  tables.messages = [
    msg('1', { share_with_org: true }),
    msg('2', { share_with_org: false }),
    msg('3'), // sent before the column existed: not shared
  ];
});

describe('participants route, one letter', () => {
  async function get(qs: string) {
    const { GET } = await import('@/app/api/campaigns/[slug]/participants/route');
    return GET(new NextRequest(`http://x/api/campaigns/hb-1/participants?${qs}`), { params: Promise.resolve({ slug: 'hb-1' }) });
  }

  it('returns the text of a shared letter to the owner', async () => {
    const res = await get('letter=1');
    expect(res.status).toBe(200);
    expect((await res.json()).letter).toBe('Letter text 1');
  });

  it('returns nothing for a letter that was opted out or has no flag', async () => {
    expect((await get('letter=2')).status).toBe(404);
    expect((await get('letter=3')).status).toBe(404);
  });

  it('does not return a letter to someone who is not the owner', async () => {
    canAct = false;
    const res = await get('letter=1');
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain('Letter text');
  });

  it('does not return a letter to someone signed out', async () => {
    signedIn = null;
    expect((await get('letter=1')).status).toBe(401);
  });

  it('does not return a letter that belongs to another campaign', async () => {
    tables.messages.push(msg('9', { campaign_id: 'other', share_with_org: true }));
    expect((await get('letter=9')).status).toBe(404);
  });

  it('a missing column means not shared, not an error page', async () => {
    columnMissing = true;
    expect((await get('letter=1')).status).toBe(404);
  });
});

describe('messages export', () => {
  async function csv() {
    const { GET } = await import('@/app/api/campaigns/[slug]/messages/export/route');
    const res = await GET(new NextRequest('http://x/api/campaigns/hb-1/messages/export'), { params: Promise.resolve({ slug: 'hb-1' }) });
    expect(res.status).toBe(200);
    return res.text();
  }

  it('includes letter text only for shared rows', async () => {
    const text = await csv();
    expect(text).toContain('Letter text 1');
    expect(text).not.toContain('Letter text 2');
    expect(text).not.toContain('Letter text 3');
    expect(text).toContain('Letter');
  });

  it('with the column missing, the file still downloads and holds no letter text', async () => {
    columnMissing = true;
    const text = await csv();
    expect(text).not.toContain('Letter text');
  });
});

describe('insights source query', () => {
  it('uses only shared letters', async () => {
    tables.messages = [1, 2, 3].map((n) => msg('s' + n, { share_with_org: true })).concat([msg('x1', { share_with_org: false }), msg('x2')]);
    const { generateCampaignInsights } = await import('@/lib/insights');
    await generateCampaignInsights('p', 'messages');
    expect(mockClaude).toHaveBeenCalledTimes(1);
    const prompt = String(mockClaude.mock.calls[0][1]);
    expect(prompt).toContain('Letter text s1');
    expect(prompt).not.toContain('Letter text x1');
    expect(prompt).not.toContain('Letter text x2');
  });

  it('with the column missing, nothing is read and nothing crashes', async () => {
    columnMissing = true;
    const { generateCampaignInsights } = await import('@/lib/insights');
    await expect(generateCampaignInsights('p', 'messages')).resolves.toBeNull();
    expect(mockClaude).not.toHaveBeenCalled();
  });
});

describe('cached insights', () => {
  it('a letters snapshot from an older version is not returned', async () => {
    tables.campaign_insights = [
      { campaign_id: 'p', kind: 'messages', insights: { summary: 'old', themes: [] }, source_count: 3, created_at: new Date().toISOString(), model_version: 'insights-v3' },
    ];
    const { getCachedInsights } = await import('@/lib/insights');
    expect(await getCachedInsights('p', 'messages')).toBeNull();
  });

  it('a story snapshot from an older version is still served, as stale', async () => {
    tables.campaign_insights = [
      { campaign_id: 'p', kind: 'stories', insights: { summary: 'old', themes: [] }, source_count: 3, created_at: new Date().toISOString(), model_version: 'insights-v3' },
    ];
    const { getCachedInsights } = await import('@/lib/insights');
    const got = await getCachedInsights('p', 'stories');
    expect(got?.stale).toBe(true);
  });

  it('too few shared letters leaves no snapshot to serve', async () => {
    tables.messages = [msg('a', { share_with_org: true })];
    const { generateCampaignInsights } = await import('@/lib/insights');
    expect(await generateCampaignInsights('p', 'messages')).toBeNull();
    expect(deletes).toContainEqual(['campaign_insights', { campaign_id: 'p', kind: 'messages' }]);
  });
});
