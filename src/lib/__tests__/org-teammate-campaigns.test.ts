import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * A campaign a teammate created has the teammate as creator_id and the
 * organization as org_user_id. The org report, the legislator view and the org
 * assistant used to select on creator_id alone and so left it out.
 */

const ORG = 'org-owner';
const TEAMMATE = 'user-teammate';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};

/** Just enough of the query builder, with real eq / or / in filtering. */
function fakeDb() {
  const make = (name: string) => {
    let rows = [...(tables[name] ?? [])];
    const b: Record<string, unknown> = {};
    const self = () => b;
    b.select = self;
    b.order = self;
    b.limit = self;
    b.is = self;
    b.eq = (col: string, val: unknown) => { rows = rows.filter((r) => r[col] === val); return b; };
    b.in = (col: string, vals: unknown[]) => { rows = rows.filter((r) => vals.includes(r[col])); return b; };
    b.or = (expr: string) => {
      const parts = expr.split(',').map((p) => p.split('.eq.'));
      rows = rows.filter((r) => parts.some(([col, val]) => r[col] === val));
      return b;
    };
    b.range = (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null });
    b.single = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
    return b;
  };
  return { from: make };
}

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => fakeDb() }));

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.org_members = [{ member_user_id: TEAMMATE, org_user_id: ORG, role: 'member' }];
  tables.campaigns = [
    { id: 'c-own', slug: 'own', headline: 'Made by the owner', campaign_type: 'advocacy', status: 'active', creator_id: ORG, org_user_id: ORG, parent_campaign_id: null, created_at: '2026-01-01' },
    { id: 'c-team', slug: 'by-teammate', headline: 'Made by a teammate', campaign_type: 'advocacy', status: 'active', creator_id: TEAMMATE, org_user_id: ORG, parent_campaign_id: null, created_at: '2026-02-01' },
    { id: 'c-other', slug: 'other-org', headline: 'Another organization', campaign_type: 'advocacy', status: 'active', creator_id: 'someone-else', org_user_id: 'someone-else', parent_campaign_id: null, created_at: '2026-03-01' },
  ];
});

describe('orgCampaignsFilter', () => {
  it('matches both the organization and the author', async () => {
    const { orgCampaignsFilter } = await import('../org-context');
    expect(orgCampaignsFilter('abc')).toBe('org_user_id.eq.abc,creator_id.eq.abc');
  });
});

describe('org assistant tools', () => {
  it('lists a teammate-created campaign for the organization, and not another org\'s', async () => {
    const { runOrgTool } = await import('../org-assistant/tools');
    const db = fakeDb() as never;
    // Acting as the teammate and as the owner give the same organization's list.
    for (const userId of [TEAMMATE, ORG]) {
      const out = (await runOrgTool('list_campaigns', {}, { db, userId })) as { campaigns: Array<{ slug: string }> };
      const slugs = out.campaigns.map((c) => c.slug).sort();
      expect(slugs).toEqual(['by-teammate', 'own']);
    }
  });

  it('lets the owner read a campaign a teammate created', async () => {
    const { runOrgTool } = await import('../org-assistant/tools');
    const db = fakeDb() as never;
    const out = (await runOrgTool('campaign_detail', { slug: 'by-teammate' }, { db, userId: ORG })) as { slug?: string; error?: string };
    expect(out.error).toBeUndefined();
    expect(out.slug).toBe('by-teammate');
  });

  it('still refuses another organization\'s campaign', async () => {
    const { runOrgTool } = await import('../org-assistant/tools');
    const db = fakeDb() as never;
    const out = (await runOrgTool('campaign_detail', { slug: 'other-org' }, { db, userId: ORG })) as { error?: string };
    expect(out.error).toMatch(/No campaign/);
  });
});

describe('org report and legislator views', () => {
  const collect = (node: unknown): string => JSON.stringify(node, (k, v) => (typeof v === 'function' || (k === 'type' && typeof v === 'object') || k === '_owner' ? undefined : v));

  it('the org report includes a campaign a teammate created', async () => {
    const { OrgReportView } = await import('../../components/dashboard/OrgReportView');
    const tree = await OrgReportView({ orgUserId: ORG, fallbackOrgName: 'Org' });
    const text = collect(tree);
    expect(text).toContain('Made by a teammate');
    expect(text).toContain('Made by the owner');
    expect(text).not.toContain('Another organization');
  });

  it('the legislator view includes a campaign a teammate created', async () => {
    tables.messages = [];
    const { LegislatorIntelView } = await import('../../components/dashboard/LegislatorIntelView');
    const tree = await LegislatorIntelView({ orgUserId: ORG, legislatorId: 'L000000' });
    const text = collect(tree);
    expect(text).not.toContain('Another organization');
    expect(text).toContain('Made by a teammate');
  });
});

describe('a campaign made of actions', () => {
  beforeEach(() => {
    tables.campaigns.push(
      { id: 'c-topic', slug: 'team-topic', headline: 'Topic by a teammate', campaign_type: 'topic', status: 'active', creator_id: TEAMMATE, org_user_id: ORG, parent_campaign_id: null, created_at: '2026-04-01' },
      { id: 'c-topic-story', slug: 'team-topic-stories', headline: 'Stories under it', campaign_type: 'storytelling', status: 'active', creator_id: ORG, org_user_id: ORG, parent_campaign_id: 'c-topic', created_at: '2026-04-02' },
    );
  });

  it('the owner and the teammate can both act for the topic and its actions', async () => {
    const { canActForCampaign } = await import('../org-context');
    for (const slug of ['team-topic', 'team-topic-stories']) {
      const row = tables.campaigns.find((c) => c.slug === slug) as { creator_id: string; org_user_id: string };
      expect(await canActForCampaign(ORG, row)).toBe(true);
      expect(await canActForCampaign(TEAMMATE, row)).toBe(true);
      expect(await canActForCampaign('stranger', row)).toBe(false);
    }
  });

  it('the org report includes a topic a teammate created', async () => {
    const { OrgReportView } = await import('../../components/dashboard/OrgReportView');
    const tree = await OrgReportView({ orgUserId: ORG, fallbackOrgName: 'Org' });
    const text = JSON.stringify(tree, (k, v) => (typeof v === 'function' || (k === 'type' && typeof v === 'object') || k === '_owner' ? undefined : v));
    expect(text).toContain('Topic by a teammate');
  });
});
