import { describe, it, expect, vi, beforeEach } from 'vitest';
import { query, tables, type Row } from './fake-db';

/**
 * Two organization downloads.
 *
 * Supporters: a teammate acts for the organization, so the export has to check
 * the organization, the way the supporters page does, not the signed-in
 * person's own profile.
 *
 * Letters: the file is the counted rows with plain words, with no drafts.
 */

let signedIn: { id: string } | null = { id: 'teammate' };
const orgOf: Record<string, string> = { teammate: 'org' };

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn } }) } }),
}));
vi.mock('@/lib/org-context', () => ({
  resolveOrgContext: async (userId: string) => ({ orgUserId: orgOf[userId] ?? userId, role: 'member', onTeam: !!orgOf[userId] }),
  canActForCampaign: async () => true,
}));
vi.mock('@/lib/org-supporters', () => ({
  collectSupporters: vi.fn(async (_db: unknown, orgUserId: string) => ({
    supporters:
      orgUserId === 'org'
        ? [{ email: 'a@x.org', name: 'Ann', city: 'Reno', state: 'NV', upperDistrict: null, lowerDistrict: null, sources: new Set(['acted']) }]
        : [],
  })),
}));

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  signedIn = { id: 'teammate' };
  tables.profiles = [
    { user_id: 'org', account_type: 'organization', org_slug: 'acme', org_name: 'Acme' },
    { user_id: 'teammate', account_type: 'constituent', org_slug: null, org_name: null },
    { user_id: 'stranger', account_type: 'constituent', org_slug: null, org_name: null },
  ];
  tables.email_suppressions = [];
});

describe('supporters export', () => {
  it("lets a teammate download their organization's list", async () => {
    const { GET } = await import('@/app/api/org/supporters/export/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('a@x.org');
    expect(res.headers.get('Content-Disposition')).toContain('acme-supporters-');
  });

  it('still refuses someone who is not an organization and not on a team', async () => {
    signedIn = { id: 'stranger' };
    const { GET } = await import('@/app/api/org/supporters/export/route');
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('still refuses someone who is signed out', async () => {
    signedIn = null;
    const { GET } = await import('@/app/api/org/supporters/export/route');
    expect((await GET()).status).toBe(401);
  });
});

describe('letters export', () => {
  function msg(id: string, status: string, extra: Row = {}): Row {
    return {
      id,
      campaign_id: 'p',
      advocate_name: 'Person ' + id,
      advocate_email: id + '@x.org',
      advocate_city: 'Reno',
      advocate_state: 'NV',
      delivery_status: status,
      delivery_method: 'cwc',
      legislator_id: 'L1',
      legislator_name: 'Sen. One',
      legislator_party: 'Democratic',
      legislator_level: 'federal',
      legislator_chamber: 'senate',
      message_intent: null,
      created_at: '2026-11-20T10:00:00Z',
      ...extra,
    };
  }

  it('drops drafts and our own sends, and prints plain words, not stored codes', async () => {
    tables.campaigns = [{ id: 'p', slug: 'hb-1', creator_id: 'org', org_user_id: 'org', parent_campaign_id: null }];
    tables.messages = [
      msg('1', 'cwc_delivered'),
      msg('2', 'cwc_refused'),
      msg('3', 'email_opened', { delivery_method: 'email', legislator_level: 'state', legislator_chamber: 'upper' }),
      msg('4', 'called', { delivery_method: 'phone' }),
      msg('5', 'drafted'),
      msg('6', 'initiated'),
      msg('7', 'email_opened', { advocate_email: 'jvbusker@gmail.com' }),
    ];
    const { GET } = await import('@/app/api/campaigns/[slug]/messages/export/route');
    const { NextRequest } = await import('next/server');
    const res = await GET(new NextRequest('http://x/api/campaigns/hb-1/messages/export'), {
      params: Promise.resolve({ slug: 'hb-1' }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text.replace('﻿', '').split('\r\n');
    // Header, then delivered, refused, own email, call. No drafts, no starts, no test send.
    expect(lines).toHaveLength(5);
    for (const code of ['cwc_delivered', 'cwc_refused', 'email_opened', 'drafted', 'initiated', 'called', 'upper', 'senate', 'federal', ',cwc,', ',email,', ',phone,']) {
      expect(text).not.toContain(code);
    }
    expect(text).toContain('Delivered to Congress');
    expect(text).toContain('Address could not be verified');
    expect(text).toContain('Opened in their email app');
    expect(text).toContain('Called the office');
    expect(text).toContain('Federal');
    expect(text).toContain('Senate');
    expect(text).toContain('By phone');
  });
});
