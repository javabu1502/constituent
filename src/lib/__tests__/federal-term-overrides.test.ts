import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyTermEndOverrides, FEDERAL_TERM_END_OVERRIDES, addIncomingMembers, INCOMING_MEMBERS } from '../federal-term-overrides';
import { findSenators } from '../legislators';

describe('federal term end overrides', () => {
  it('extends a term upstream ended too early', () => {
    const roster = [{ id: { bioguide: 'M001244' }, terms: [{ end: '2026-11-03' }] }];
    applyTermEndOverrides(roster);
    expect(roster[0].terms[0].end).toBe('2029-01-03');
  });

  // Upstream catching up must win. Otherwise this file quietly pins a seat to
  // a date that stopped being true.
  it('never shortens a term upstream has already moved past', () => {
    const roster = [{ id: { bioguide: 'M001244' }, terms: [{ end: '2031-01-03' }] }];
    applyTermEndOverrides(roster);
    expect(roster[0].terms[0].end).toBe('2031-01-03');
  });

  it('leaves everyone else alone', () => {
    const roster = [{ id: { bioguide: 'S001217' }, terms: [{ end: '2026-11-03' }] }];
    applyTermEndOverrides(roster);
    expect(roster[0].terms[0].end).toBe('2026-11-03');
  });

  it('survives a record with no terms or no id', () => {
    expect(() => applyTermEndOverrides([{ id: { bioguide: 'M001244' }, terms: [] }, {}])).not.toThrow();
  });

  // Every entry is a real date for a real reason, not a guess.
  it('documents why each override exists', () => {
    for (const [id, o] of Object.entries(FEDERAL_TERM_END_OVERRIDES)) {
      expect(id, 'bioguide id').toMatch(/^[A-Z]\d{6}$/);
      expect(o.end, `${id} end`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(o.reason.length, `${id} reason`).toBeGreaterThan(20);
    }
  });
});

/**
 * Florida and Ohio each showed one senator for nine days in November 2026,
 * and nothing said so. This is the check that would have said so.
 */
describe('senate coverage', () => {
  const STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];

  it('seats two senators in every state', () => {
    const short = STATES.map((s) => [s, findSenators(s).length] as const).filter(([, n]) => n !== 2);
    expect(short, `states not at 2: ${short.map(([s, n]) => `${s}:${n}`).join(', ')}`).toEqual([]);
  });

  it('seats 100 in total', () => {
    expect(STATES.reduce((n, s) => n + findSenators(s).length, 0)).toBe(100);
  });
});

describe('incoming members', () => {
  it('adds a member upstream does not have yet', () => {
    const roster: Array<{ id?: { bioguide?: string } }> = [{ id: { bioguide: 'M001242' } }];
    addIncomingMembers(roster);
    expect(roster.map((l) => l.id?.bioguide)).toContain('B000944');
  });

  // Upstream catching up must win, and must not leave the member on file twice.
  it('adds nothing once upstream has the member', () => {
    const roster: Array<{ id?: { bioguide?: string } }> = [{ id: { bioguide: 'B000944' } }];
    addIncomingMembers(roster);
    expect(roster.filter((l) => l.id?.bioguide === 'B000944')).toHaveLength(1);
  });

  it('documents why each incoming member is here', () => {
    for (const m of INCOMING_MEMBERS) {
      expect(m.id.bioguide).toMatch(/^[A-Z]\d{6}$/);
      expect(m.reason.length).toBeGreaterThan(20);
      for (const t of m.terms) expect(t.start <= t.end).toBe(true);
    }
  });
});

/**
 * Ohio across Husted's last day and Brown's first. Two senators on every day,
 * never one and never three.
 */
describe('Ohio senate seat handover', () => {
  afterEach(() => { vi.useRealTimers(); });
  const ohioOn = (day: string) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${day}T12:00:00Z`));
    return findSenators('OH').map((s) => s.name).sort();
  };

  it('seats Moreno and Husted on 2026-12-15', () => {
    const names = ohioOn('2026-12-15');
    expect(names).toHaveLength(2);
    expect(names.join(' ')).toMatch(/Husted/);
    expect(names.join(' ')).not.toMatch(/Brown/);
  });

  it('seats Moreno and Brown from 2026-12-16', () => {
    const names = ohioOn('2026-12-16');
    expect(names).toHaveLength(2);
    expect(names.join(' ')).toMatch(/Brown/);
    expect(names.join(' ')).not.toMatch(/Husted/);
  });

  it('gives Brown the switchboard phone and a Senate class 3 seat', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const brown = findSenators('OH').find((s) => /Brown/.test(s.name))!;
    expect(brown.phone).toBe('202-224-3121');
    expect(brown.senateClass).toBe(3);
    expect(brown.party).toBe('Democrat');
  });
});
