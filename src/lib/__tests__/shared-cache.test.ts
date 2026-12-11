import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { readShared, writeShared } from '../shared-cache';

function fakeClient(row: unknown, error: { message: string } | null = null) {
  const upsert = vi.fn(() => Promise.resolve({ error }));
  const maybeSingle = vi.fn(() => Promise.resolve({ data: row, error }));
  const from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }), upsert }));
  return { client: { from }, from, upsert };
}

describe('shared cache', () => {
  it('reads an entry back in the shape callers use', async () => {
    const { client, from } = fakeClient({ data: { a: 1 }, created_at: '2026-12-11T00:00:00Z' });
    expect(await readShared(client, 'k')).toEqual({ data: { a: 1 }, fetched_at: '2026-12-11T00:00:00Z' });
    expect(from).toHaveBeenCalledWith('content_cache');
  });

  it('returns nothing for a missing entry', async () => {
    const { client } = fakeClient(null);
    expect(await readShared(client, 'k')).toBeNull();
  });

  // The old cache failed without a word for months. A failure here must reach the logs.
  it('logs a failed write and reports it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = fakeClient(null, { message: 'invalid input syntax for type uuid' });
    expect(await writeShared(client, 'k', { a: 1 })).toBe(false);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('writes by key, so a second write replaces the first', async () => {
    const { client, upsert } = fakeClient(null);
    await writeShared(client, 'k', [1]);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ cache_key: 'k', data: [1] }), { onConflict: 'cache_key' });
  });
});

/**
 * feed_cache.user_id takes only a real user's id. The string 'public' and the
 * nil UUID were both used as a stand-in for "everyone", and both failed on
 * every write. Site-wide data goes through shared-cache.ts.
 */
describe('nothing writes a stand-in user to the per-user cache', () => {
  const root = path.resolve(__dirname, '../..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (name === '__tests__' || name === 'node_modules') continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name)) files.push(full);
    }
  };
  walk(root);

  it('finds no stand-in user ids in the app', () => {
    const bad = files.filter((f) => {
      const s = readFileSync(f, 'utf8');
      // Only files that touch the per-user cache. The nil UUID is also used elsewhere as a
      // placeholder for an empty id list, which is harmless.
      if (!s.includes('feed_cache')) return false;
      return /user_id['"]?\s*[:,]\s*'public'/.test(s) || s.includes('00000000-0000-0000-0000-000000000000') || s.includes('PUBLIC_USER_ID');
    });
    expect(bad.map((f) => path.relative(root, f))).toEqual([]);
  });
});
