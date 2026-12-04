import { describe, expect, it, vi } from 'vitest';
import { classifyAsk, CLASSIFY_MAX_TOKENS, doubleCheck, parseCheck, parseClassification } from '@/lib/routing/classify';
import { decideRouting, isFederalMatter, resolveRouting, withoutRecipients } from '@/lib/routing';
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
  it('disagreement never changes a non-federal body; it asks for confirmation', () => {
    const d = resolveRouting(first('state_legislature', 'medium'), chk(false, 'city_council', 'high'), input);
    expect(d).toMatchObject({ bodies: ['state_legislature'], needsConfirmation: true, check: { ran: true, agreed: false, changed: false } });
  });
  it('an unsure check on an agreed body asks for confirmation', () => {
    expect(resolveRouting(first('state_legislature'), chk(true, 'state_legislature', 'low'), input).needsConfirmation).toBe(true);
  });
  it('never adds a second level to be safe', () => {
    const d = resolveRouting(first('state_legislature'), chk(false, 'us_congress', 'low'), input);
    expect(d.targets.levels).toEqual(['state']);
  });
  it('a check that says unclear does not override a named body', () => {
    expect(resolveRouting(first('state_legislature', 'medium'), chk(false, 'unclear', 'high'), input).bodies).toEqual(['state_legislature']);
  });
  it('a failed check keeps the first answer and asks for confirmation', () => {
    expect(resolveRouting(first('state_legislature'), { ok: false, error: 'api' }, input)).toMatchObject({ bodies: ['state_legislature'], needsConfirmation: true, check: { ran: true, agreed: null } });
  });
  it('a failed first step delivers to nobody, never Congress', () => {
    for (const error of ['truncated', 'invalid', 'api'] as const) {
      const d = resolveRouting({ ok: false, error }, null, input);
      expect(d).toMatchObject({ status: 'unclear', needsConfirmation: true, source: 'failed', federalOk: false, basis: 'none', targets: { levels: [], localBodies: [] } });
    }
  });
  it('unclear delivers to nobody', () => {
    expect(resolveRouting(first('unclear'), chk(true, 'unclear'), input)).toMatchObject({ status: 'unclear', targets: { levels: [] } });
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

describe('COMPLIANCE: Congress only on positive evidence (src/lib/cwc/COMPLIANCE.md)', () => {
  const fed = (d: ReturnType<typeof resolveRouting>) => isFederalMatter(d);
  it('a federal rule at high confidence is federal and records its rule', () => {
    const d = resolveRouting(first('us_house', 'high', 'rule'), null, input);
    expect(fed(d)).toBe(true);
    expect(d.basis).toBe('rule:x');
  });
  it('model federal at high confidence with the check agreeing is federal', () => {
    const d = resolveRouting(first('us_congress'), chk(true, 'us_congress'), input);
    expect(fed(d)).toBe(true);
    expect(d.basis).toBe('model+double_check');
  });
  it('model federal at medium confidence is NOT federal', () => {
    expect(fed(resolveRouting(first('us_congress', 'medium'), chk(true, 'us_congress'), input))).toBe(false);
  });
  it('model federal with the check disagreeing is NOT federal, and nobody is written to', () => {
    const d = resolveRouting(first('us_congress'), chk(false, 'unclear'), input);
    expect(fed(d)).toBe(false);
    expect(d.targets.levels).toEqual([]);
  });
  it('model federal with a check that names a state body falls to that body, not Congress', () => {
    const d = resolveRouting(first('us_congress'), chk(false, 'state_legislature'), input);
    expect(d).toMatchObject({ bodies: ['state_legislature'], basis: 'demoted:not_federal', needsConfirmation: true });
    expect(fed(d)).toBe(false);
  });
  it('a failed check on a model federal answer is NOT federal', () => {
    expect(fed(resolveRouting(first('us_senate'), { ok: false, error: 'api' }, input))).toBe(false);
  });
  it('a medium rule ("my senator") needs a confident agreeing check', () => {
    expect(fed(resolveRouting(first('us_senate', 'medium', 'rule'), chk(true, 'us_senate', 'high'), input))).toBe(true);
    expect(fed(resolveRouting(first('us_senate', 'medium', 'rule'), chk(true, 'us_senate', 'medium'), input))).toBe(false);
    expect(fed(resolveRouting(first('us_senate', 'medium', 'rule'), null, input))).toBe(false);
  });
  it('a federal agency falls back to Congress only when federal is supported', () => {
    expect(resolveRouting(first('federal_agency'), chk(true, 'federal_agency'), input).viaBody).toBe('us_congress');
    const d = resolveRouting(first('federal_agency', 'medium'), chk(true, 'federal_agency'), input);
    expect(fed(d)).toBe(false);
    expect(d.viaBody).toBeUndefined();
  });
  it('no unreachable body falls back to Congress', () => {
    for (const b of ['utility_regulator', 'court', 'governor', 'special_district', 'transit_board', 'school_board'] as const) {
      const d = resolveRouting(first(b), chk(true, b), { ...input, localBodies: ['city'] });
      expect(d.targets.levels).not.toContain('federal');
    }
  });
  it('federal casework (both Representative and Senators) is federal by rule', () => {
    const d = resolveRouting(first('us_congress', 'high', 'rule'), null, input);
    expect(fed(d)).toBe(true);
    expect(d.targets.chamber).toBeNull();
  });
  it('isFederalMatter is false when nothing federal is selected, whatever the flag', () => {
    expect(isFederalMatter({ federalOk: true, targets: { levels: ['state'], localBodies: [], chamber: null } })).toBe(false);
  });
  it('withoutRecipients clears everything including federal', () => {
    const d = withoutRecipients(resolveRouting(first('us_house', 'high', 'rule'), null, input));
    expect(d).toMatchObject({ status: 'unclear', federalOk: false, targets: { levels: [] } });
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
