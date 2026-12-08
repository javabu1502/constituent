/**
 * A small in-memory stand-in for the Supabase client, for tests that need real
 * row state (queue statuses, resends, releases). Supports only what the
 * delivery code calls: select / update / upsert with eq, in, maybeSingle.
 * Never touches the network.
 */
export type Row = Record<string, unknown>;

export function memDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  let nextId = 1000;
  const upserts: Array<{ table: string; rows: Row[]; opts: unknown }> = [];
  const updates: Array<{ table: string; patch: Row; matched: number }> = [];

  function from(table: string) {
    tables[table] ??= [];
    const filters: Array<(r: Row) => boolean> = [];
    let mode: 'select' | 'update' = 'select';
    let patch: Row = {};
    let returning = false;
    const run = () => {
      const rows = tables[table].filter((r) => filters.every((f) => f(r)));
      if (mode === 'update') {
        for (const r of rows) Object.assign(r, patch);
        updates.push({ table, patch, matched: rows.length });
        return { data: returning ? rows.map((r) => ({ ...r })) : null, error: null };
      }
      return { data: rows.map((r) => ({ ...r })), error: null };
    };
    const q: Record<string, unknown> = {
      select() { returning = true; return q; },
      update(p: Row) { mode = 'update'; patch = p; return q; },
      eq(col: string, val: unknown) { filters.push((r) => r[col] === val); return q; },
      in(col: string, vals: unknown[]) { filters.push((r) => vals.includes(r[col])); return q; },
      maybeSingle() { const { data } = run(); return Promise.resolve({ data: (data as Row[])[0] ?? null, error: null }); },
      single() { const { data } = run(); const r = (data as Row[])[0]; return Promise.resolve({ data: r ?? null, error: r ? null : { message: 'none' } }); },
      neq(col: string, val: unknown) { filters.push((r) => r[col] !== val); return q; },
      gte(col: string, val: unknown) { filters.push((r) => r[col] != null && String(r[col]) >= String(val)); return q; },
      limit() { return q; },
      is(col: string, val: unknown) { filters.push((r) => (val === null ? r[col] == null : r[col] === val)); return q; },
      insert(rows: Row | Row[]) {
        for (const row of Array.isArray(rows) ? rows : [rows]) tables[table].push({ id: nextId++, ...row });
        return Promise.resolve({ error: null });
      },
      upsert(rows: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
        const list = Array.isArray(rows) ? rows : [rows];
        upserts.push({ table, rows: list, opts });
        const cols = (opts.onConflict ?? 'id').split(',');
        for (const row of list) {
          const dup = tables[table].some((r) => cols.every((c) => r[c] === row[c]));
          if (!dup) tables[table].push({ id: nextId++, ...row });
        }
        return Promise.resolve({ error: null });
      },
      then(resolve: (v: unknown) => void, reject?: (e: unknown) => void) {
        try { resolve(run()); } catch (e) { if (reject) reject(e); else throw e; }
      },
    };
    return q;
  }

  return {
    db: { from, rpc: async () => ({ data: [], error: null }) } as unknown as ReturnType<typeof import('@/lib/supabase').createAdminClient>,
    tables,
    upserts,
    updates,
  };
}
