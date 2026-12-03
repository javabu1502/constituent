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

export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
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
  return out;
}
