import { describe, it, expect } from 'vitest';
import { parseBillNumber, chamberAliases, findExact, searchBills, chamberOfBill } from '../state-bill-match';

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

describe('the list to pick a bill from', () => {
  const bills = [
    { bill_id: 1, number: 'SB45', title: 'State finances and appropriations, the executive budget act' },
    { bill_id: 2, number: 'AB123', title: 'Child care provider payments' },
    { bill_id: 3, number: 'SB123', title: 'Road maintenance aids' },
    { bill_id: 4, number: 'AJR123', title: 'Honoring a retired teacher' },
    { bill_id: 5, number: 'AB50', title: 'Child care tax credit for working families' },
    { bill_id: 6, number: 'SB1230', title: 'Not the same number' },
  ];
  const refs = (q: string, chamber: 'lower' | 'upper' | null = null) => searchBills(bills, q, chamber).map((b) => b.number);

  it('a bare number offers that number in both chambers, plain bills first', () => {
    expect(refs('123')).toEqual(['AB123', 'SB123', 'AJR123']);
  });

  it('a prefix the state does not use still finds the bill: HB 123 puts AB 123 first', () => {
    expect(refs('HB 123')).toEqual(['AB123', 'SB123', 'AJR123']);
    expect(refs('HB 123')).not.toContain('SB45');
  });

  it('one chamber only', () => {
    expect(refs('123', 'upper')).toEqual(['SB123']);
    expect(refs('123', 'lower')).toEqual(['AB123', 'AJR123']);
  });

  it('a few words match the title', () => {
    expect(refs('child care')).toEqual(['AB50', 'AB123']);
    expect(refs('child care', 'upper')).toEqual([]);
    expect(refs('budget')).toEqual(['SB45']);
  });

  it('nothing typed, nothing offered', () => {
    expect(refs('  ')).toEqual([]);
  });

  it('knows the chamber from the number', () => {
    expect(chamberOfBill('SB45')).toBe('upper');
    expect(chamberOfBill('AB 123')).toBe('lower');
    expect(chamberOfBill('HF 9')).toBe('lower');
    expect(chamberOfBill('LD 12')).toBe('lower');
  });
});
