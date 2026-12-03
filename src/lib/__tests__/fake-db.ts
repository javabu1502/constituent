/** A tiny query builder over arrays, with PostgREST's 1,000-row cap, for tests. */
export type Row = Record<string, unknown>;
export const tables: Record<string, Row[]> = {};

/** A tiny query builder over arrays. Supports only what these screens call. */
export function query(table: string) {
  let rows = [...(tables[table] ?? [])];
  let ordered = false;
  let head = false;
  let count = false;
  let from = 0;
  let to = Infinity;
  const q: Record<string, unknown> = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.count) count = true;
      if (opts?.head) head = true;
      return q;
    },
    eq(col: string, val: unknown) { rows = rows.filter((r) => r[col] === val); return q; },
    neq(col: string, val: unknown) { rows = rows.filter((r) => r[col] !== val); return q; },
    in(col: string, vals: unknown[]) { rows = rows.filter((r) => vals.includes(r[col])); return q; },
    is(col: string, val: unknown) { rows = rows.filter((r) => (val === null ? r[col] == null : r[col] === val)); return q; },
    not() { return q; },
    like() { return q; },
    or(expr: string) {
      const parts = expr.split(',').map((p) => p.split('.'));
      rows = rows.filter((r) => parts.some(([col, op, val]) => op === 'eq' && r[col] === val));
      return q;
    },
    order() { ordered = true; return q; },
    limit(n: number) { to = Math.min(to, n - 1); return q; },
    range(a: number, b: number) {
      // Pages of an unordered query can repeat or skip rows. Fail the test.
      if (!ordered) throw new Error(`Paged read of ${table} has no order()`);
      from = a;
      to = Math.min(b, a + 999); // the server's max_rows
      return q;
    },
    single() {
      return Promise.resolve({ data: rows[0] ?? null, error: rows[0] ? null : { message: 'none' } });
    },
    maybeSingle() {
      return Promise.resolve({ data: rows[0] ?? null, error: null });
    },
    then(resolve: (v: unknown) => void) {
      const sliced = rows.slice(from, to === Infinity ? undefined : to + 1);
      resolve(head ? { count: rows.length, error: null } : { data: sliced, error: null, ...(count ? { count: rows.length } : {}) });
    },
  };
  return q;
}

