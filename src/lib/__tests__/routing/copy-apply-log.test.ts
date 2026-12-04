import { describe, expect, it } from 'vitest';
import { routingLine } from '@/lib/routing/copy';
import { officialsForTargets } from '@/lib/routing/apply';
import { resolveRouting } from '@/lib/routing';
import { routingRecord } from '@/lib/usage-log';
import type { Official } from '@/lib/types';
import type { Classification, RouteInput } from '@/lib/routing/types';

const input: RouteInput = { issue: 'x', localBodies: ['city', 'county', 'school'] };
const c = (body: Classification['bodies'][number], reason = 'the legislature sets the rules for child care subsidies'): Classification => ({ ok: true, source: 'model', bodies: [body], confidence: 'high', reason });
const agree = (body: Classification['bodies'][number]) => ({ ok: true as const, agrees: true, body, confidence: 'high' as const, reason: '' });

describe('the line the person sees', () => {
  it('states the decision and why', () => {
    const d = resolveRouting(c('state_legislature'), agree('state_legislature'), input);
    expect(routingLine(d)).toBe('This goes to your state legislators, because the legislature sets the rules for child care subsidies.');
  });
  it('an uncertain decision shows the same plain line, with no prompt to change it', () => {
    const d = resolveRouting(c('state_legislature', 'it sets the rules'), { ok: true, agrees: false, body: 'city_council', confidence: 'high', reason: 'x' }, input);
    expect(d.needsConfirmation).toBe(true);
    expect(routingLine(d)).toBe('This goes to your state legislators, because it sets the rules.');
  });
  it('says plainly when the body cannot be reached and offers to draft', () => {
    const d = resolveRouting(c('utility_regulator'), agree('utility_regulator'), input);
    expect(routingLine(d)).toBe('The state utilities commission decides this, and we cannot reach it from here. We will draft the letter for you to send yourself.');
  });
  it('says who gets it when it goes to a body that can influence the decision', () => {
    const d = resolveRouting(c('planning_commission'), agree('planning_commission'), input);
    expect(routingLine(d)).toContain('This goes to your city council, who can influence it.');
    expect(routingLine(d)).not.toContain('Not right');
  });
  it('unclear says nothing is sent and hands the letter back', () => {
    expect(routingLine(resolveRouting({ ok: false, error: 'invalid' }, null, input))).toBe('We could not tell who handles this, so we are not sending it to anyone for you. Here is your letter to copy.');
  });
  it('speaks Spanish and uses no dashes', () => {
    const d = resolveRouting(c('city_council', 'el concejo aprueba las ordenanzas'), agree('city_council'), input);
    expect(routingLine(d, 'es')).toBe('Esto va a su concejo municipal, porque el concejo aprueba las ordenanzas.');
    for (const b of ['utility_regulator', 'planning_commission', 'us_congress'] as const) {
      expect(routingLine(resolveRouting(c(b), agree(b), input), 'es')).not.toMatch(/[–—]/);
      expect(routingLine(resolveRouting(c(b), agree(b), input), 'en')).not.toMatch(/[–—]/);
    }
  });
});

const off = (id: string, level: string, office: string, chamber?: string) => ({ id, level, office, title: '', name: id, chamber }) as unknown as Official;
const roster = [
  off('s1', 'federal', 'US Senate', 'senate'),
  off('s2', 'federal', 'US Senate', 'senate'),
  off('h1', 'federal', 'US House', 'house'),
  off('st1', 'state', 'Nevada Senate'),
  off('c1', 'local', 'Reno City Council, Ward 1'),
  off('k1', 'local', 'Washoe County Commission, District 5'),
  off('b1', 'local', 'Washoe County School District Board of Trustees, District A'),
];
describe('officialsForTargets', () => {
  const ids = (t: Parameters<typeof officialsForTargets>[1]) => officialsForTargets(roster, t).map((o) => o.id);
  it('one level only', () => expect(ids({ levels: ['state'], localBodies: [], chamber: null })).toEqual(['st1']));
  it('one chamber only', () => {
    expect(ids({ levels: ['federal'], localBodies: [], chamber: 'house' })).toEqual(['h1']);
    expect(ids({ levels: ['federal'], localBodies: [], chamber: 'senate' })).toEqual(['s1', 's2']);
    expect(ids({ levels: ['federal'], localBodies: [], chamber: null })).toEqual(['s1', 's2', 'h1']);
  });
  it('one local body only', () => {
    expect(ids({ levels: ['local'], localBodies: ['county'], chamber: null })).toEqual(['k1']);
    expect(ids({ levels: ['local'], localBodies: ['school'], chamber: null })).toEqual(['b1']);
    expect(ids({ levels: ['local'], localBodies: ['city'], chamber: null })).toEqual(['c1']);
  });
  it('no targets means no officials', () => expect(ids({ levels: [], localBodies: [], chamber: null })).toEqual([]));
});

describe('routing log record', () => {
  it('has the decision and no words from the person', () => {
    const rec = routingRecord({ source: 'model', level: 'state', body: 'state_legislature', confidence: 'high', status: 'routed', needsConfirmation: false, checkRan: true, checkAgreed: true, checkChanged: false });
    expect(rec).toMatchObject({ evt: 'routing_decision', feature: 'routing', check_ran: true, check_agreed: true });
    expect(Object.keys(rec).sort()).toEqual(['body', 'check_agreed', 'check_changed', 'check_ran', 'confidence', 'evt', 'feature', 'level', 'needs_confirmation', 'source', 'status']);
  });
});
