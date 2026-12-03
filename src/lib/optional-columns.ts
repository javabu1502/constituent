/**
 * Columns that may not exist yet. A deploy and its migration are not
 * simultaneous, so code that reads or writes a new column has to work with
 * and without it: try with the column, and if the database says it does not
 * exist, run again without it.
 */
type DbError = { code?: string | null; message?: string | null } | null | undefined;

/** Postgres 42703 (undefined column, on a select) or PostgREST PGRST204
 *  (column not in the schema cache, on an insert or update). */
export function isUndefinedColumn(error: DbError): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  return /column .* does not exist|could not find the .* column/i.test(error.message ?? '');
}

/** Run `run(true)`; if it fails only because a column is missing, run `run(false)`. */
export async function withOptionalColumns<T extends { error: DbError }>(run: (withExtra: boolean) => PromiseLike<T>): Promise<T> {
  const first = await run(true);
  if (isUndefinedColumn(first.error)) return run(false);
  return first;
}

/** The two story columns added by 20261203010000_story_summary_and_quote.sql. */
export const STORY_EXTRA_COLUMNS = 'summary, pull_quote';
