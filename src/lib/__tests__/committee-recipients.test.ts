import { describe, it, expect, vi } from 'vitest';
import { decideCommitteeRecipients, recipientsMode } from '../committee-recipients';
import { extraCopy } from '../copy/participate-extra';
import { summarizeRows, isAddedAddress, type CountedRow } from '../campaign-counts';

const rep = (id: string) => ({ id });
const base = { candidates: [rep('A'), rep('B')], hasAddresses: true, placed: true };

describe('recipientsMode', () => {
  it('defaults to always', () => {
    expect(recipientsMode(null)).toBe('always');
    expect(recipientsMode({})).toBe('always');
    expect(recipientsMode({ recipients_mode: 'when_no_member' })).toBe('when_no_member');
  });
});

describe('decideCommitteeRecipients', () => {
  it('always: members and the address, as before', () => {
    const d = decideCommitteeRecipients({ ...base, mode: 'always', roster: ['A'] });
    expect(d).toEqual({ officials: [rep('A')], includeAddresses: true, reason: 'always' });
  });
  it('always with nobody on the committee gives no members, and the address stays', () => {
    const d = decideCommitteeRecipients({ ...base, mode: 'always', roster: ['Z'] });
    expect(d.officials).toEqual([]);
    expect(d.includeAddresses).toBe(true);
  });
  it('when_no_member: a member present means members only', () => {
    const d = decideCommitteeRecipients({ ...base, mode: 'when_no_member', roster: ['B', 'Z'] });
    expect(d).toEqual({ officials: [rep('B')], includeAddresses: false, reason: 'members' });
  });
  it('when_no_member: several members all get it, the address does not', () => {
    const d = decideCommitteeRecipients({ ...base, mode: 'when_no_member', roster: ['A', 'B'] });
    expect(d.officials).toHaveLength(2);
    expect(d.includeAddresses).toBe(false);
  });
  it('when_no_member: none present sends to the address only', () => {
    const d = decideCommitteeRecipients({ ...base, mode: 'when_no_member', roster: ['Z'] });
    expect(d).toEqual({ officials: [], includeAddresses: true, reason: 'none_on_committee' });
  });
  it('when_no_member: an unplaced address counts as none present and says so', () => {
    const d = decideCommitteeRecipients({ ...base, placed: false, mode: 'when_no_member', roster: ['Z'] });
    expect(d.reason).toBe('unplaced');
    expect(d.includeAddresses).toBe(true);
  });
  it('when_no_member: unavailable membership sends to the address and logs', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const d = decideCommitteeRecipients({ ...base, mode: 'when_no_member', roster: null });
    expect(d).toEqual({ officials: [], includeAddresses: true, reason: 'roster_unavailable' });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it('with no address the mode changes nothing', () => {
    const d = decideCommitteeRecipients({ ...base, hasAddresses: false, mode: 'when_no_member', roster: ['Z'] });
    expect(d.reason).toBe('always');
  });
  it('works for a state committee the same way', () => {
    const d = decideCommitteeRecipients({
      mode: 'when_no_member', hasAddresses: true, placed: true,
      candidates: [rep('state-1')], roster: ['state-1'],
    });
    expect(d.officials).toEqual([rep('state-1')]);
  });
});

describe('what the supporter is told', () => {
  it('says plainly who the letter goes to, in English and Spanish', () => {
    expect(extraCopy.en.routedTo('none_on_committee')).toBe('Your legislators are not on this committee, so your letter goes to the committee.');
    expect(extraCopy.es.routedTo('none_on_committee')).toBe('Sus legisladores no están en este comité, así que su carta va al comité.');
    for (const r of ['members', 'unplaced', 'roster_unavailable']) {
      expect(extraCopy.en.routedTo(r).length).toBeGreaterThan(10);
      expect(extraCopy.es.routedTo(r).length).toBeGreaterThan(10);
    }
  });
});

describe('letters to an added address in the counts', () => {
  const row = (id: string, name: string, party: string, email: string): CountedRow =>
    ({
      id: `m-${id}`, campaign_id: 'c', advocate_email: email, advocate_name: 'S', advocate_city: null, advocate_state: null,
      delivery_status: 'email_opened', delivery_method: 'email', legislator_id: id, legislator_name: name, legislator_party: party,
      legislator_level: id.startsWith('fixed:') ? 'local' : 'state', legislator_chamber: null, message_intent: null, created_at: '2026-01-01T00:00:00Z',
      bucket: 'own_email', key: email, demo: false,
    }) as unknown as CountedRow;

  it('counts the letter and lists it by name, but not in the party split', () => {
    expect(isAddedAddress('fixed:slug:a@b.org')).toBe(true);
    expect(isAddedAddress('N000001')).toBe(false);
    const s = summarizeRows([
      row('fixed:s:c@leg.nv.gov', 'Assembly Committee on Education', 'Nonpartisan', 'one@x.org'),
      row('N000001', 'Member', 'Democratic', 'two@x.org'),
    ]);
    expect(s.messages).toBe(2);
    expect(s.parties).toEqual({ democratic: 1, republican: 0, other: 0 });
    expect(s.topOfficials.map((o) => o.name)).toContain('Assembly Committee on Education');
    expect(s.participants).toBe(2);
  });
});
