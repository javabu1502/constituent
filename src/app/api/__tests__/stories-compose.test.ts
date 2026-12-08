// These tests count and script the writer's own model calls. The fact list is a separate call made before it, with its
// own tests (story-facts.test.ts), so it is switched off here.
process.env.STORY_FACT_LIST = 'off';

import { systemText } from '@/lib/system-blocks';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * POST /api/stories/compose: the draft check, the "Rather not say" exclusion,
 * localized refusals, and the notes a storyteller gets when a problem
 * survives the corrective retry (10-23 audit).
 */

vi.mock('@/lib/rate-limit', () => ({
  chatLimiter: { check: vi.fn(() => ({ success: true })) },
  getClientIp: vi.fn(() => '127.0.0.1'),
}));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstile: vi.fn(() => Promise.resolve(true)) }));
vi.mock('@/lib/usage-quota', () => ({
  enforceDailyQuota: vi.fn(async () => ({ allowed: true, remaining: 10 })),
  resolveUsageIdentity: vi.fn(async () => ({ userId: null, ipHash: 'h' })),
}));

const mockCampaign = vi.fn(async () => ({ data: { language: 'en', org_name: 'Children\'s Cabinet', headline: 'Child care stories' } as { language: string; org_name: string | null; headline: string } | null }));
vi.mock('@/lib/supabase', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn(() => ({ select: () => ({ eq: () => ({ single: mockCampaign }), in: () => ({ single: mockCampaign }) }) })),
  })),
}));

const mockCallClaude = vi.fn();
vi.mock('@/lib/claude', () => ({
  callClaude: (...a: unknown[]) => mockCallClaude(...a),
  extractJSON: (t: string) => JSON.parse(t),
  deDash: (s: string) => s,
}));

const composeCalls = () => mockCallClaude.mock.calls.filter((c) => (c[3] as { feature?: string } | undefined)?.feature !== 'story-title-check');
const titleCalls = () => mockCallClaude.mock.calls.filter((c) => (c[3] as { feature?: string } | undefined)?.feature === 'story-title-check');

const words = (n: number, w = 'word') => new Array(n).fill(w).join(' ');
const teller = `I run a small child care program in reno. ${words(30, 'care')} Rent went up and I pay 1200 now. I want help with the cost.`;
const draftOf = (body: string, notes: string[] = []) => JSON.stringify({ title: 'Child care costs', body, notes });

function req(body: unknown) {
  return new Request('http://localhost/api/stories/compose', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
}

describe('POST /api/stories/compose', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ANTHROPIC_API_KEY = 'test-key';
    delete process.env.TURNSTILE_SECRET_KEY;
    mockCampaign.mockResolvedValue({ data: { language: 'en', org_name: "Children's Cabinet", headline: 'Child care stories' } });
  });

  it('returns a clean draft with the model notes only', async () => {
    const clean = 'I run a small child care program in Reno. Rent went up and I pay 1200 now. I want help with the cost.';
    mockCallClaude.mockResolvedValue(draftOf(clean, ['I left out the line about the bus.', 'About how many children are in your program?']));
    const { POST } = await import('../stories/compose/route');
    const res = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: teller }] }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(composeCalls()).toHaveLength(1);
    // A note that talks about the writer is dropped; a single question about a missing specific stays.
    expect(data.notes).toEqual(['About how many children are in your program?']);
  });

  it('retries once with the problems, then ships the draft with a note per surviving problem', async () => {
    const bad = `${words(160, 'care')}. I pay 1200 and my daughter Maria pays 1500 every day in Carson City.`;
    mockCallClaude.mockResolvedValue(draftOf(bad));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { POST } = await import('../stories/compose/route');
    const res = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: teller }] }));
    expect(res.status).toBe(200);
    expect(composeCalls()).toHaveLength(2);
    expect(systemText(mockCallClaude.mock.calls[1][0])).toMatch(/YOUR PREVIOUS DRAFT HAD THESE PROBLEMS/);
    const data = await res.json();
    // The teller gave an ask and the draft has none: it goes back in their words, after the draft, which is otherwise untouched.
    expect(data.body).toBe(`${bad}\n\nI want help with the cost.`);
    expect(data.notes.join(' ')).toMatch(/Check these numbers; you did not write them in the interview: 1500/);
    // A frequency word is a judgement call, never shown (round 9: false in 3 of 12 stories).
    expect(data.notes.join(' ')).not.toMatch(/how often/);
    expect(data.notes.join(' ')).toMatch(/Check these names or places; you did not mention them: Maria, Carson, City/);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('the common path costs one small title check besides the compose call', async () => {
    mockCallClaude.mockResolvedValue(draftOf('I run a small child care program in Reno. I pay 1200 now. I want help with the cost.'));
    const { POST } = await import('../stories/compose/route');
    await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: teller }] }));
    expect(composeCalls()).toHaveLength(1);
    expect(titleCalls()).toHaveLength(1);
  });

  it('does not retry a short faithful draft for being short, and tells the model there is no minimum', async () => {
    mockCallClaude.mockResolvedValue(draftOf('I run a small child care program in Reno. I pay 1200 now. I want help with the cost.'));
    const { POST } = await import('../stories/compose/route');
    const res = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: teller }] }));
    expect(res.status).toBe(200);
    expect(composeCalls()).toHaveLength(1);
    const sys = systemText(mockCallClaude.mock.calls[0][0]);
    expect(sys).toMatch(/300 words at most, with no minimum/);
    expect(sys).toMatch(/Do not compress/);
    expect(sys).not.toMatch(/too short|1\.5/);
  });

  it('names a sentence that adds something once, and code never deletes it', async () => {
    const withExtra = 'I run a small child care program in Reno. I pay 1200 now. That is a real weight on a fixed income and a burden for my family. I want help with the cost.';
    mockCallClaude.mockResolvedValue(draftOf(withExtra));
    const { POST } = await import('../stories/compose/route');
    const res = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: teller }] }));
    const data = await res.json();
    expect(composeCalls()).toHaveLength(2);
    expect(systemText(mockCallClaude.mock.calls[1][0])).toContain('That is a real weight on a fixed income');
    // One retry named it; the model repeated it; the sentence ships. No code path removes a sentence.
    expect(data.body).toContain('I pay 1200 now.');
    expect(data.body).toContain('I want help with the cost.');
  });

  it('a reply that is a description, not a request: the model judges the ask, an invented ask is named once and the story ends on their facts when the model obeys', async () => {
    const messages = [
      { role: 'assistant', content: 'Tell us about child care.' },
      { role: 'user', content: `I run a small child care program in Reno. ${words(30, 'care')} Rent went up and I pay 1200 now.` },
      { role: 'assistant', content: 'What do you want decision-makers to understand or do about this?' },
      { role: 'user', content: 'We still have the room sitting empty with the cribs in it.' },
    ];
    mockCallClaude
      .mockResolvedValueOnce(JSON.stringify({ title: 'Child care costs', body: 'I run a small child care program in Reno. I pay 1200 now. The room is still empty with the cribs in it. I want decision-makers to understand that the problem is a wage problem.', ask: null, notes: [] }))
      .mockResolvedValueOnce(JSON.stringify({ title: 'Child care costs', body: 'I run a small child care program in Reno. I pay 1200 now. The room is still empty with the cribs in it.', ask: null, notes: [] }));
    const { POST } = await import('../stories/compose/route');
    const res = await POST(req({ campaignSlug: 'cc', messages }));
    const data = await res.json();
    expect(systemText(mockCallClaude.mock.calls[0][0])).toMatch(/Judge it and put the result in "ask"/);
    expect(composeCalls()).toHaveLength(2);
    expect(systemText(mockCallClaude.mock.calls[1][0])).toMatch(/gave no ask/);
    expect(data.body).not.toMatch(/decision-makers/);
    expect(data.body.trim().endsWith('with the cribs in it.')).toBe(true);
  });

  it('a bare decline is decided by code alone: the model is told they gave no ask', async () => {
    const messages = [
      { role: 'assistant', content: 'Tell us about child care.' },
      { role: 'user', content: `I run a small child care program in Reno. ${words(30, 'care')} Rent went up and I pay 1200 now.` },
      { role: 'assistant', content: 'What do you want decision-makers to understand or do about this?' },
      { role: 'user', content: 'I dont know' },
    ];
    mockCallClaude.mockResolvedValue(JSON.stringify({ title: 'Child care costs', body: 'I run a small child care program in Reno. I pay 1200 now.', ask: null, notes: [] }));
    const { POST } = await import('../stories/compose/route');
    await POST(req({ campaignSlug: 'cc', messages }));
    expect(systemText(mockCallClaude.mock.calls[0][0])).toMatch(/They gave no ask/);
  });

  it('writes the notes and the refusal in Spanish for a Spanish campaign', async () => {
    mockCampaign.mockResolvedValue({ data: { language: 'es', org_name: null, headline: 'Historias' } });
    const { POST } = await import('../stories/compose/route');
    const short = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: 'Pago mucho por el cuidado.' }] }));
    expect(short.status).toBe(422);
    expect((await short.json()).error).toMatch(/Comparta un poco más primero/);

    const tellerEs = `Tengo una hija y pago 900 al mes por el cuidado. ${words(30, 'cuidado')} Quiero ayuda con el costo.`;
    mockCallClaude.mockResolvedValue(draftOf(`${words(160, 'cuidado')} Mi hijo necesita cuidado y pago 900.`));
    const res = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: tellerEs }] }));
    const data = await res.json();
    expect(data.notes.join(' ')).toMatch(/Revise estas palabras de familia; no coinciden con lo que usted dijo: hijo/);
  });

  it('does not count "Rather not say" toward the 30 teller words', async () => {
    const { POST } = await import('../stories/compose/route');
    const messages = new Array(10).fill(null).flatMap((_, i) => [
      { role: 'assistant', content: `Question ${i}?` },
      { role: 'user', content: 'I’d rather not say.' },
    ]);
    const res = await POST(req({ campaignSlug: 'cc', messages }));
    expect(res.status).toBe(422);
    expect(mockCallClaude).not.toHaveBeenCalled();
  });

  it('still composes when the campaign lookup fails', async () => {
    mockCampaign.mockRejectedValueOnce(new Error('db down'));
    mockCallClaude.mockResolvedValue(draftOf(`${words(170, 'care')} I pay 1200.`));
    const { POST } = await import('../stories/compose/route');
    const res = await POST(req({ campaignSlug: 'cc', messages: [{ role: 'user', content: teller }] }));
    expect(res.status).toBe(200);
  });
});
