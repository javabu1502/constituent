import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { query, tables } from '@/lib/__tests__/fake-db';

/**
 * A story action made by one teammate is open to the rest of the team.
 * `t1` made it, `t2` is another member of the same organization, `out` is
 * a stranger. The row carries the organization in org_user_id, which is what
 * every route and page checks through canActForCampaign.
 */

const mockGetUser = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mockGetUser } })),
}));
vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.org_members = [
    { org_user_id: 'org-1', member_user_id: 'org-1', role: 'owner' },
    { org_user_id: 'org-1', member_user_id: 't1', role: 'member' },
    { org_user_id: 'org-1', member_user_id: 't2', role: 'member' },
  ];
  tables.campaigns = [
    { id: 'p', slug: 'hb-1', parent_campaign_id: null, creator_id: 'org-1', org_user_id: 'org-1', campaign_type: 'advocacy' },
    { id: 'st', slug: 'hb-1-stories', parent_campaign_id: 'p', creator_id: 't1', org_user_id: 'org-1', campaign_type: 'storytelling' },
  ];
  tables.messages = [];
  tables.stories = [
    { id: 's1', campaign_id: 'st', status: 'active', attribution_level: 'named', storyteller_name: 'Sam', body: 'A story.', consent_usage_snapshot: { granted_uses: [] }, created_at: '2026-11-01T00:00:00Z' },
  ];
});

const get = (url: string) => new NextRequest(`http://localhost${url}`);

describe('a teammate and a story action', () => {
  it('canActForCampaign admits the author, a teammate and the owner, and refuses a stranger', async () => {
    const { canActForCampaign } = await import('@/lib/org-context');
    const row = (tables.campaigns as never[])[1];
    expect(await canActForCampaign('t1', row)).toBe(true);
    expect(await canActForCampaign('t2', row)).toBe(true);
    expect(await canActForCampaign('org-1', row)).toBe(true);
    expect(await canActForCampaign('out', row)).toBe(false);
  });

  it('a teammate can download the letters file of the story action', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 't2' } } });
    const { GET } = await import('../campaigns/[slug]/messages/export/route');
    const res = await GET(get('/api/campaigns/hb-1-stories/messages/export'), { params: Promise.resolve({ slug: 'hb-1-stories' }) });
    expect(res.status).toBe(200);
  });

  it('a teammate can download the stories file of the story action', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 't2' } } });
    const { GET } = await import('../campaigns/[slug]/stories/export/route');
    const res = await GET(get('/api/campaigns/hb-1-stories/stories/export'), { params: Promise.resolve({ slug: 'hb-1-stories' }) });
    expect(res.status).toBe(200);
  });

  it('a stranger is refused both files', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'out' } } });
    const a = await import('../campaigns/[slug]/messages/export/route');
    const b = await import('../campaigns/[slug]/stories/export/route');
    const p = { params: Promise.resolve({ slug: 'hb-1-stories' }) };
    expect((await a.GET(get('/x'), p)).status).toBe(403);
    expect((await b.GET(get('/x'), p)).status).toBe(403);
  });

  it('a teammate reaches the report data for the story action', async () => {
    const { buildCampaignReport } = await import('@/lib/report');
    const row = (tables.campaigns as Array<Record<string, unknown>>)[1];
    const report = await buildCampaignReport(
      { ...row, headline: 'Stories', org_name: 'Org', is_official: false, direction: null, support_count: 0, oppose_count: 0, created_at: '2026-10-01T00:00:00Z' } as never,
      new Date('2026-12-03T12:00:00Z').getTime(),
    );
    expect(report.reach.constituents).toBe(1);
  });

  it('the organization supporters list includes a campaign a teammate made', async () => {
    const { collectSupporters } = await import('@/lib/org-supporters');
    tables.org_supporters = [];
    tables.campaign_actions = [];
    tables.stories = [
      { id: 's1', campaign_id: 'st', status: 'active', revoked_at: null, storyteller_email: 'sam@gmail.com', storyteller_name: 'Sam', city: 'Reno', state: 'NV' },
    ];
    const { supporters } = await collectSupporters(({ from: (t: string) => query(t) }) as never, 'org-1');
    expect(supporters.map((s) => s.email)).toEqual(['sam@gmail.com']);
  });
});
