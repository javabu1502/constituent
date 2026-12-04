/**
 * Read every row of a query, a page at a time.
 *
 * Supabase caps a select at `max_rows` (1,000 in supabase/config.toml and on
 * hosted projects by default) and the cap also applies to `.limit(10000)`: the
 * server returns 1,000 rows and says nothing. A count taken from such an array
 * stops at 1,000 without any sign that it stopped. Every organization-side read
 * that can pass that size goes through here instead.
 *
 * `page` builds the query for one range. It must order on a unique column, or
 * rows can repeat or go missing between pages.
 *
 * Returns null when any page fails, so the caller can say so rather than count
 * a partial list.
 */
export const PAGE_SIZE = 1000;
/** A long `.in()` becomes a URL PostgREST will not accept, so ids go in slices. */
export const IN_CHUNK = 100;
/** How many slices of ids are read at once. */
const SLICE_CONCURRENCY = 4;

type PageResult = PromiseLike<{ data: unknown[] | null; error: unknown }>;

/** Rows that carry an `id` appear once, even if two pages overlapped. */
function dedupeById<T>(rows: T[]): T[] {
  const seen = new Set<unknown>();
  const out: T[] = [];
  for (const r of rows) {
    const id = (r as { id?: unknown } | null)?.id;
    if (id === undefined || id === null) { out.push(r); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(r);
  }
  return out;
}

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PageResult,
  pageSize: number = PAGE_SIZE,
): Promise<T[] | null> {
  const out: T[] = [];
  try {
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await page(from, from + pageSize - 1);
      if (error || !data) return null;
      out.push(...(data as T[]));
      if (data.length < pageSize) break;
    }
  } catch {
    return null;
  }
  return dedupeById(out);
}

/**
 * fetchAllRows over a long list of ids, a slice at a time. `page` gets the
 * slice and the range. Null when any page of any slice fails.
 */
export async function fetchAllRowsIn<T>(
  ids: string[],
  page: (slice: string[], from: number, to: number) => PageResult,
  chunk: number = IN_CHUNK,
): Promise<T[] | null> {
  const slices: string[][] = [];
  for (let i = 0; i < ids.length; i += chunk) slices.push(ids.slice(i, i + chunk));
  // Slices are independent reads, so they run together, a few at a time. The
  // rows still come back in slice order.
  const out: T[] = [];
  for (let i = 0; i < slices.length; i += SLICE_CONCURRENCY) {
    const batch = await Promise.all(
      slices.slice(i, i + SLICE_CONCURRENCY).map((slice) =>
        fetchAllRows<T>((from, to) => page(slice, from, to)),
      ),
    );
    for (const rows of batch) {
      if (!rows) return null;
      out.push(...rows);
    }
  }
  return dedupeById(out);
}
