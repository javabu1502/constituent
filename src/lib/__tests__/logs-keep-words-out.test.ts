/**
 * The privacy policy says that without an account the address is not stored and the text of what was written is not stored.
 * Server logs are retained by the host, so a log line must never carry either. Invented people only; the model is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let bodies: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') return '{"unsupported":[],"stance_ok":true}';
      const body = bodies[0];
      return JSON.stringify({ body, subject: '', opening: 'I am writing as your constituent about meals.', ask: 'Please support the county meal program.', jurisdiction: { federal: 0, state: 0, local: 2 }, jurisdiction_reason: 'The county funds it.', federal_chamber: 'both' });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { geocodeAddress } from '@/lib/geocode';
import { apiErrorSummary, errInfo, dbErr } from '@/lib/safe-log';

const campaign = { headline: 'Keep senior meals', description: 'Keep meals five days a week.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: null, bill_title: null, stage_goal: null, bill_level: null, target_level: 'local' };
const said = ['My aunt Wilhelmina Pruitt is 91 and gets these meals at Quillfeather Lane.', 'Last winter she fell and the driver found her, I think it was February or March.'];
// An invented statistic nobody gave (cut by the checks) and a dash (repaired in code), both inside the person's own story.
const INVENTED = 'Studies show 73 percent of homebound seniors in Pruitt County skip meals without delivery. As the saying goes, "a county that forgets its elders forgets itself."';
const DASHED = `I want the county to keep home-delivered meals at five days a week. My aunt Wilhelmina Pruitt is 91 and receives these meals at Quillfeather Lane. Last winter she fell, and the driver was the one who found her — it was February or March. ${INVENTED}`;

const FORBIDDEN = ['Wilhelmina', 'Pruitt', 'Quillfeather', 'Studies show', '73 percent', 'forgets its elders', 'driver was the one who found her', 'February or March'];

function logged(spies: ReturnType<typeof vi.spyOn>[]): string {
  return spies.flatMap((s) => s.mock.calls).map((args) => args.map((a: unknown) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ')).join('\n');
}

describe('server logs carry no personal text', () => {
  let spies: ReturnType<typeof vi.spyOn>[];
  beforeEach(() => {
    spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('a corrected letter logs which rule fired and how long, never the sentence', async () => {
    bodies = [DASHED];
    const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said.join(' '), interview } as never, campaign as never);
    expect(res.status).toBe(200);
    const text = logged(spies);
    expect(text).toContain('[generate-core]');
    for (const w of FORBIDDEN) expect(text, `log carried "${w}"`).not.toContain(w);
  });

  it('a failed state-district lookup logs no street, and a thrown lookup logs no address', async () => {
    const street = '4417 Quillfeather Lane';
    const geo = { result: { addressMatches: [{ matchedAddress: street, addressComponents: { streetName: 'QUILLFEATHER LN', city: 'PRUITTVILLE', zip: '00000' }, coordinates: { x: 1, y: 2 }, geographies: { 'Congressional Districts': [{ BASENAME: '1', CDSESSN: '119' }] } }] } };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => geo })
      .mockRejectedValueOnce(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchMock);
    await geocodeAddress(street, 'Pruittville', 'NV', '00000');
    const failed = await geocodeAddress(street, 'Pruittville', 'NV', '00000');
    vi.unstubAllGlobals();
    expect('error' in failed).toBe(true);
    const text = logged(spies);
    expect(text).toContain('[geocode] Unresolved state district');
    for (const w of ['Quillfeather', 'QUILLFEATHER', '4417', 'Pruittville']) expect(text, `log carried "${w}"`).not.toContain(w);
  });
});

describe('safe-log helpers', () => {
  it('keeps an API error to its type and a scrubbed message', () => {
    const body = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'bad input "Wilhelmina Pruitt lives at 4417 Quillfeather Lane" for wilma@example.org' } });
    const s = apiErrorSummary(body);
    expect(s).toContain('invalid_request_error');
    for (const w of ['Wilhelmina', 'Quillfeather', 'wilma@example.org']) expect(s).not.toContain(w);
    expect(apiErrorSummary('Wilhelmina not json')).not.toContain('Wilhelmina');
  });
  it('drops the text a SyntaxError quotes, and a database error\'s details', () => {
    let e: unknown;
    try { JSON.parse('{"body": "Wilhelmina Pruitt'); } catch (x) { e = x; }
    expect(errInfo(e)).toBe('SyntaxError');
    expect(dbErr({ code: '23505', message: 'duplicate key value violates unique constraint "x"', details: 'Key (email)=(wilma@example.org) already exists.' })).not.toContain('wilma');
  });
});
