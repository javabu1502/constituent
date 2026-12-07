import { describe, it, expect } from 'vitest';
import { fetchSharedLetters, fetchSharedLetter } from '../shared-letters';

// A tiny fake of the query builder that records the filters used.
function fakeDb(result: { data: unknown; error: unknown }, seen: Array<[string, unknown]> = []) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = (c: string) => { seen.push(['select', c]); return chain; };
  chain.in = self;
  chain.eq = (k: string, v: unknown) => { seen.push([k, v]); return chain; };
  chain.order = self;
  chain.range = async () => result;
  chain.maybeSingle = async () => result;
  return { from: () => chain };
}

describe('fetchSharedLetters', () => {
  it('asks only for rows with share_with_org = true', async () => {
    const seen: Array<[string, unknown]> = [];
    const out = await fetchSharedLetters(fakeDb({ data: [{ id: 'a', message_body: 'Hello' }], error: null }, seen), ['c1'], true);
    expect(seen).toContainEqual(['share_with_org', true]);
    expect(out.get('a')).toBe('Hello');
  });

  it('does not return text when text was not asked for', async () => {
    const out = await fetchSharedLetters(fakeDb({ data: [{ id: 'a', message_body: 'Hello' }], error: null }), ['c1'], false);
    expect(out.get('a')).toBe('');
  });

  it('missing column (query error) means nothing is shared, and does not throw', async () => {
    const out = await fetchSharedLetters(fakeDb({ data: null, error: { message: 'column share_with_org does not exist' } }), ['c1'], true);
    expect(out.size).toBe(0);
  });
});

describe('fetchSharedLetter', () => {
  it('returns the text for a shared row', async () => {
    expect(await fetchSharedLetter(fakeDb({ data: { message_body: 'Hi there' }, error: null }), ['c1'], 'm1')).toBe('Hi there');
  });
  it('returns null for no row, an empty body or an error', async () => {
    expect(await fetchSharedLetter(fakeDb({ data: null, error: null }), ['c1'], 'm1')).toBeNull();
    expect(await fetchSharedLetter(fakeDb({ data: { message_body: '' }, error: null }), ['c1'], 'm1')).toBeNull();
    expect(await fetchSharedLetter(fakeDb({ data: null, error: { message: 'no column' } }), ['c1'], 'm1')).toBeNull();
  });
  it('filters on share_with_org = true', async () => {
    const seen: Array<[string, unknown]> = [];
    await fetchSharedLetter(fakeDb({ data: null, error: null }, seen), ['c1'], 'm1');
    expect(seen).toContainEqual(['share_with_org', true]);
  });
});
