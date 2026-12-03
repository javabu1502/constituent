import { describe, it, expect } from 'vitest';
import { titleWithBill } from '../bill-title';

describe('titleWithBill', () => {
  it('prefixes the bill number when the title lacks it', () => {
    expect(titleWithBill('AB 201', 'Protect renters')).toBe('AB 201: Protect renters');
  });
  it('skips the prefix when the title already has it', () => {
    expect(titleWithBill('AB 201', 'Pass AB 201: Protect renters')).toBe('Pass AB 201: Protect renters');
  });
  it('ignores case, spaces and dots', () => {
    expect(titleWithBill('AB 201', 'Support A.B. 201')).toBe('Support A.B. 201');
    expect(titleWithBill('AB 201', 'Pass ab201 now')).toBe('Pass ab201 now');
  });
  it('returns the title when there is no bill', () => {
    expect(titleWithBill(null, 'Hello')).toBe('Hello');
    expect(titleWithBill('', 'Hello')).toBe('Hello');
  });
});
