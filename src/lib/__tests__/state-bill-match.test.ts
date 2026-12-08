import { describe, it, expect } from 'vitest';
import { parseBillNumber, chamberAliases, findExact } from '../state-bill-match';

describe('reading a typed bill number', () => {
  it('takes the usual spellings', () => {
    expect(parseBillNumber('HB 123')).toEqual({ prefix: 'HB', number: '123' });
    expect(parseBillNumber('hb123')).toEqual({ prefix: 'HB', number: '123' });
    expect(parseBillNumber('A.B. 123')).toEqual({ prefix: 'AB', number: '123' });
    expect(parseBillNumber('SB-0045')).toEqual({ prefix: 'SB', number: '45' });
  });

  it('is not fooled by words', () => {
    expect(parseBillNumber('child care budget')).toBeNull();
    expect(parseBillNumber('budget 2025')).toBeNull();
    expect(parseBillNumber('123')).toBeNull();
  });
});

describe('matching it to search results', () => {
  // What a Wisconsin search for "HB 123" came back with: the budget bill first.
  const wisconsin = [
    { bill_id: 1, bill_number: 'SB45', title: 'State finances and appropriations' },
    { bill_id: 2, bill_number: 'AB123', title: 'Something about schools' },
    { bill_id: 3, bill_number: 'SB123', title: 'Something about roads' },
  ];

  it('never takes the top result for a number that is not there', () => {
    expect(findExact(wisconsin, parseBillNumber('HB 123')!)).toBeUndefined();
  });

  it('finds the same number under the name that state uses for the chamber', () => {
    const typed = parseBillNumber('HB 123')!;
    const hit = chamberAliases(typed.prefix)
      .map((alias) => findExact(wisconsin, { prefix: alias, number: typed.number }))
      .find(Boolean);
    expect(hit?.bill_number).toBe('AB123');
  });

  it('does not cross chambers: a House number never becomes a Senate bill', () => {
    expect(chamberAliases('HB')).not.toContain('SB');
    expect(chamberAliases('SB')).toEqual(['SF', 'S', 'SP']);
  });

  it('matches exactly, ignoring spaces and leading zeros', () => {
    expect(findExact(wisconsin, parseBillNumber('SB 045')!)?.bill_id).toBe(1);
    expect(findExact([{ bill_number: 'SB 1234' }], parseBillNumber('sb1234')!)).toBeDefined();
    expect(findExact([{ bill_number: 'SB1234' }], parseBillNumber('SB 123')!)).toBeUndefined();
  });

  it('leaves resolutions and other kinds alone', () => {
    expect(chamberAliases('SJR')).toEqual([]);
  });
});
