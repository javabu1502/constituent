import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { gateNeedsRouter, decideFederalMatter, decideFederalMatterConfirmed, confirmBillRefs, isValidFederalBasis, isFederalRouterEvidence } from '../federal-gate';
import { enqueueCwcDeliveries, setSendQueueClientFactory, setEnqueueComplianceGate } from '../queue';
import { enqueueWebformDelivery, setWebformQueueClientFactory, setWebformGate } from '@/lib/webform/queue';
import { memDb } from './mem-db';
import type { CwcDelivery } from '../types';

const base = { hasCampaignId: false, issueText: 'Social Security benefits', message: 'Please protect Social Security benefits for seniors in my state.' };

describe('federal-matter gate decision', () => {
  it('a campaign that targets Congress passes, on the campaign row, not the client', () => {
    for (const target_level of ['federal', 'both']) {
      expect(decideFederalMatter({ ...base, hasCampaignId: true, campaign: { target_level, bill_level: 'federal' } }))
        .toMatchObject({ ok: true, basis: { source: 'campaign' } });
    }
  });
  it('a campaign with no bill reference still passes when it targets Congress', () => {
    expect(decideFederalMatter({ ...base, hasCampaignId: true, campaign: { target_level: 'federal', bill_level: null } }).ok).toBe(true);
  });
  it('blocks a campaign that targets Congress with a STATE bill', () => {
    expect(decideFederalMatter({ ...base, hasCampaignId: true, campaign: { target_level: 'federal', bill_level: 'state' } }))
      .toMatchObject({ ok: false, code: 'state_bill_campaign' });
  });
  it('blocks a campaign aimed at state or local, or with no target, or with no row (fail closed)', () => {
    for (const t of ['state', 'local', null, undefined]) {
      expect(decideFederalMatter({ ...base, hasCampaignId: true, campaign: { target_level: t } })).toMatchObject({ ok: false, code: 'campaign_not_federal' });
    }
    expect(decideFederalMatter({ ...base, hasCampaignId: true, campaign: null })).toMatchObject({ ok: false, code: 'error' });
  });
  it('a forged browser basis is ignored: the gate no longer reads one at all', () => {
    const forged = { source: 'router', evidence: 'rule:bill' };
    expect(decideFederalMatter({ ...base, issueText: 'potholes', message: 'Fix the potholes on Elm Street.', clientBasis: forged, campaign: null } as never))
      .toMatchObject({ ok: false, code: 'no_basis' });
    expect(decideFederalMatter({ ...base, campaign: null, clientBasis: forged, routerBasis: null } as never)).toMatchObject({ ok: false, code: 'no_basis' });
  });
  it('a contact letter with the server router basis passes', () => {
    expect(decideFederalMatter({ ...base, campaign: null, issueText: 'whatever', routerBasis: { source: 'router', evidence: 'rule:bill' } }))
      .toMatchObject({ ok: true, basis: { source: 'router' } });
  });
  it('a server basis whose source is campaign is not accepted for a contact letter', () => {
    expect(decideFederalMatter({ ...base, campaign: null, routerBasis: { source: 'campaign', evidence: 'rule:x' } })).toMatchObject({ ok: false, code: 'no_basis' });
  });
  describe('campaign letters', () => {
    const c = (target_level: string | null, bill_level: string | null = null) => ({ ...base, hasCampaignId: true, campaign: { target_level, bill_level } });
    it('target federal passes on the row alone, with or without a federal bill', () => {
      expect(decideFederalMatter(c('federal')).ok).toBe(true);
      expect(decideFederalMatter(c('federal', 'federal')).ok).toBe(true);
    });
    it('target both with a federal bill passes on the row alone', () => {
      expect(decideFederalMatter(c('both', 'federal'))).toMatchObject({ ok: true, basis: { source: 'campaign' } });
      expect(gateNeedsRouter(c('both', 'federal'))).toBe(false);
    });
    it('target both with no federal bill needs the server router, and is blocked without it', () => {
      expect(gateNeedsRouter(c('both'))).toBe(true);
      expect(decideFederalMatter(c('both'))).toMatchObject({ ok: false, code: 'campaign_not_federal' });
      expect(decideFederalMatter({ ...c('both'), routerBasis: { source: 'router', evidence: 'rule:medicare' } })).toMatchObject({ ok: true, basis: { source: 'router' } });
    });
    it('target both, router federal, but the letter reads as a city matter: blocked', () => {
      expect(decideFederalMatter({ ...c('both'), routerBasis: { source: 'router', evidence: 'rule:x' }, message: 'Dear Representative, the city council should repave our street and fix trash pickup.' }))
        .toMatchObject({ ok: false, code: 'outside_federal' });
    });
    it('a browser basis never rescues a campaign row that is not federal', () => {
      expect(decideFederalMatter({ ...c('state'), clientBasis: { source: 'router', evidence: 'rule:bill' } } as never)).toMatchObject({ ok: false, code: 'campaign_not_federal' });
      expect(decideFederalMatter({ ...c('both', 'state'), routerBasis: { source: 'router', evidence: 'rule:bill' } })).toMatchObject({ ok: false, code: 'state_bill_campaign' });
      expect(gateNeedsRouter(c('local'))).toBe(false);
    });
  });
  it('with no client basis, the server\'s own router decision supplies one', () => {
    expect(decideFederalMatter({ ...base, campaign: null, issueText: 'x', routerBasis: { source: 'router', evidence: 'rule:medicare' } }).ok).toBe(true);
  });
  it('only positive router bases count: none, model alone and demoted do not', () => {
    for (const evidence of ['none', 'model', 'demoted:not_federal']) {
      expect(isFederalRouterEvidence(evidence), evidence).toBe(false);
      expect(decideFederalMatter({ ...base, campaign: null, routerBasis: { source: 'router', evidence } })).toMatchObject({ ok: false, code: 'no_basis' });
    }
    for (const evidence of ['rule:medicare', 'rule+double_check', 'model+double_check']) expect(isFederalRouterEvidence(evidence), evidence).toBe(true);
  });
  it('no evidence is not deliverable', () => {
    expect(decideFederalMatter({ ...base, campaign: null, issueText: 'zzz unknown thing' })).toMatchObject({ ok: false, code: 'no_basis' });
  });
  it('a basis does not rescue a letter that reads as a city matter', () => {
    expect(decideFederalMatter({
      ...base, campaign: null, routerBasis: { source: 'router', evidence: 'rule:x' },
      message: 'Dear Representative, the city council should repave our street and fix trash pickup.',
    })).toMatchObject({ ok: false, code: 'outside_federal' });
  });
  it('an error while deciding fails closed', () => {
    const r = decideFederalMatter({ ...base, campaign: null, routerBasis: { get source(): string { throw new Error('boom'); }, evidence: 'x' } as never });
    expect(r).toMatchObject({ ok: false, code: 'error' });
  });
  it('validates the basis shape', () => {
    expect(isValidFederalBasis({ source: 'router', evidence: 'x' })).toBe(true);
    for (const bad of [null, {}, { source: 'router' }, { source: 'router', evidence: '' }, { source: 'ui', evidence: 'x' }]) expect(isValidFederalBasis(bad)).toBe(false);
  });
});

describe('the queue layer refuses an item with no federal basis', () => {
  const delivery: CwcDelivery = {
    chamber: 'senate', officeCode: 'SNY01', campaignId: 'c', messageId: 'm1',
    constituent: { prefix: 'Ms.', firstName: 'J', lastName: 'D', address1: '350 5th Ave', city: 'New York', state: 'NY', zip: '10118', email: 'j@x.org' },
    message: { subject: 'Insulin prices', topics: ['Health'], constituentMessage: 'As a nurse, I see insulin costs hurt my patients.' },
  };
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  beforeEach(() => { warn.mockClear(); });
  afterEach(() => { setSendQueueClientFactory(); setEnqueueComplianceGate(); setWebformQueueClientFactory(); setWebformGate(); });

  it('CWC: nothing queued or screened, message marked blocked, one structured log with no personal data', async () => {
    const m = memDb({ messages: [{ id: 'm1', delivery_status: 'cwc_submitted' }] });
    setSendQueueClientFactory(() => m.db);
    const screen = vi.fn();
    setEnqueueComplianceGate(screen as never);
    const r = await enqueueCwcDeliveries([{ delivery, messageKey: 'k', billLevel: 'none' }], 'production');
    expect(r).toMatchObject({ enqueued: 0, held: 0, notFederalKeys: ['k'] });
    expect(m.upserts).toHaveLength(0);
    expect(screen).not.toHaveBeenCalled();
    expect(m.tables.messages[0].delivery_status).toBe('cwc_blocked');
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][1]);
    expect(line).toContain('federal_gate_block');
    expect(line).not.toMatch(/j@x\.org|nurse|350 5th/);
  });
  it('web form: not_federal, nothing queued, message blocked', async () => {
    const m = memDb({ messages: [{ id: 'm1', delivery_status: 'webform_submitted' }] });
    setWebformQueueClientFactory(() => m.db);
    const screen = vi.fn();
    setWebformGate(screen as never);
    const r = await enqueueWebformDelivery({
      messageKey: 'k', messageId: 'm1', officialId: 'W1', officialName: 'X', formUrl: 'recipe:W1',
      constituent: { prefix: 'Mr.', firstName: 'J', lastName: 'B', email: 'j@x.org', street: '1 Main', city: 'Portland', state: 'OR', zip: '97201' },
      message: { subject: 'Hi', body: 'Please act.', topic: 'Housing' },
    });
    expect(r).toEqual({ status: 'not_federal' });
    expect(m.upserts).toHaveLength(0);
    expect(screen).not.toHaveBeenCalled();
    expect(m.tables.messages[0].delivery_status).toBe('webform_blocked');
  });
});

describe('bill references are confirmed by lookup, never by pattern', () => {
  const withBill = { ...base, campaign: null, routerBasis: { source: 'router' as const, evidence: 'rule:bill' }, message: 'Please vote for H.R. 22 on Social Security.' };
  it('passes when the lookup finds the bill', async () => {
    const lookup = vi.fn(async () => ({ title: 'x' }));
    expect((await decideFederalMatterConfirmed(withBill, lookup)).ok).toBe(true);
    expect(lookup).toHaveBeenCalledWith('hr', '22');
  });
  it('fails closed when the bill is not found or the lookup throws', async () => {
    expect(await decideFederalMatterConfirmed(withBill, async () => null)).toMatchObject({ ok: false, code: 'bill_unconfirmed' });
    expect(await decideFederalMatterConfirmed(withBill, async () => { throw new Error('down'); })).toMatchObject({ ok: false, code: 'error' });
  });
  it('a letter with no bill reference makes no lookup', async () => {
    const lookup = vi.fn();
    expect((await decideFederalMatterConfirmed({ ...withBill, message: 'Protect Social Security.' }, lookup)).ok).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
    expect(await confirmBillRefs('no refs here', lookup)).toBeNull();
  });
  it('a campaign basis is not re-checked by pattern', async () => {
    const lookup = vi.fn();
    expect((await decideFederalMatterConfirmed({ ...base, hasCampaignId: true, campaign: { target_level: 'federal' }, message: 'H.R. 22' }, lookup)).ok).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });
});

import { routerFederalBasis } from '../router-basis';
describe('routerFederalBasis', () => {
  const decision = (federalOk: boolean, basis: string) => ({ federalOk, basis, targets: { levels: federalOk ? ['federal'] : ['local'] } }) as never;
  it('records decision.basis when isFederalMatter is true', async () => {
    expect(await routerFederalBasis({ issue: 'x' }, vi.fn() as never, async () => decision(true, 'rule+double_check'))).toEqual({ source: 'router', evidence: 'rule+double_check' });
  });
  it('is null when not federal, and when the router throws (fail closed)', async () => {
    expect(await routerFederalBasis({ issue: 'x' }, vi.fn() as never, async () => decision(false, 'demoted:not_federal'))).toBeNull();
    expect(await routerFederalBasis({ issue: 'x' }, vi.fn() as never, async () => { throw new Error('down'); })).toBeNull();
  });
});
