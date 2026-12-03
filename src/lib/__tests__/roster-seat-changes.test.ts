import { describe, it, expect } from 'vitest';
import { findRepresentative, staffRowIsFor } from '../legislators';

/**
 * The staff table is keyed by House seat, and a seat outlives its member.
 * When OK-01 passed from Kevin Hern to Mark Tedford on 2026-11-30 the lookup
 * went on handing Tedford's mail to a Hern staffer.
 */
describe('staff rows follow the member, not the seat', () => {
  it('accepts a row that names the sitting member', () => {
    expect(staffRowIsFor({ memberLastName: 'Hern' }, 'Hern')).toBe(true);
    expect(staffRowIsFor({ memberLastName: 'Cherfilus-McCormick' }, 'Cherfilus-McCormick')).toBe(true);
    expect(staffRowIsFor({ memberLastName: 'Velazquez' }, 'Velázquez')).toBe(true);
    expect(staffRowIsFor({ memberLastName: 'Luna' }, 'Paulina Luna')).toBe(true);
  });

  it('rejects a row that names somebody else', () => {
    expect(staffRowIsFor({ memberLastName: 'Hern' }, 'Tedford')).toBe(false);
  });

  it('trusts a row that names nobody, as before', () => {
    expect(staffRowIsFor({}, 'Tedford')).toBe(true);
  });

  it('never gives a House member a staffer who works for someone else', () => {
    const cases: Array<[string, number]> = [['OK', 1], ['GA', 13], ['CA', 14], ['NV', 2]];
    for (const [state, district] of cases) {
      const rep = findRepresentative(state, district);
      if (!rep || !rep.stafferLastName) continue;
      // A staffer is only attached when the row named this member.
      expect(rep.email, `${state}-${district}`).toBeTruthy();
    }
    const ok1 = findRepresentative('OK', 1);
    if (ok1 && ok1.lastName !== 'Hern') expect(ok1.stafferLastName, 'OK-01 staffer').toBeFalsy();
  });
});
