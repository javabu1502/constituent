import { describe, it, expect } from 'vitest';
import { fetchAllRowsIn } from '../paged';

const ok = (data: unknown[]) => Promise.resolve({ data, error: null });

describe('fetchAllRowsIn', () => {
  it('reads slices together and returns rows in slice order', async () => {
    const ids = Array.from({ length: 7 }, (_, i) => `c${i}`);
    let inFlight = 0;
    let peak = 0;
    const rows = await fetchAllRowsIn<{ id: string }>(
      ids,
      async (slice) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return { data: slice.map((id) => ({ id })), error: null };
      },
      2,
    );
    expect(rows?.map((r) => r.id)).toEqual(ids);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it('returns null when any slice fails', async () => {
    const rows = await fetchAllRowsIn<{ id: string }>(['a', 'b', 'c'], (slice) =>
      slice[0] === 'b' ? Promise.resolve({ data: null, error: new Error('x') }) : ok([{ id: slice[0] }]), 1);
    expect(rows).toBeNull();
  });
});
