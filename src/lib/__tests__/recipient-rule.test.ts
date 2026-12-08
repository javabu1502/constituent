import { describe, it, expect } from 'vitest';
import { recipientRule, targetModeNote, othersNote } from '../recipient-rule';

describe('who gets the letters, in words', () => {
  it('a main campaign to a state legislature: each supporter\'s own legislators, and nobody is left out', () => {
    const r = recipientRule({ target_level: 'state', bill_state: 'WI', target_filter: null, hasParent: false });
    expect(r.title).toBe('Their own Wisconsin legislators');
    expect(r.body).toBe('Each supporter writes to the officials who represent their address.');
    expect(r.others).toBeNull();
  });

  it('a main campaign to Congress', () => {
    expect(recipientRule({ target_level: 'federal', hasParent: false }).title).toBe('Their own senators and representative in Congress');
  });

  it('named officials on an action: only their constituents, the rest go to the main campaign', () => {
    const r = recipientRule({
      target_level: 'state',
      target_filter: { type: 'officials', officials: [{ id: 'a' }, { id: 'b' }] },
      hasParent: true,
    });
    expect(r.title).toBe('2 named officials');
    expect(r.body).toBe('A supporter can write only if one of these officials represents them.');
    expect(r.others).toContain('link back to the main campaign');
  });

  it('named officials on a main campaign: there is no main campaign to send the rest to', () => {
    const r = recipientRule({ target_filter: { type: 'officials', officials: [{ id: 'a' }] }, hasParent: false });
    expect(r.body).toBe('A supporter can write only if this official represents them.');
    expect(r.others).toBe(othersNote(false));
    expect(r.others).not.toContain('main campaign');
  });

  it('a committee with no address leaves some supporters out, and says so', () => {
    const r = recipientRule({ target_filter: { type: 'committee' }, committeeName: 'Children and Families', hasParent: true });
    expect(r.title).toBe('Children and Families');
    expect(r.others).toBe(othersNote(true));
  });

  it('a committee with an address leaves nobody out', () => {
    expect(recipientRule({ target_filter: { type: 'committee' }, hasParent: true, hasAddress: true }).others).toBeNull();
  });

  it('the form says the same thing before anything is saved', () => {
    expect(targetModeNote('all', true)).toBe('Each supporter writes to the officials who represent their address.');
    expect(targetModeNote('officials', true)).toContain(othersNote(true));
    expect(targetModeNote('party', false)).toContain(othersNote(false));
  });

  it('none of it uses an em dash', () => {
    const all = [othersNote(true), othersNote(false), targetModeNote('officials', true), targetModeNote('party', true)].join(' ');
    expect(all).not.toMatch(/—/);
  });
});
