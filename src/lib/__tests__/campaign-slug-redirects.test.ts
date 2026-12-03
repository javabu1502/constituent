import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import {
  CAMPAIGN_SLUG_REDIRECTS,
  SLUG_KEYED_PREFIXES,
  assertValidSlugMap,
  campaignSlugCandidates,
  retiredSlugHit,
  isRetiredCampaignSlug,
  resolveCampaignSlug,
} from '../campaign-slug-redirects';

const MAP = {
  'demand-a-vote-on-tariffs-7p3q8w': 'congressional-vote-on-tariffs-7p3q8w',
  'no-data-centers-w7bwco': 'data-center-siting-w7bwco',
};

describe('resolving a renamed slug', () => {
  it('returns the new slug for a retired one', () => {
    expect(resolveCampaignSlug('demand-a-vote-on-tariffs-7p3q8w', MAP)).toBe('congressional-vote-on-tariffs-7p3q8w');
    expect(isRetiredCampaignSlug('no-data-centers-w7bwco', MAP)).toBe(true);
  });

  it('returns a slug that was never renamed unchanged', () => {
    expect(resolveCampaignSlug('raise-federal-minimum-wage', MAP)).toBe('raise-federal-minimum-wage');
    expect(isRetiredCampaignSlug('raise-federal-minimum-wage', MAP)).toBe(false);
    // Object.prototype keys are not entries.
    expect(resolveCampaignSlug('constructor', MAP)).toBe('constructor');
    expect(resolveCampaignSlug('toString', MAP)).toBe('toString');
  });

  it('follows a rename of a rename to the end', () => {
    expect(resolveCampaignSlug('a', { a: 'b', b: 'c' })).toBe('c');
  });

  it('gives the requested slug back on a loop instead of spinning', () => {
    expect(resolveCampaignSlug('a', { a: 'b', b: 'a' })).toBe('a');
  });
});

describe('retiredSlugHit', () => {
  it('finds a retired slug under each slug-keyed prefix and keeps the rest of the path', () => {
    expect(retiredSlugHit('/campaign/no-data-centers-w7bwco', MAP)).toEqual({
      oldSlug: 'no-data-centers-w7bwco',
      newSlug: 'data-center-siting-w7bwco',
      destinationPath: '/campaign/data-center-siting-w7bwco',
    });
    expect(retiredSlugHit('/campaign/no-data-centers-w7bwco/stance/support', MAP)?.destinationPath).toBe(
      '/campaign/data-center-siting-w7bwco/stance/support'
    );
    expect(retiredSlugHit('/embed/no-data-centers-w7bwco', MAP)?.destinationPath).toBe('/embed/data-center-siting-w7bwco');
    expect(retiredSlugHit('/api/campaigns/no-data-centers-w7bwco/sign', MAP)?.destinationPath).toBe(
      '/api/campaigns/data-center-siting-w7bwco/sign'
    );
  });

  it('ignores other slugs, near-misses and other paths', () => {
    expect(retiredSlugHit('/campaign/other', MAP)).toBeNull();
    expect(retiredSlugHit('/campaign/no-data-centers-w7bwco-2', MAP)).toBeNull();
    expect(retiredSlugHit('/org/no-data-centers-w7bwco', MAP)).toBeNull();
    expect(retiredSlugHit('/campaign', MAP)).toBeNull();
  });
});

describe('before and after the database rename', () => {
  it('looks up both slugs for an old one, so it works in either state', () => {
    expect(campaignSlugCandidates('no-data-centers-w7bwco', MAP)).toEqual([
      'no-data-centers-w7bwco',
      'data-center-siting-w7bwco',
    ]);
  });

  it('looks up only the slug itself when it was never renamed', () => {
    expect(campaignSlugCandidates('raise-federal-minimum-wage', MAP)).toEqual(['raise-federal-minimum-wage']);
  });
});

describe('the middleware redirects only when the new slug exists', () => {
  const src = readFileSync(path.resolve(__dirname, '../../middleware.ts'), 'utf8');
  it('checks the new slug before redirecting, and the config no longer redirects unconditionally', () => {
    expect(src).toMatch(/retiredSlugHit\(/);
    expect(src).toMatch(/campaignSlugExists\(hit\.newSlug\)/);
    const config = readFileSync(path.resolve(__dirname, '../../../next.config.ts'), 'utf8');
    expect(config).not.toContain('campaignSlugRedirectRules');
  });
});

describe('the map', () => {
  it('is well formed', () => {
    expect(() => assertValidSlugMap()).not.toThrow();
    expect(() => assertValidSlugMap({ a: 'b', b: 'a' })).toThrow(/loop/);
    expect(() => assertValidSlugMap({ a: 'a' })).toThrow(/loop/);
    expect(() => assertValidSlugMap({ 'old-slug': '/campaign/new' })).toThrow(/not a pair of slugs/);
  });

  it('has the nine renames and not the retired issue', () => {
    expect(Object.keys(CAMPAIGN_SLUG_REDIRECTS)).toHaveLength(9);
    expect(CAMPAIGN_SLUG_REDIRECTS['humane-immigration-reform']).toBe('dignity-act-immigration-reform');
    expect(CAMPAIGN_SLUG_REDIRECTS).not.toHaveProperty('develop-mixed-use-and-walkable-communities-co5nb4');
  });
});

describe('every public entry point is covered', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

  it('every route with a campaign [slug] segment sits under a redirected prefix', () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) {
          if (name === '[slug]') found.push('/' + path.relative(path.join(root, 'src/app'), dir));
          walk(full);
        }
      }
    };
    walk(path.join(root, 'src/app'));
    // [slug] segments that are not campaign slugs: organizations, local cases.
    const notCampaigns = new Set(['/org', '/embed/org', '/api/org', '/advocacy']);
    const campaignRoutes = found.filter((p) => !notCampaigns.has(p));
    expect(campaignRoutes.sort()).toEqual([...SLUG_KEYED_PREFIXES].sort());
  });

  it('routes that take the slug in the request body resolve it first', () => {
    for (const rel of [
      'src/app/api/generate-core-message/route.ts',
      'src/app/api/chat/story-interview/route.ts',
      'src/app/api/chat/campaign-interview/route.ts',
      'src/app/api/stories/route.ts',
      'src/app/api/stories/compose/route.ts',
      'src/lib/campaign-captcha.ts',
    ]) {
      const src = read(rel);
      expect(src, rel).toContain('campaignSlugCandidates(');
      // No lookup by the raw body slug is left behind.
      expect(src, rel).not.toMatch(/\.eq\('slug', (?:parsed\.data\.)?campaignSlug\)/);
    }
  });
});
