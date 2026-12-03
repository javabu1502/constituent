import { describe, it, expect } from 'vitest';
import { OPERATOR_EMAILS, TEST_NAMES, isOperatorOrTestSender, realSends } from '../trends-filters';
import { fetchAllRows } from '../paged';
import { deliveryMethodLabel, deliveryStatusLabel, officialChamberLabel, officialLevelLabel } from '../delivery-status';

describe('one rule for who is a test', () => {
  it('the in-memory rule and the public query read the same lists', () => {
    const calls: string[] = [];
    const chain: { or: (s: string) => typeof chain } = { or: (s) => { calls.push(s); return chain; } };
    realSends(chain, null);
    const sql = calls.join(' ');
    for (const e of OPERATOR_EMAILS) {
      expect(sql).toContain(e);
      expect(isOperatorOrTestSender({ advocate_email: e })).toBe(true);
    }
    for (const n of TEST_NAMES) {
      expect(sql).toContain(n);
      expect(isOperatorOrTestSender({ advocate_name: n })).toBe(true);
    }
  });

  it('keeps real and anonymous senders', () => {
    expect(isOperatorOrTestSender({ advocate_email: 'real@person.org', advocate_name: 'Ann Lee' })).toBe(false);
    expect(isOperatorOrTestSender({ advocate_email: null, advocate_name: null })).toBe(false);
    expect(isOperatorOrTestSender({})).toBe(false);
  });

  it('drops a blank-name backfill row', () => {
    expect(isOperatorOrTestSender({ advocate_name: '' })).toBe(true);
    expect(isOperatorOrTestSender({ advocate_name: '   ' })).toBe(true);
  });
});

describe('fetchAllRows', () => {
  const all = Array.from({ length: 2345 }, (_, i) => ({ i }));
  const server = (from: number, to: number) =>
    // The server hands back at most 1,000 rows whatever range was asked for.
    Promise.resolve({ data: all.slice(from, Math.min(to, from + 999) + 1), error: null });

  it('reads past the 1,000-row cap', async () => {
    const out = await fetchAllRows<{ i: number }>(server);
    expect(out).toHaveLength(2345);
    expect(out![2344].i).toBe(2344);
  });

  it('reads exactly one thousand rows without looping forever', async () => {
    const exactly = all.slice(0, 1000);
    const out = await fetchAllRows<{ i: number }>((from, to) => Promise.resolve({ data: exactly.slice(from, to + 1), error: null }));
    expect(out).toHaveLength(1000);
  });

  it('is null, not a partial list, when a page fails', async () => {
    let page = 0;
    const out = await fetchAllRows((from, to) => {
      page += 1;
      return page === 2 ? Promise.resolve({ data: null, error: { message: 'boom' } }) : server(from, to);
    });
    expect(out).toBeNull();
  });
});

describe('plain words for the letters file', () => {
  it('translates stored codes', () => {
    expect(deliveryStatusLabel('cwc_refused')).toBe('Address could not be verified');
    expect(deliveryMethodLabel('cwc')).toBe('Delivered to Congress by My Democracy');
    expect(deliveryMethodLabel('phone')).toBe('By phone');
    expect(officialLevelLabel('federal')).toBe('Federal');
    expect(officialChamberLabel('upper')).toBe('Senate');
    expect(officialChamberLabel('lower')).toBe('House or Assembly');
    expect(officialChamberLabel('senate')).toBe('Senate');
  });

  it('prints no underscores for a value it does not know', () => {
    expect(deliveryMethodLabel('some_new_thing')).toBe('some new thing');
    expect(deliveryMethodLabel(null)).toBe('Not recorded');
  });
});
