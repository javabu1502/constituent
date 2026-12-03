import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { applyOverrides, carryForward, looksTruncated, type RosterMember, type RosterOverride } from '../roster-merge';

const member = (over: Partial<RosterMember> = {}): RosterMember => ({
  id: 'ocd-person/1', name: 'Pat Example', chamber: 'lower', district: '5', party: 'Democratic', ...over,
});

describe('carryForward', () => {
  it('keeps a field upstream went blank on, for a member in the same seat', () => {
    const { members, kept } = carryForward(
      [member()],
      [member({ email: 'pat@leg.example.gov', phone: '555-0100' })],
    );
    expect(members[0].email).toBe('pat@leg.example.gov');
    expect(members[0].phone).toBe('555-0100');
    expect(kept).toEqual({ email: 1, phone: 1 });
  });

  it('lets upstream win whenever upstream has a value', () => {
    const { members } = carryForward([member({ email: 'new@leg.example.gov' })], [member({ email: 'old@leg.example.gov' })]);
    expect(members[0].email).toBe('new@leg.example.gov');
  });

  // An Assembly address must not follow someone into the Senate.
  it('keeps nothing for a member who changed chamber or district', () => {
    const prior = member({ email: 'pat@asm.example.gov', office: 'Room 1' });
    expect(carryForward([member({ chamber: 'upper', district: '20' })], [prior]).members[0].email).toBeUndefined();
    expect(carryForward([member({ district: '6' })], [prior]).members[0].office).toBeUndefined();
  });

  it('never revives a member upstream no longer lists, and leaves new members alone', () => {
    const { members } = carryForward([member({ id: 'ocd-person/2', name: 'New Person' })], [member({ email: 'pat@leg.example.gov' })]);
    expect(members).toHaveLength(1);
    expect(members[0].email).toBeUndefined();
  });

  it('takes name and party from upstream', () => {
    const { members } = carryForward([member({ name: 'Pat Q. Example', party: 'Independent' })], [member()]);
    expect(members[0].name).toBe('Pat Q. Example');
    expect(members[0].party).toBe('Independent');
  });
});

describe('applyOverrides', () => {
  const override = (over: Partial<RosterOverride> = {}): RosterOverride => ({
    state: 'NV', id: 'ocd-person/1', chamber: 'lower', district: '5', name: 'Pat Example',
    set: { email: 'pat@asm.example.gov' }, source: 'https://leg.example.gov/5', verifiedAt: '2026-12-02', ...over,
  });

  it('sets a verified field', () => {
    expect(applyOverrides([member()], [override()], 'NV').members[0].email).toBe('pat@asm.example.gov');
  });

  it('stops applying once the person leaves the seat, and says so', () => {
    const { members, notes } = applyOverrides([member({ chamber: 'upper', district: '20' })], [override()], 'NV');
    expect(members[0].email).toBeUndefined();
    expect(notes.join(' ')).toMatch(/can be deleted/);
  });

  it('does not touch another state', () => {
    expect(applyOverrides([member()], [override()], 'GA').members[0].email).toBeUndefined();
  });

  it('drops a member whose seat the official body lists as vacant', () => {
    const { members, notes } = applyOverrides([member(), member({ id: 'ocd-person/2' })], [override({ vacant: true, set: undefined })], 'NV');
    expect(members.map((m) => m.id)).toEqual(['ocd-person/2']);
    expect(notes[0]).toMatch(/vacant/);
  });

  it('flags an override upstream has caught up with or now contradicts', () => {
    expect(applyOverrides([member({ email: 'PAT@asm.example.gov' })], [override()], 'NV').notes[0]).toMatch(/can be deleted/);
    expect(applyOverrides([member({ email: 'other@asm.example.gov' })], [override()], 'NV').notes[0]).toMatch(/re-check/);
  });
});

describe('looksTruncated', () => {
  it('refuses a refresh that loses a fifth of the roster', () => {
    expect(looksTruncated(63, 63)).toBe(false);
    expect(looksTruncated(63, 62)).toBe(false);
    expect(looksTruncated(63, 40)).toBe(true);
    expect(looksTruncated(63, 0)).toBe(true);
    expect(looksTruncated(0, 63)).toBe(false);
  });
});

/** Every correction on file names the official page it was read from. */
describe('state-legislator-overrides.json', () => {
  const file = path.join(process.cwd(), 'src', 'data', 'state-legislator-overrides.json');
  const { overrides } = JSON.parse(fs.readFileSync(file, 'utf-8')) as { overrides: RosterOverride[] };

  it('gives every entry a seat, a source and a date', () => {
    for (const o of overrides) {
      expect(o.id, o.name).toMatch(/^ocd-person\//);
      expect(o.state, o.name).toMatch(/^[A-Z]{2}$/);
      expect(o.chamber && o.district, o.name).toBeTruthy();
      expect(o.source, o.name).toMatch(/^https:\/\//);
      expect(o.verifiedAt, o.name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Boolean(o.vacant) || Object.keys(o.set ?? {}).length > 0, `${o.name} does something`).toBe(true);
    }
  });

  it('has one entry per person', () => {
    const ids = overrides.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
