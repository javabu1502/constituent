import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const selectCalls: string[] = [];
let rows: Record<string, unknown>[] = [];
let failWithExtra = false;

vi.mock('@/lib/org-context', () => ({ canActForCampaign: vi.fn(async () => true) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } })) }));
vi.mock('@/lib/legislators', () => ({ findSenators: () => [] }));
vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === 'campaigns') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'c1', slug: 's', creator_id: 'u1', org_user_id: null, campaign_type: 'storytelling', parent_campaign_id: 'p1' }, error: null }) }) }) };
      }
      return {
        select: (cols: string) => {
          selectCalls.push(cols);
          const hasExtra = /summary/.test(cols);
          const result = failWithExtra && hasExtra
            ? { data: null, error: { code: '42703', message: 'column stories.summary does not exist' } }
            : { data: rows.map((r) => (hasExtra ? r : { ...r, summary: undefined, pull_quote: undefined })), error: null };
          return { eq: () => ({ eq: () => ({ order: async () => result }) }) };
        },
      };
    },
  })),
}));

const story = {
  created_at: '2026-12-01T00:00:00Z', attribution_level: 'named', storyteller_name: 'Jane', city: 'Reno', state: 'NV', storyteller_email: null,
  title: 'T', body: 'Body text', body_en: null, consent_usage_snapshot: { granted_uses: ['shared_with_legislators'] }, shared_reps: null,
  summary: 'A Reno parent lost a slot.', pull_quote: 'We got one week notice.',
};

const get = async () => {
  const { GET } = await import('../campaigns/[slug]/stories/export/route');
  const res = await GET(new NextRequest('http://localhost/api/campaigns/s/stories/export'), { params: Promise.resolve({ slug: 's' }) });
  return { status: res.status, text: await res.text() };
};

describe('stories CSV export: summary and quote', () => {
  beforeEach(() => { selectCalls.length = 0; rows = [story]; failWithExtra = false; });

  it('has Summary and Quote columns with the values', async () => {
    const { status, text } = await get();
    expect(status).toBe(200);
    const header = text.split('\n')[0];
    expect(header).toMatch(/Story title,Summary,Quote,Story/);
    expect(text).toContain('A Reno parent lost a slot.');
    expect(text).toContain('We got one week notice.');
  });

  it('still exports, with empty columns, before the migration has run', async () => {
    failWithExtra = true;
    const { status, text } = await get();
    expect(status).toBe(200);
    expect(selectCalls).toHaveLength(2);
    expect(selectCalls[1]).not.toMatch(/summary/);
    expect(text.split('\n')[0]).toMatch(/Summary,Quote/);
    expect(text).not.toContain('A Reno parent lost a slot.');
  });

  it('withholds both for a story that granted no use', async () => {
    rows = [{ ...story, consent_usage_snapshot: { granted_uses: [] } }];
    const { text } = await get();
    expect(text).not.toContain('A Reno parent lost a slot.');
    expect(text).not.toContain('We got one week notice.');
  });
});
