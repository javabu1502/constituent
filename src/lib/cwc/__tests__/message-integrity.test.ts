import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { enqueueCwcDeliveries, processCwcSendQueue, setSendQueueClientFactory, setEnqueueComplianceGate } from '../queue';
import { senderHash, wordOverlap } from '../duplicates';
import { organizationInfo } from '../organization';
import { buildCwcXml } from '../xml';
import { setCwcNotifiers } from '../notify';
import type { GateOutcome } from '../compliance-gate';
import type { CwcDelivery } from '../types';
import { memDb, type Row } from './mem-db';

/**
 * House CWC standards § A.12 (no duplicate messages) and § A.9 (stopping
 * delivery to an office), plus the optional Organization tags.
 */

const FB = { source: 'campaign', evidence: 'campaign:federal' } as const;
const LETTER = 'As a child care teacher in Madison, I see families pay more for care than for rent. Please fund child care so parents can keep working and teachers can stay.';
const delivery: CwcDelivery = {
  federalBasis: FB,
  chamber: 'senate',
  officeCode: 'SWI01',
  campaignId: 'campaign-hash',
  messageId: 'msg-new',
  constituent: {
    prefix: 'Ms.', firstName: 'Jane', lastName: 'Doe',
    address1: '1 Main St', city: 'Madison', state: 'WI', zip: '53703', email: 'Jane@Example.com',
  },
  message: { subject: 'Child care', topics: ['Families'], constituentMessage: LETTER },
};
const pass = async (): Promise<GateOutcome> => ({
  decision: 'pass',
  verdict: { decision: 'pass', reasons: [], categories: { fakeIdentity: false, threat: false, spam: false, gibberish: false, splitAbuse: false, jurisdiction: false, other: false }, model: 'm', promptVersion: 'v' },
});
const earlier = (over: Row = {}): Row => ({
  id: 1,
  message_key: 'old-key',
  office_code: 'SWI01',
  environment: 'production',
  status: 'sent',
  sender_hash: senderHash('jane@example.com'),
  campaign_ref: null,
  created_at: new Date().toISOString(),
  delivery: { ...delivery, messageId: 'msg-old' },
  ...over,
});

beforeEach(() => {
  setCwcNotifiers({ admin: async () => {}, constituent: async () => 'skipped' });
  setEnqueueComplianceGate(pass);
});
afterEach(() => {
  setSendQueueClientFactory();
  setEnqueueComplianceGate();
  setCwcNotifiers();
});

async function enqueue(seed: Row[], body: string, campaignRef: string | null) {
  const m = memDb({ cwc_send_queue: seed, messages: [{ id: 'msg-new', delivery_status: 'cwc_submitted' }] });
  setSendQueueClientFactory(() => m.db);
  const d = { ...delivery, message: { ...delivery.message, constituentMessage: body } };
  const r = await enqueueCwcDeliveries([{ delivery: d, messageKey: 'new-key', billLevel: 'none', federalBasis: FB, campaignRef }], 'production');
  return { r, m };
}

describe('duplicate letters to one office', () => {
  it('records who sent a row and for which campaign, without storing the email', async () => {
    const { m } = await enqueue([], LETTER, 'camp-1');
    const row = m.tables.cwc_send_queue.find((r) => r.message_key === 'new-key')!;
    expect(row.sender_hash).toBe(senderHash('jane@example.com'));
    expect(row.sender_hash).not.toContain('@');
    expect(row.campaign_ref).toBe('camp-1');
  });

  it('in a campaign, a reworded second letter to the same office is not queued', async () => {
    const { r, m } = await enqueue([earlier({ campaign_ref: 'camp-1' })], 'A completely different letter about the same campaign.', 'camp-1');
    expect(r.enqueued).toBe(0);
    expect(r.existing).toEqual([{ messageKey: 'new-key', officeCode: 'SWI01', outcome: 'already_delivered' }]);
    expect(m.tables.messages[0].delivery_status).toBe('cwc_duplicate');
  });

  it('a different campaign to the same office goes through', async () => {
    const { r } = await enqueue([earlier({ campaign_ref: 'camp-1' })], LETTER, 'camp-2');
    expect(r.enqueued).toBe(1);
  });

  it('an earlier attempt the office never got does not count', async () => {
    const { r } = await enqueue([earlier({ campaign_ref: 'camp-1', status: 'refused' })], LETTER, 'camp-1');
    expect(r.enqueued).toBe(1);
  });

  it('outside a campaign, a one-word edit within 7 days is a duplicate and reports the letter on its way', async () => {
    const { r } = await enqueue([earlier({ status: 'queued' })], LETTER.replace('Madison', 'Monona'), null);
    expect(r.enqueued).toBe(0);
    expect(r.existing[0].outcome).toBe('already_in_progress');
  });

  it('outside a campaign, a genuinely different letter is never blocked', async () => {
    const { r } = await enqueue([earlier()], 'I am writing about the bridge on Highway 12, which has been closed for a year and cuts my commute in half when open.', null);
    expect(r.enqueued).toBe(1);
  });

  it('outside a campaign, the same letter after 7 days goes through', async () => {
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const { r } = await enqueue([earlier({ created_at: old })], LETTER, null);
    expect(r.enqueued).toBe(1);
  });

  it('another person sending the same text is not a duplicate', async () => {
    const { r } = await enqueue([earlier({ sender_hash: senderHash('someone@else.org') })], LETTER, null);
    expect(r.enqueued).toBe(1);
  });

  it('word overlap: a one-word change stays above 0.9, an added paragraph falls below', () => {
    expect(wordOverlap(LETTER, LETTER.replace('Madison', 'Monona'))).toBeGreaterThanOrEqual(0.9);
    expect(wordOverlap(LETTER, `${LETTER} ${LETTER.split(' ').reverse().join(' ')} plus a few more of my own words here`)).toBeLessThan(0.9);
  });
});

describe('office pause', () => {
  function drainWith(pauses: Row[]) {
    const m = memDb({
      cwc_send_queue: [{ ...earlier({ status: 'queued', attempts: 0, max_attempts: 5, chamber: 'senate', campaign_id: 'c', bill_level: 'none' }), id: 7 }],
      cwc_office_pause: pauses,
    });
    setSendQueueClientFactory(() => m.db);
    let sent = 0;
    const run = processCwcSendQueue({
      workerId: 'w', environment: 'production', ids: [7],
      send: async () => { sent++; return { sent: true } as never; },
    });
    return { m, run, sent: () => sent };
  }

  it('a paused office keeps its letter queued, without using an attempt', async () => {
    const { m, run, sent } = drainWith([{ office_code: 'SWI01', reason: 'office asked us to stop' }]);
    const summary = await run;
    expect(sent()).toBe(0);
    expect(summary.deferred).toBe(1);
    const row = m.tables.cwc_send_queue[0];
    expect(row.status).toBe('queued');
    expect(row.attempts).toBe(0);
    expect(row.last_error).toBe('office paused: office asked us to stop');
  });

  it('other offices still send', async () => {
    const { run, sent } = drainWith([{ office_code: 'SNV01', reason: 'x' }]);
    await run;
    expect(sent()).toBe(1);
  });
});

describe('Organization tags', () => {
  beforeEach(() => {
    vi.stubEnv('CWC_DELIVERY_AGENT', 'My Democracy LLC');
    vi.stubEnv('CWC_HOUSE_DELIVERY_AGENT', 'MyDemocracy');
    vi.stubEnv('CWC_ACK_EMAIL', 'ack@example.org');
    vi.stubEnv('CWC_CONTACT_NAME', 'Test Contact');
    vi.stubEnv('CWC_CONTACT_EMAIL', 'contact@example.org');
    vi.stubEnv('CWC_CONTACT_PHONE', '202-555-0142');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sends the org name and about, never a contact', () => {
    const org = organizationInfo('Wisconsin Early Childhood Association', 'We support the people who care for and teach young children in Wisconsin.');
    expect(org).toEqual({ name: 'Wisconsin Early Childhood Association', about: 'We support the people who care for and teach young children in Wisconsin.' });
    const xml = buildCwcXml({ ...delivery, organization: org });
    expect(xml).toContain('<Organization>Wisconsin Early Childhood Association</Organization>');
    expect(xml).toContain('<OrganizationAbout>');
    expect(xml).not.toContain('<OrganizationContact>');
  });

  it('cuts a long about at a word, within 500 characters', () => {
    const org = organizationInfo('WECA', `${'Early care and education matters for every family. '.repeat(20)}😀`)!;
    expect(org.about!.length).toBeLessThanOrEqual(500);
    expect(org.about!.endsWith('…')).toBe(true);
  });

  it('drops a name too short for the schema, and an empty about', () => {
    expect(organizationInfo('WE', 'About text that is long enough')).toBeUndefined();
    expect(organizationInfo('WECA', '')).toEqual({ name: 'WECA' });
  });
});
