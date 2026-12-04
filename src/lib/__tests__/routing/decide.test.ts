import { describe, expect, it, vi } from 'vitest';
import { classifyAsk, CLASSIFY_MAX_TOKENS, doubleCheck, parseCheck, parseClassification } from '@/lib/routing/classify';
import { decideRouting, resolveRouting } from '@/lib/routing';
import type { Classification, CheckResult, ModelFn, RouteInput } from '@/lib/routing/types';

const input: RouteInput = { issue: 'the economy', state: 'NV', localBodies: ['city', 'county', 'school'] };
const ok = (o: object) => JSON.stringify({ power: 'p', level: 'state', chamber: null, confidence: 'high', reason: 'the legislature sets the rules', ...o });
const reply = (text: string, stopReason: string | null = 'end_turn'): ModelFn => vi.fn(async () => ({ text, stopReason }));

describe('classifyAsk', () => {
  it('uses a rule and makes no model call', async () => {
    const m = reply(ok({ body: 'state_legislature' }));
    const r = await classifyAsk({ issue: 'x', ask: 'Vote yes on SB 214.' }, m);
    expect(r).toMatchObject({ ok: true, source: 'rule' });
    expect(m).not.toHaveBeenCalled();
  });
  it('asks the model with room for the whole JSON', async () => {
    const m = reply(ok({ body: 'state_legislature' }));
    const r = await classifyAsk(input, m);
    expect(r).toMatchObject({ ok: true, source: 'model', bodies: ['state_legislature'], confidence: 'high' });
    expect((m as ReturnType<typeof vi.fn>).mock.calls[0][0].maxTokens).toBe(CLASSIFY_MAX_TOKENS);
    expect(CLASSIFY_MAX_TOKENS).toBeGreaterThanOrEqual(400);
  });
  it('a truncated reply is a failure', async () => {
    expect(await classifyAsk(input, reply('{"power":"x","body":"state_le', 'max_tokens'))).toEqual({ ok: false, error: 'truncated' });
  });
  it.each([
    ['not json', 'I think the state'],
    ['unknown body', ok({ body: 'everyone' })],
    ['level disagrees with body', ok({ body: 'state_legislature', level: 'federal' })],
    ['no confidence', JSON.stringify({ body: 'state_legislature', level: 'state', reason: 'x' })],
    ['no reason', ok({ body: 'state_legislature', reason: '' })],
  ])('an invalid reply (%s) is a failure', async (_n, text) => {
    expect(await classifyAsk(input, reply(text))).toMatchObject({ ok: false, error: 'invalid' });
  });
  it('an API error is a failure', async () => {
    const m: ModelFn = async () => {
      throw new Error('boom');
    };
    expect(await classifyAsk(input, m)).toMatchObject({ ok: false, error: 'api' });
  });
  it('unclear needs no reason; a court needs no level', () => {
    expect(parseClassification(ok({ body: 'unclear', level: 'none', reason: '' }), null)).toMatchObject({ ok: true, bodies: ['unclear'] });
    expect(parseClassification(ok({ body: 'court', level: 'state' }), null)).toMatchObject({ ok: true, bodies: ['court'] });
  });
  it('strips dashes from the reason', () => {
    const c = parseClassification(ok({ body: 'state_legislature', reason: 'it sets the rules — all of them' }), null);
    expect(c.ok && c.reason).not.toMatch(/—/);
  });
});

describe('doubleCheck', () => {
  it('is given the words and the proposed body but not the first reasoning', async () => {
    const m = reply(JSON.stringify({ agrees: true, body: 'state_legislature', confidence: 'high', reason: 'x' }));
    await doubleCheck({ ...input, draftReason: 'the letter note' }, ['state_legislature'], m);
    const call = (m as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.user).toContain('Proposed recipient: state_legislature');
    expect(call.user).toContain('the economy');
    expect(call.user).toContain('the letter note');
    expect(call.user).not.toContain('the legislature sets the rules');
    expect(call.feature).toBe('routing_check');
  });
  it('parses and rejects bad replies', () => {
    expect(parseCheck('{"agrees":true,"body":"city_council","confidence":"low","reason":"r"}', null)).toMatchObject({ ok: true, agrees: true });
    expect(parseCheck('{"agrees":"yes","body":"city_council","confidence":"low"}', null)).toMatchObject({ ok: false });
    expect(parseCheck('{', 'max_tokens')).toEqual({ ok: false, error: 'truncated' });
  });
});

const first = (body: Classification['bodies'][number], confidence: Classification['confidence'] = 'high', source: 'rule' | 'model' = 'model'): Classification => ({
  ok: true,
  source,
  rule: source === 'rule' ? 'x' : undefined,
  bodies: [body],
  confidence,
  reason: 'it decides this',
});
const chk = (agrees: boolean, body: Classification['bodies'][number], confidence: Classification['confidence'] = 'high'): CheckResult => ({ ok: true, agrees, body, confidence, reason: 'check reason' });

describe('resolveRouting', () => {
  it('agreement routes to that body only', () => {
    const d = resolveRouting(first('state_legislature'), chk(true, 'state_legislature'), input);
    expect(d).toMatchObject({ status: 'routed', needsConfirmation: false, targets: { levels: ['state'] }, check: { ran: true, agreed: true, changed: false } });
  });
  it('agreement at low confidence asks for confirmation', () => {
    expect(resolveRouting(first('state_legislature', 'low'), chk(true, 'state_legislature', 'low'), input).needsConfirmation).toBe(true);
  });
  it('a rule at high confidence with no check is routed and not flagged', () => {
    expect(resolveRouting(first('us_house', 'high', 'rule'), null, input)).toMatchObject({ status: 'routed', needsConfirmation: false, targets: { levels: ['federal'], chamber: 'house' } });
  });
  it('disagreement takes the more confident answer and asks for confirmation', () => {
    const d = resolveRouting(first('us_congress', 'medium'), chk(false, 'state_legislature', 'high'), input);
    expect(d).toMatchObject({ bodies: ['state_legislature'], needsConfirmation: true, check: { agreed: false, changed: true } });
  });
  it('disagreement at equal confidence takes the narrower level', () => {
    const d = resolveRouting(first('us_congress'), chk(false, 'city_council'), input);
    expect(d).toMatchObject({ bodies: ['city_council'], targets: { levels: ['local'], localBodies: ['city'] }, needsConfirmation: true });
    const e = resolveRouting(first('city_council'), chk(false, 'us_congress'), input);
    expect(e.bodies).toEqual(['city_council']);
    expect(e.check.changed).toBe(false);
  });
  it('never adds a second level to be safe', () => {
    const d = resolveRouting(first('state_legislature'), chk(false, 'us_congress', 'low'), input);
    expect(d.targets.levels).toHaveLength(1);
  });
  it('a check that says unclear does not override a named body', () => {
    expect(resolveRouting(first('state_legislature', 'medium'), chk(false, 'unclear', 'high'), input).bodies).toEqual(['state_legislature']);
  });
  it('a failed check keeps the first answer and asks for confirmation', () => {
    expect(resolveRouting(first('state_legislature'), { ok: false, error: 'api' }, input)).toMatchObject({ bodies: ['state_legislature'], needsConfirmation: true, check: { ran: true, agreed: null } });
  });
  it('a failed first step is unclear and narrow, never everyone', () => {
    for (const error of ['truncated', 'invalid', 'api'] as const) {
      const d = resolveRouting({ ok: false, error }, null, input);
      expect(d).toMatchObject({ status: 'unclear', needsConfirmation: true, source: 'failed', targets: { levels: ['federal'], chamber: 'house' } });
    }
  });
  it('unclear defaults to one body and asks', () => {
    expect(resolveRouting(first('unclear'), chk(true, 'unclear'), input)).toMatchObject({ status: 'unclear', needsConfirmation: true, targets: { levels: ['federal'], chamber: 'house' } });
  });
  it('an unreachable body with no honest fallback writes nowhere', () => {
    const d = resolveRouting(first('utility_regulator'), chk(true, 'utility_regulator'), input);
    expect(d).toMatchObject({ status: 'unreachable', targets: { levels: [], localBodies: [] } });
    expect(d.viaBody).toBeUndefined();
  });
  it('a planning commission falls back to the city council that appoints it, with confirmation', () => {
    expect(resolveRouting(first('planning_commission'), chk(true, 'planning_commission'), input)).toMatchObject({ status: 'unreachable', viaBody: 'city_council', needsConfirmation: true, targets: { levels: ['local'], localBodies: ['city'] } });
  });
  it('no fallback when the city council is not in the roster', () => {
    const d = resolveRouting(first('planning_commission'), chk(true, 'planning_commission'), { ...input, localBodies: ['county'] });
    expect(d.targets.levels).toEqual([]);
  });
  it('a school board the lookup did not return is not reachable', () => {
    const d = resolveRouting(first('school_board'), chk(true, 'school_board'), { ...input, localBodies: ['city'] });
    expect(d).toMatchObject({ status: 'unreachable', targets: { levels: [] } });
  });
  it('state agencies and federal agencies fall back to the body that oversees them', () => {
    expect(resolveRouting(first('state_agency'), chk(true, 'state_agency'), input).viaBody).toBe('state_legislature');
    expect(resolveRouting(first('federal_agency'), chk(true, 'federal_agency'), input).viaBody).toBe('us_congress');
  });
  it('named bodies from the rules stay as named', () => {
    const f: Classification = { ...first('state_legislature', 'high', 'rule'), bodies: ['state_legislature', 'us_congress'] };
    expect(resolveRouting(f, null, input).targets.levels).toEqual(['state', 'federal']);
  });
});

describe('decideRouting', () => {
  const calls = (m: ModelFn) => (m as ReturnType<typeof vi.fn>).mock.calls.length;
  const seq = (...texts: string[]): ModelFn => {
    let i = 0;
    return vi.fn(async () => ({ text: texts[i++], stopReason: 'end_turn' }));
  };
  const second = JSON.stringify({ agrees: true, body: 'state_legislature', confidence: 'high', reason: 'x' });
  it('a high-confidence rule runs no model at all', async () => {
    const m = seq();
    const d = await decideRouting({ issue: 'x', ask: 'vote on AB 88' }, m);
    expect(calls(m)).toBe(0);
    expect(d.check.ran).toBe(false);
  });
  it('a model answer is double checked even at high confidence, because no rule fired', async () => {
    const m = seq(ok({ body: 'state_legislature' }), second);
    const d = await decideRouting(input, m);
    expect(calls(m)).toBe(2);
    expect(d.check).toEqual({ ran: true, agreed: true, changed: false });
  });
  it('a medium-confidence rule is double checked', async () => {
    const m = seq(JSON.stringify({ agrees: true, body: 'us_senate', confidence: 'high', reason: 'x' }));
    const d = await decideRouting({ issue: 'my senator should hold a town hall' }, m);
    expect(calls(m)).toBe(1);
    expect(d.check.ran).toBe(true);
  });
  it('a failed first step makes no second call', async () => {
    const m = seq('garbage');
    const d = await decideRouting(input, m);
    expect(calls(m)).toBe(1);
    expect(d.status).toBe('unclear');
  });
});
