import { describe, it, expect } from 'vitest';
import { matchDemoMessageEmails } from '../demo-email-match';
import { buildCountsIndex, type MessageRow } from '../campaign-counts';

const rootOf = (id: string) => (id.startsWith('s') ? 'p' : id);
const T1 = '2026-06-01T10:00:00-07:00';
const T2 = '2026-06-02T10:00:00-07:00';

const msg = (id: string, name: string, at: string, campaign = 'p') => ({ id, campaign_id: campaign, advocate_name: name, advocate_city: 'Reno', advocate_state: 'NV', created_at: at });
const act = (id: string, email: string, at: string, campaign = 'p') => ({ id, campaign_id: campaign, participant_email: email, created_at: at });

describe('pairing seeded messages with seeded participations', () => {
  it('pairs one message to one action at the same moment, whatever name each carries', () => {
    const r = matchDemoMessageEmails([msg('m1', 'Old Name', T1)], [act('a1', 'New@Demo.app', T1)], rootOf);
    expect(r.emailFor.get('m1')).toBe('new@demo.app');
  });

  it('gives all of one person\'s messages at one moment the one address', () => {
    const r = matchDemoMessageEmails([msg('m1', 'Ann', T1), msg('m2', 'Ann', T1)], [act('a1', 'a@demo.app', T1)], rootOf);
    expect(r.emailFor.get('m1')).toBe('a@demo.app');
    expect(r.emailFor.get('m2')).toBe('a@demo.app');
  });

  it('pairs two people at the same moment one to one, each address used once', () => {
    const r = matchDemoMessageEmails([msg('m1', 'Ann', T1), msg('m2', 'Bob', T1)], [act('a1', 'x@demo.app', T1), act('a2', 'y@demo.app', T1)], rootOf);
    expect(new Set([r.emailFor.get('m1'), r.emailFor.get('m2')]).size).toBe(2);
  });

  it('matches across a step split, because the initiative is the parent', () => {
    const r = matchDemoMessageEmails([msg('m1', 'Ann', T1, 's1')], [act('a1', 'a@demo.app', T1, 'p')], rootOf);
    expect(r.emailFor.get('m1')).toBe('a@demo.app');
  });

  it('leaves an ambiguous moment unmatched rather than guessing', () => {
    const r = matchDemoMessageEmails([msg('m1', 'Ann', T1), msg('m2', 'Bob', T1)], [act('a1', 'x@demo.app', T1)], rootOf);
    expect(r.unmatched.sort()).toEqual(['m1', 'm2']);
    expect(r.emailFor.size).toBe(0);
  });

  it('leaves a message with no action at its moment unmatched', () => {
    const r = matchDemoMessageEmails([msg('m1', 'Ann', T2)], [act('a1', 'a@demo.app', T1)], rootOf);
    expect(r.unmatched).toEqual(['m1']);
  });

  it('turns a doubled demo person back into one', () => {
    const campaigns = [{ id: 'p', slug: 'demo-x' }];
    const messages: MessageRow[] = [{ ...msg('m1', 'Old Name', T1), delivery_status: 'sent', delivery_method: 'email' }];
    const actions = [act('a1', 'one@demo.app', T1)];
    expect(buildCountsIndex(campaigns, messages, actions).portfolio.participants).toBe(2);
    const { emailFor } = matchDemoMessageEmails(messages as never, actions, rootOf);
    const patched = messages.map((m) => ({ ...m, advocate_email: emailFor.get(m.id as string) }));
    expect(buildCountsIndex(campaigns, patched, actions).portfolio.participants).toBe(1);
  });
});

describe('realigning a message whose address differs from its participation', () => {
  const campaigns = [{ id: 'p', slug: 'demo-x' }];
  const sent = { delivery_status: 'sent', delivery_method: 'email' };

  it('pairs by moment even when the message already carries a different address', () => {
    const m = { ...msg('m1', 'Ann', T1), advocate_email: 'seed@demo.app' };
    const r = matchDemoMessageEmails([m], [act('a1', 'real@demo.app', T1)], rootOf);
    expect(r.emailFor.get('m1')).toBe('real@demo.app');
  });

  it('turns a doubled person (differing addresses) back into one', () => {
    const messages: MessageRow[] = [{ ...msg('m1', 'Ann', T1), ...sent, advocate_email: 'seed@demo.app' }];
    const actions = [act('a1', 'real@demo.app', T1)];
    expect(buildCountsIndex(campaigns, messages, actions).portfolio.participants).toBe(2);
    const { emailFor } = matchDemoMessageEmails(messages as never, actions, rootOf);
    const patched = messages.map((m) => ({ ...m, advocate_email: emailFor.get(m.id as string) }));
    expect(buildCountsIndex(campaigns, patched, actions).portfolio.participants).toBe(1);
  });

  it('leaves a mismatched message alone when its moment is ambiguous', () => {
    const ms = [{ ...msg('m1', 'Ann', T1), advocate_email: 's1@demo.app' }, { ...msg('m2', 'Bob', T1), advocate_email: 's2@demo.app' }];
    const r = matchDemoMessageEmails(ms, [act('a1', 'x@demo.app', T1)], rootOf);
    expect(r.emailFor.size).toBe(0);
  });
});

describe('real flow: a message and its participation are written from the same address', () => {
  // CampaignParticipate sends `collectEmail && email.trim() ? email.trim() : undefined`
  // to both /participate (line 967) and track-send (line 1009), and both
  // routes lowercase and trim it. With an address they share a key; without
  // one they share name, city and state. Neither case counts twice.
  const campaigns = [{ id: 'p', slug: 'real' }];
  const base = { campaign_id: 'p', advocate_name: 'Ann Lee', advocate_city: 'Reno', advocate_state: 'NV', delivery_status: 'email_opened', delivery_method: 'email' };
  const action = { id: 'a1', campaign_id: 'p', participant_name: ' ann lee ', participant_city: 'reno', participant_state: 'NV', created_at: T1 };

  it('counts once when both carry the same address in different case', () => {
    const idx = buildCountsIndex(campaigns, [{ ...base, id: 'm1', advocate_email: 'Ann@X.org' }], [{ ...action, participant_email: ' ann@x.org' }]);
    expect(idx.portfolio.participants).toBe(1);
  });

  it('counts once when neither carries an address', () => {
    const idx = buildCountsIndex(campaigns, [{ ...base, id: 'm1', advocate_email: null }], [{ ...action, participant_email: null }]);
    expect(idx.portfolio.participants).toBe(1);
  });
});
