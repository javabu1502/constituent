/**
 * The site-wide cache: data that is the same for every visitor (LegiScan
 * session lists, bill summaries, official bios, vote records), kept in
 * `content_cache` under a plain text key.
 *
 * Until 2026-12-11 these entries were written to `feed_cache`, the per-user
 * cache, under a made-up user: first the string 'public', later the nil UUID.
 * `feed_cache.user_id` takes only a real user's id, so every one of those
 * writes failed, every read missed, and nothing said so. The LegiScan monthly
 * budget never counted a query, and each bill summary was written again by the
 * model on every view. `src/app/api/local-officials/news/route.ts` had already
 * moved here after the same discovery.
 *
 * Read and write failures are logged, not thrown: a cache that cannot be
 * reached must not break the page, but it must not be silent either.
 *
 * `content_cache` has row level security on and no policies, so only the
 * service-role (admin) client can use it.
 */

/** The smallest client shape this needs, so tests can pass a fake. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CacheClient = { from: (table: string) => any };

/** A cached entry, shaped like the old feed_cache row so callers keep reading `.data` and `.fetched_at`. */
export interface SharedEntry<T = unknown> {
  data: T;
  fetched_at: string;
}

export async function readShared<T = unknown>(client: CacheClient, key: string): Promise<SharedEntry<T> | null> {
  try {
    const { data, error } = await client
      .from('content_cache')
      .select('data, created_at')
      .eq('cache_key', key)
      .maybeSingle();
    if (error) {
      console.error(`[shared-cache] read of ${key} failed:`, error.message);
      return null;
    }
    if (!data) return null;
    return { data: data.data as T, fetched_at: String(data.created_at) };
  } catch (e) {
    console.error(`[shared-cache] read of ${key} threw:`, (e as Error).message);
    return null;
  }
}

/** Returns whether the entry was saved. */
export async function writeShared(client: CacheClient, key: string, data: unknown): Promise<boolean> {
  try {
    const { error } = await client
      .from('content_cache')
      .upsert({ cache_key: key, data, created_at: new Date().toISOString() }, { onConflict: 'cache_key' });
    if (error) {
      console.error(`[shared-cache] write of ${key} failed:`, error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`[shared-cache] write of ${key} threw:`, (e as Error).message);
    return false;
  }
}
