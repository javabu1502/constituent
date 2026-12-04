import { describe, it, expect } from 'vitest';
import { isUndefinedColumn, withOptionalColumns } from '../optional-columns';

describe('optional columns', () => {
  it('recognises both ways the database says a column is missing', () => {
    expect(isUndefinedColumn({ code: '42703', message: 'column stories.summary does not exist' })).toBe(true);
    expect(isUndefinedColumn({ code: 'PGRST204', message: "Could not find the 'summary' column of 'stories' in the schema cache" })).toBe(true);
    expect(isUndefinedColumn({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isUndefinedColumn(null)).toBe(false);
  });
  it('runs again without the extra columns only when they are missing', async () => {
    const calls: boolean[] = [];
    const missing = await withOptionalColumns(async (extra) => {
      calls.push(extra);
      return extra ? { error: { code: '42703' } } : { error: null, data: 'ok' };
    });
    expect(calls).toEqual([true, false]);
    expect((missing as { data?: string }).data).toBe('ok');

    const present: boolean[] = [];
    await withOptionalColumns(async (extra) => { present.push(extra); return { error: null }; });
    expect(present).toEqual([true]);

    const other: boolean[] = [];
    const res = await withOptionalColumns(async (extra) => { other.push(extra); return { error: { code: '500' } }; });
    expect(other).toEqual([true]);
    expect(res.error).toEqual({ code: '500' });
  });
});
