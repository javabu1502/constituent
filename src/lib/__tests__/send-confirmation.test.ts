import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  needsEmailConfirmation, holdForConfirmation, viewConfirmation, confirmAndRelease, expireUnconfirmed,
  setConfirmationDeps, CONFIRM_TTL_MS,
} from '../send-confirmation';
import { memDb } from '@/lib/cwc/__tests__/mem-db';
import type { TrackSendInput } from '../federal-delivery';

const ON = { RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: 'My Democracy <notifications@mydemocracy.app>' };

const body = (over: Partial<TrackSendInput> = {}): TrackSendInput => ({
  advocate_name: 'Jane Doe',
  advocate_city: 'Madison',
  advocate_state: 'Wisconsin',
  legislator_name: 'Senator Tammy Baldwin',
  legislator_id: 'B001230',
  legislator_party: 'D',
  legislator_level: 'federal',
  legislator_chamber: 'senate',
  issue_area: 'Child care',
  issue_subtopic: 'funding',
  message_body: 'Please fund child care.',
  delivery_method: 'cwc',
  delivery_status: 'cwc_submitted',
  cwc: { prefix: 'Ms.', street: '1 Main St', zip: '53703', email: 'jane@example.com', subject: 'Fund child care' },
  ...over,
} as TrackSendInput);

let mail: Array<{ to: string; subject: string; html: string }>;
let delivered: string[];
let m: ReturnType<typeof memDb>;

function setup(mailResult: 'sent' | 'skipped' = 'sent') {
  m = memDb({ messages: [{ id: 'm1', delivery_status: 'cwc_submitted' }, { id: 'm2', delivery_status: 'cwc_submitted' }] });
  mail = [];
  delivered = [];
  setConfirmationDeps({
    db: () => m.db,
    mail: async (to, subject, html) => { mail.push({ to, subject, html }); return mailResult; },
    deliver: async (input) => { delivered.push(input.messageId); return { status: 'queued' }; },
  });
}
const tokenFrom = () => /confirm-send\/([A-Za-z0-9_-]+)/.exec(mail[0].html)![1];

beforeEach(() => setup());
afterEach(() => setConfirmationDeps());

describe('who has to confirm', () => {
  it('someone not signed in', () => {
    expect(needsEmailConfirmation({ email: 'jane@example.com' }, ON)).toBe(true);
  });
  it('not someone signed in as that same address, in any case', () => {
    expect(needsEmailConfirmation({ email: 'Jane@Example.com', signedInEmail: 'jane@example.com' }, ON)).toBe(false);
  });
  it('someone signed in who typed a different address', () => {
    expect(needsEmailConfirmation({ email: 'other@example.com', signedInEmail: 'jane@example.com' }, ON)).toBe(true);
  });
  it('nobody, while constituent email cannot be sent, so no letter waits for an email that never comes', () => {
    expect(needsEmailConfirmation({ email: 'jane@example.com' }, { RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: '' })).toBe(false);
  });
  it('nobody, when switched off', () => {
    expect(needsEmailConfirmation({ email: 'jane@example.com' }, { ...ON, FEDERAL_EMAIL_CONFIRM: 'off' })).toBe(false);
  });
});

describe('holding and releasing', () => {
  it('holds the letter, emails one link, and sends nothing yet', async () => {
    const r = await holdForConfirmation({ body: body(), messageId: 'm1', ipHash: 'ip' });
    expect(r).toEqual({ status: 'awaiting_confirmation' });
    expect(delivered).toEqual([]);
    expect(mail).toHaveLength(1);
    expect(mail[0].to).toBe('jane@example.com');
    expect(mail[0].html).toContain('Senator Tammy Baldwin');
    expect(m.tables.messages[0].delivery_status).toBe('cwc_awaiting_confirmation');
    // Only a hash of the token is stored.
    expect(JSON.stringify(m.tables.federal_send_confirmations)).not.toContain(tokenFrom());
  });

  it('a second letter within half an hour joins the same email', async () => {
    await holdForConfirmation({ body: body(), messageId: 'm1', ipHash: null });
    await holdForConfirmation({ body: body({ legislator_name: 'Senator Ron Johnson', legislator_id: 'J000293' }), messageId: 'm2', ipHash: null });
    expect(mail).toHaveLength(1);
    expect(m.tables.federal_send_pending).toHaveLength(2);
  });

  it('opening the link changes nothing; pressing Confirm sends every waiting letter once', async () => {
    await holdForConfirmation({ body: body(), messageId: 'm1', ipHash: null });
    await holdForConfirmation({ body: body(), messageId: 'm2', ipHash: null });
    const token = tokenFrom();
    const view = await viewConfirmation(token);
    expect(view.state).toBe('ready');
    expect(delivered).toEqual([]);

    const done = await confirmAndRelease(token);
    expect(done.state).toBe('confirmed');
    expect(delivered).toEqual(['m1', 'm2']);
    expect(done.letters.map((l) => l.outcome)).toEqual(['queued', 'queued']);
    // The stored letter is gone once released.
    expect(m.tables.federal_send_pending.every((p) => p.payload === null)).toBe(true);

    await confirmAndRelease(token);
    expect(delivered).toEqual(['m1', 'm2']);
  });

  it('sends Spanish email for a Spanish page', async () => {
    await holdForConfirmation({ body: body({ lang: 'es' }), messageId: 'm1', ipHash: null });
    expect(mail[0].subject).toBe('Confirme su carta al Congreso');
    expect((await viewConfirmation(tokenFrom())).lang).toBe('es');
  });

  it('an expired link sends nothing, and the letter is marked never confirmed', async () => {
    const t0 = Date.now();
    await holdForConfirmation({ body: body(), messageId: 'm1', ipHash: null, now: t0 });
    const later = t0 + CONFIRM_TTL_MS + 1000;
    expect((await confirmAndRelease(tokenFrom(), later)).state).toBe('expired');
    expect(delivered).toEqual([]);
    expect(await expireUnconfirmed(later)).toBe(1);
    expect(m.tables.messages[0].delivery_status).toBe('cwc_unconfirmed');
    expect(m.tables.federal_send_pending[0].payload).toBeNull();
  });

  it('when the email cannot be sent, the letter goes straight away instead of waiting forever', async () => {
    setup('skipped');
    const r = await holdForConfirmation({ body: body(), messageId: 'm1', ipHash: null });
    expect(r).toEqual({ status: 'queued' });
    expect(delivered).toEqual(['m1']);
    expect(m.tables.federal_send_pending).toHaveLength(0);
  });

  it('an unknown or malformed token finds nothing', async () => {
    expect((await viewConfirmation('nope')).state).toBe('not_found');
    expect((await confirmAndRelease('x'.repeat(43))).state).toBe('not_found');
  });
});
