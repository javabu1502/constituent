import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockInsert = vi.fn();
const mockSelect = vi.fn();
const mockSingle = vi.fn();
// Refusal telemetry writes to its own table. Keeping it off mockInsert is
// what lets "no message was written" stay an honest assertion.
const mockRefusalInsert = vi.fn();

vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn((table: string) => ({
      insert: table === 'send_refusals' ? mockRefusalInsert : mockInsert,
      // The campaigns row the gate reads on the server.
      select: () => ({ eq: () => ({ single: async () => ({ data: mockCampaignRow, error: null }) }) }),
    })),
  })),
}));

let mockCampaignRow: Record<string, unknown> | null = null;
const mockGetUser = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mockGetUser } })),
}));

type OfficeQuotaOpts = { email?: string | null; userId?: string | null; officialId: string };
const mockOfficeQuota = vi.fn<(opts: OfficeQuotaOpts) => Promise<{ allowed: boolean; remaining: number }>>(
  async () => ({ allowed: true, remaining: 3 }),
);
vi.mock('@/lib/usage-quota', () => ({
  resolveUsageIdentity: vi.fn(async () => ({ userId: null, ipHash: 'test-hash' })),
  enforceOfficeSendQuota: (opts: OfficeQuotaOpts) => mockOfficeQuota(opts),
  hashIp: (ip: string) => `hash:${ip}`,
  enforceDailyQuota: (...args: unknown[]) => mockDailyQuota(...args),
}));
const mockDailyQuota = vi.fn(async (..._args: unknown[]) => ({ allowed: true, remaining: 59 }));

const mockEnqueue = vi.fn();
vi.mock('@/lib/cwc', () => ({
  enqueueCwcDeliveries: (...args: unknown[]) => mockEnqueue(...args),
}));

const mockRouter = vi.fn(async (_i?: unknown) => null as null | { source: 'router'; evidence: string });
vi.mock('@/lib/cwc/router-basis', () => ({ routerFederalBasis: (i: unknown) => mockRouter(i) }));

vi.mock('@/lib/turnstile', () => ({
  verifyTurnstile: vi.fn(() => Promise.resolve(true)),
}));

vi.mock('@/lib/env', () => ({
  env: () => ({
    ANTHROPIC_API_KEY: 'test-key',
    CLAUDE_MODEL: 'test-model',
    CONGRESS_API_KEY: 'test-key',
    SUPABASE_SECRET_KEY: 'test-key',
    NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon',
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: 'test-maps',
  }),
}));

const validBody = {
  advocate_name: 'John Doe',
  advocate_city: 'Sacramento',
  advocate_state: 'CA',
  legislator_name: 'Jane Smith',
  legislator_id: 'S001234',
  legislator_party: 'D',
  legislator_level: 'federal',
  legislator_chamber: 'senate',
  issue_area: 'Environment',
  issue_subtopic: 'Climate change',
  message_body: 'Test message body that is long enough',
  delivery_method: 'email' as const,
  delivery_status: 'sent' as const,
};

describe('POST /api/track-send', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSingle.mockResolvedValue({ data: { id: 'test-id' }, error: null });
    mockSelect.mockReturnValue({ single: mockSingle });
    mockInsert.mockReturnValue({ select: mockSelect });
    mockGetUser.mockResolvedValue({ data: { user: null } });
    process.env.TURNSTILE_SECRET_KEY = '';
  });

  it('returns 200 with success and shareId for valid request', async () => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.shareId).toBe('test-id');
  });

  it('returns 400 for invalid JSON', async () => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: 'not json',
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('returns 400 for Zod validation failure (missing legislator_name)', async () => {
    const { POST } = await import('../track-send/route');
    const { legislator_name: _, ...bodyWithout } = validBody;
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify(bodyWithout),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('accepts every delivery_method the clients emit (email, phone, webform, cwc)', async () => {
    const { POST } = await import('../track-send/route');
    for (const [i, delivery_method] of ['email', 'phone', 'webform', 'cwc'].entries()) {
      const req = new NextRequest('http://localhost/api/track-send', {
        method: 'POST',
        body: JSON.stringify({ ...validBody, delivery_method }),
        // distinct client IPs: the shared writeLimiter allows 10/min per IP
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.0.${i + 1}` },
      });
      expect((await POST(req)).status, delivery_method).toBe(200);
    }
  });

  describe('CWC hand-off outcome (flag on)', () => {
    const cwcBody = {
      ...validBody,
      delivery_method: 'cwc',
      delivery_status: 'cwc_submitted',
      federal_basis: { source: 'router', evidence: 'rule:bill' },
      cwc: { prefix: 'Mr.', street: '1 Main St', zip: '95814', email: 'john@example.com', subject: 'Please act on climate', senate_class: 1 },
    };
    const post = async (body: unknown, ip: string) => {
      const { POST } = await import('../track-send/route');
      const req = new NextRequest('http://localhost/api/track-send', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      });
      const res = await POST(req);
      return { status: res.status, data: await res.json() };
    };
    beforeEach(() => {
      process.env.CWC_DELIVERY_ENABLED = 'true';
      mockEnqueue.mockReset();
      mockRouter.mockReset();
      // The server's own router says federal unless a test says otherwise.
      mockRouter.mockResolvedValue({ source: 'router', evidence: 'rule:bill' });
    });
    afterEach(() => {
      delete process.env.CWC_DELIVERY_ENABLED;
    });

    it('reports queued when the content gate passes and the row is enqueued', async () => {
      mockEnqueue.mockResolvedValue({ enqueued: 1, held: 0, blockedKeys: [], existing: [], notFederalKeys: [] });
      const { status, data } = await post(cwcBody, '10.8.0.1');
      expect(status).toBe(200);
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      expect(data.cwc).toEqual({ status: 'queued' });
    });

    it('reports held / blocked from the content gate', async () => {
      mockEnqueue.mockResolvedValueOnce({ enqueued: 0, held: 1, blockedKeys: [], existing: [], notFederalKeys: [] });
      expect((await post(cwcBody, '10.8.0.2')).data.cwc).toEqual({ status: 'held' });
      mockEnqueue.mockResolvedValueOnce({ enqueued: 0, held: 0, blockedKeys: ['k'], existing: [], notFederalKeys: [] });
      expect((await post(cwcBody, '10.8.0.3')).data.cwc).toEqual({ status: 'blocked' });
    });

    it('says so when the letter was already in the queue, instead of reporting it queued', async () => {
      mockEnqueue.mockResolvedValueOnce({ enqueued: 0, held: 0, blockedKeys: [], notFederalKeys: [], existing: [{ messageKey: 'k', officeCode: 'SCA01', outcome: 'already_delivered' }] });
      expect((await post(cwcBody, '10.8.0.20')).data.cwc).toEqual({ status: 'already_delivered' });
      mockEnqueue.mockResolvedValueOnce({ enqueued: 0, held: 0, blockedKeys: [], notFederalKeys: [], existing: [{ messageKey: 'k', officeCode: 'SCA01', outcome: 'already_in_progress' }] });
      expect((await post(cwcBody, '10.8.0.21')).data.cwc).toEqual({ status: 'already_in_progress' });
    });

    it('a resend that was requeued reads as queued', async () => {
      mockEnqueue.mockResolvedValueOnce({ enqueued: 1, held: 0, blockedKeys: [], notFederalKeys: [], existing: [{ messageKey: 'k', officeCode: 'SCA01', outcome: 'requeued' }] });
      expect((await post(cwcBody, '10.8.0.22')).data.cwc).toEqual({ status: 'queued' });
    });

    it('a contact letter with no federal basis is NOT queued for Congress and says why', async () => {
      const { federal_basis: _drop, ...noBasis } = cwcBody as typeof cwcBody & { federal_basis?: unknown };
      void _drop;
      mockRouter.mockResolvedValueOnce(null);
      const { status, data } = await post({ ...noBasis, issue_area: 'zzz', issue_subtopic: 'zzz unknown', message_body: 'Please look into the thing that bothers me about zzz.' }, '10.8.0.30');
      expect(status).toBe(200);
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(data.cwc).toEqual({ status: 'not_federal', reason: 'no_basis' });
    });

    it('a basis from the client does not rescue a letter that reads as a city matter', async () => {
      const { data } = await post({ ...cwcBody, message_body: 'Dear Representative, the city council should repave Elm Street and fix trash pickup.' }, '10.8.0.31');
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(data.cwc).toEqual({ status: 'not_federal', reason: 'outside_federal' });
    });

    // A deep link that preselects a representative, and a restored draft, reach
    // the send step with Congress selected and NO routing decision. The server
    // decides from the issue itself, so the client's silence is never a pass.
    it('deep link / restored draft: no client basis, federal issue with positive evidence is queued', async () => {
      const { federal_basis: _d, ...noBasis } = cwcBody as typeof cwcBody & { federal_basis?: unknown };
      void _d;
      mockEnqueue.mockResolvedValueOnce({ enqueued: 1, held: 0, blockedKeys: [], notFederalKeys: [], existing: [] });
      mockRouter.mockResolvedValueOnce({ source: 'router', evidence: 'rule:medicare' });
      const { data } = await post({ ...noBasis, issue_area: 'Social Security', issue_subtopic: 'Medicare coverage for seniors', message_body: 'Please protect Medicare coverage for seniors.' }, '10.8.0.40');
      expect(data.cwc).toEqual({ status: 'queued' });
      expect(mockEnqueue.mock.calls[0][0][0].federalBasis).toMatchObject({ source: 'router', evidence: 'rule:medicare' });
      expect(mockRouter).toHaveBeenCalledTimes(1);
    });

    it('a FORGED browser basis is ignored: the server router says not federal, so nothing is queued', async () => {
      mockRouter.mockResolvedValue(null);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { data } = await post({ ...cwcBody, federal_basis: { source: 'router', evidence: 'rule:bill' }, issue_area: 'Potholes', issue_subtopic: 'potholes on my street', message_body: 'Please fix the potholes on my street.' }, '10.8.0.50');
      expect(mockRouter).toHaveBeenCalledTimes(1);
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(data.cwc).toEqual({ status: 'not_federal', reason: 'no_basis' });
      const line = warn.mock.calls.map((c) => String(c[1] ?? '')).find((l) => l.includes('federal_gate_client_disagrees'));
      expect(line).toBe(JSON.stringify({ event: 'federal_gate_client_disagrees', browser: 'federal', server: 'not_federal' }));
      warn.mockRestore();
    });

    it('an honest federal input still passes with the server basis, even with no browser basis', async () => {
      const { federal_basis: _d, ...noBasis } = cwcBody as typeof cwcBody & { federal_basis?: unknown };
      void _d;
      mockEnqueue.mockResolvedValueOnce({ enqueued: 1, held: 0, blockedKeys: [], notFederalKeys: [], existing: [] });
      mockRouter.mockResolvedValueOnce({ source: 'router', evidence: 'rule:casework_federal' });
      const { data } = await post({ ...noBasis, issue_area: 'VA claim', issue_subtopic: 'my VA disability claim is stuck', message_body: 'Please help with my VA disability claim.' }, '10.8.0.51');
      expect(data.cwc).toEqual({ status: 'queued' });
      expect(mockEnqueue.mock.calls[0][0][0].federalBasis).toMatchObject({ source: 'router', evidence: 'rule:casework_federal' });
    });

    describe('campaign letters read the campaigns row on the server', () => {
      const CID = '11111111-1111-4111-8111-111111111111';
      const camp = (target_level: string, bill_level: string | null = null) => { mockCampaignRow = { slug: 's', target_level, bill_level, bill_congress: null, bill_type: null, bill_number: null, direction: null, headline: 'h' }; };
      afterEach(() => { mockCampaignRow = null; });
      it('a federal campaign passes on its row and the router is not asked', async () => {
        camp('federal');
        mockEnqueue.mockResolvedValueOnce({ enqueued: 1, held: 0, blockedKeys: [], notFederalKeys: [], existing: [] });
        const { data } = await post({ ...cwcBody, campaign_id: CID }, '10.8.0.60');
        expect(data.cwc).toEqual({ status: 'queued' });
        expect(mockRouter).not.toHaveBeenCalled();
      });
      it('a state campaign is blocked even with a forged browser basis and a router that would say federal', async () => {
        camp('state');
        const { data } = await post({ ...cwcBody, campaign_id: CID }, '10.8.0.61');
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(data.cwc).toEqual({ status: 'not_federal', reason: 'campaign_not_federal' });
      });
      it('a both-level campaign with no federal bill needs the server router: federal passes, not federal is blocked', async () => {
        camp('both');
        mockEnqueue.mockResolvedValueOnce({ enqueued: 1, held: 0, blockedKeys: [], notFederalKeys: [], existing: [] });
        expect((await post({ ...cwcBody, campaign_id: CID }, '10.8.0.62')).data.cwc).toEqual({ status: 'queued' });
        expect(mockRouter).toHaveBeenCalledTimes(1);
        mockRouter.mockResolvedValueOnce(null);
        mockEnqueue.mockClear();
        expect((await post({ ...cwcBody, campaign_id: CID }, '10.8.0.63')).data.cwc).toEqual({ status: 'not_federal', reason: 'campaign_not_federal' });
        expect(mockEnqueue).not.toHaveBeenCalled();
      });
    });

    it('deep link / restored draft: no client basis and a local issue is not queued', async () => {
      const { federal_basis: _d, ...noBasis } = cwcBody as typeof cwcBody & { federal_basis?: unknown };
      void _d;
      mockRouter.mockResolvedValueOnce(null);
      const { data } = await post({ ...noBasis, issue_area: 'Potholes', issue_subtopic: 'potholes on my street', message_body: 'Please fix the potholes on my street.' }, '10.8.0.41');
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(data.cwc).toMatchObject({ status: 'not_federal' });
    });

    it('reports not_federal when the queue layer refuses the item', async () => {
      mockEnqueue.mockResolvedValueOnce({ enqueued: 0, held: 0, blockedKeys: [], notFederalKeys: ['k'], existing: [] });
      expect((await post(cwcBody, '10.8.0.32')).data.cwc).toEqual({ status: 'not_federal' });
    });

    it('reports skipped with the reason when the payload cannot be built (single-token name)', async () => {
      const { data } = await post({ ...cwcBody, advocate_name: 'Jared' }, '10.8.0.4');
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(data.cwc.status).toBe('skipped');
      expect(data.cwc.reason).toMatch(/last name/);
    });

    it('reports error when the enqueue throws, and still logs the message', async () => {
      mockEnqueue.mockRejectedValue(new Error('db down'));
      const { status, data } = await post(cwcBody, '10.8.0.5');
      expect(status).toBe(200);
      expect(data.cwc).toEqual({ status: 'error' });
    });

    it('never enqueues on an email/copy click even with a payload', async () => {
      const { data } = await post({ ...cwcBody, delivery_method: 'email', delivery_status: 'email_opened' }, '10.8.0.6');
      expect(mockEnqueue).not.toHaveBeenCalled();
      expect(data.cwc).toBeUndefined();
    });
  });

  it('accepts the cwc_submitted status with a cwc payload (flag off → logged, nothing enqueued)', async () => {
    delete process.env.CWC_DELIVERY_ENABLED;
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({
        ...validBody,
        delivery_method: 'cwc',
        delivery_status: 'cwc_submitted',
        cwc: { prefix: 'Mr.', street: '1 Main St', zip: '95814', email: 'john@example.com', subject: 'Please act on climate', senate_class: 1 },
      }),
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.0.9' },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    // the messages row never receives the street/zip/prefix
    const inserted = mockInsert.mock.calls[0][0];
    expect(JSON.stringify(inserted)).not.toContain('1 Main St');
    expect(inserted.delivery_method).toBe('cwc');
  });

  // The starter draft leaves a bracketed line where the person's words go.
  // A delivery that still carries it is refused before anything is stored.
  it.each([
    ['cwc_submitted', 'cwc', '[Add a sentence or two about why this matters to you and what you would like them to do.]'],
    ['webform_submitted', 'webform', '[Agregue una o dos oraciones sobre por qué esto le importa y qué le gustaría que hicieran.]'],
  ])('refuses a %s send whose text still has the starter placeholder', async (status, method, placeholder) => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({
        ...validBody,
        message_body: `Dear Senator,\n\nI support this.\n\n${placeholder}\n\nPlease vote yes.`,
        delivery_method: method,
        delivery_status: status,
        cwc: { prefix: 'Mr.', street: '1 Main St', zip: '95814', email: 'john@example.com', subject: 'Please act on climate', senate_class: 1 },
      }),
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.1.1' },
    });
    const res = await POST(req);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/bracketed line/);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('does not apply the placeholder check to a send the person makes themselves', async () => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({
        ...validBody,
        message_body: 'I support this. [Add a sentence or two about why this matters to you and what you would like them to do.]',
        delivery_status: 'email_opened',
      }),
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.1.2' },
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
  });

  it('caps anonymous deliveries that arrive with no CAPTCHA token', async () => {
    mockDailyQuota.mockResolvedValueOnce({ allowed: false, remaining: 0 });
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({
        ...validBody,
        delivery_method: 'cwc',
        delivery_status: 'cwc_submitted',
        cwc: { prefix: 'Mr.', street: '1 Main St', zip: '95814', email: 'cap@example.com', subject: 'Please act on climate', senate_class: 1 },
      }),
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.0.10' },
    });
    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(mockDailyQuota).toHaveBeenCalledWith(expect.anything(), 'deliver_without_captcha', expect.anything());
  });

  it('does not apply the tokenless cap when a CAPTCHA token is present', async () => {
    mockDailyQuota.mockClear();
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({
        ...validBody,
        turnstileToken: 'tok',
        delivery_method: 'cwc',
        delivery_status: 'cwc_submitted',
        cwc: { prefix: 'Mr.', street: '1 Main St', zip: '95814', email: 'tok@example.com', subject: 'Please act on climate', senate_class: 1 },
      }),
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.0.11' },
    });
    await POST(req);
    expect(mockDailyQuota).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid delivery_method', async () => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({ ...validBody, delivery_method: 'pigeon' }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('returns 500 on Supabase insert error', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { message: 'Insert failed' } });

    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(500);
  });

  it('returns 403 when anonymous Turnstile verification fails', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret';
    const { verifyTurnstile } = await import('@/lib/turnstile');
    vi.mocked(verifyTurnstile).mockResolvedValueOnce(false);

    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify(validBody),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
  });

  it('accepts optional fields (advocate_email, user_id)', async () => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({
        ...validBody,
        advocate_email: 'john@example.com',
        user_id: '550e8400-e29b-41d4-a716-446655440000',
      }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
  });

  it('does NOT store the message text for anonymous senders', async () => {
    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify(validBody), // no user_id → anonymous
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const inserted = mockInsert.mock.calls[0][0];
    expect(inserted.message_body).toBe('');
    // Trend metadata is still recorded
    expect(inserted.issue_area).toBe('Environment');
    expect(inserted.advocate_state).toBe('CA');
    expect(inserted.user_id).toBeNull();
  });

  it('stores the message text for a verified signed-in sender', async () => {
    const userId = '550e8400-e29b-41d4-a716-446655440000';
    mockGetUser.mockResolvedValue({ data: { user: { id: userId } } });

    const { POST } = await import('../track-send/route');
    const req = new NextRequest('http://localhost/api/track-send', {
      method: 'POST',
      body: JSON.stringify({ ...validBody, user_id: userId }),
      headers: { 'Content-Type': 'application/json' },
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const inserted = mockInsert.mock.calls[0][0];
    expect(inserted.message_body).toBe(validBody.message_body);
    expect(inserted.user_id).toBe(userId);
  });

  /**
   * The 7-day cooldown only ever ran for signed-in users, so the anonymous
   * campaign flow had no per-office limit. The delivery dedupe does not
   * provide one either: it keys on the exact body, so a one-character edit
   * produces a new key and a real second delivery to the office.
   */
  describe('per-office daily cap', () => {
    const makeReq = (b: unknown) =>
      new NextRequest('http://localhost/api/track-send', {
        method: 'POST',
        body: JSON.stringify(b),
        headers: { 'Content-Type': 'application/json' },
      });

    const cwcBody = {
      ...validBody,
      delivery_method: 'cwc' as const,
      delivery_status: 'cwc_submitted' as const,
      cwc: {
        prefix: 'Mr.' as const,
        street: '123 Main St',
        zip: '89501',
        email: 'flood@example.com',
        subject: 'Please vote no on this bill',
      },
    };

    it('counts an anonymous congressional send against the sender, not the network', async () => {
      const { POST } = await import('../track-send/route');
      await POST(makeReq(cwcBody));
      expect(mockOfficeQuota).toHaveBeenCalledWith({
        email: 'flood@example.com',
        userId: null,
        officialId: 'S001234',
      });
    });

    it('records why a refused send never became a message', async () => {
      // Every refusal path used to be a console line only, so the gap between
      // drafts and sends was unmeasurable from the database.
      const { POST } = await import('../track-send/route');
      mockOfficeQuota.mockResolvedValueOnce({ allowed: false, remaining: 0 });
      const res = await POST(makeReq(cwcBody));
      expect(res.status).toBe(429);
      expect(mockInsert).not.toHaveBeenCalled();
      expect(mockRefusalInsert).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'office_quota', status: 429, legislator_id: validBody.legislator_id }),
      );
    });

    it('refuses a send once the office is at its daily limit, and stores nothing', async () => {
      mockOfficeQuota.mockResolvedValueOnce({ allowed: false, remaining: 0 });
      const { POST } = await import('../track-send/route');
      const res = await POST(makeReq(cwcBody));
      expect(res.status).toBe(429);
      expect(mockInsert).not.toHaveBeenCalled();
      expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it('is not fooled by editing the message, because it counts sends and not text', async () => {
      const { POST } = await import('../track-send/route');
      await POST(makeReq({ ...cwcBody, message_body: 'Original wording of the letter here.' }));
      await POST(makeReq({ ...cwcBody, message_body: 'Original wording of the letter here!' }));
      // Same sender, same office, both counted.
      expect(mockOfficeQuota).toHaveBeenCalledTimes(2);
      for (const call of mockOfficeQuota.mock.calls) {
        expect(call[0]).toMatchObject({ email: 'flood@example.com', officialId: 'S001234' });
      }
    });

    it('leaves a message the person sends from their own mail app alone', async () => {
      const { POST } = await import('../track-send/route');
      await POST(makeReq({ ...validBody, delivery_status: 'email_opened' as const }));
      expect(mockOfficeQuota).not.toHaveBeenCalled();
    });
  });
});
