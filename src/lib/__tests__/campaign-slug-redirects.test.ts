import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import {
  CAMPAIGN_SLUG_REDIRECTS,
  SLUG_KEYED_PREFIXES,
  campaignSlugRedirectRules,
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

describe('redirect rules for next.config', () => {
  const rules = campaignSlugRedirectRules(MAP);

  it('covers the page, the embed and the API, each with everything beneath', () => {
    expect(rules).toHaveLength(Object.keys(MAP).length * SLUG_KEYED_PREFIXES.length);
    expect(rules).toContainEqual({
      source: '/campaign/demand-a-vote-on-tariffs-7p3q8w/:rest*',
      destination: '/campaign/congressional-vote-on-tariffs-7p3q8w/:rest*',
      permanent: true,
    });
    expect(rules).toContainEqual({
      source: '/embed/no-data-centers-w7bwco/:rest*',
      destination: '/embed/data-center-siting-w7bwco/:rest*',
      permanent: true,
    });
    expect(rules).toContainEqual({
      source: '/api/campaigns/no-data-centers-w7bwco/:rest*',
      destination: '/api/campaigns/data-center-siting-w7bwco/:rest*',
      permanent: true,
    });
  });

  it('is permanent everywhere, which Next answers with a 308', () => {
    expect(rules.every((r) => r.permanent === true)).toBe(true);
  });

  it('matches the bare path and the sub-routes the way Next compiles them', async () => {
    // The matcher Next itself uses for `source`.
    // @ts-expect-error Next ships this compiled module without types.
    const { pathToRegexp } = (await import('next/dist/compiled/path-to-regexp')) as {
      pathToRegexp: (p: string) => RegExp;
    };
    const re = pathToRegexp('/campaign/no-data-centers-w7bwco/:rest*');
    expect(re.test('/campaign/no-data-centers-w7bwco')).toBe(true);
    expect(re.test('/campaign/no-data-centers-w7bwco/opengraph-image')).toBe(true);
    expect(re.test('/campaign/no-data-centers-w7bwco/stance/support')).toBe(true);
    expect(re.test('/campaign/no-data-centers-w7bwco-2')).toBe(false);
    expect(re.test('/campaign/other')).toBe(false);
  });

  it('sends a chained rename straight to the final slug', () => {
    const chained = campaignSlugRedirectRules({ a: 'b', b: 'c' });
    expect(chained.find((r) => r.source === '/campaign/a/:rest*')?.destination).toBe('/campaign/c/:rest*');
  });

  it('refuses a loop or a value that is not a slug', () => {
    expect(() => campaignSlugRedirectRules({ a: 'b', b: 'a' })).toThrow(/loop/);
    expect(() => campaignSlugRedirectRules({ a: 'a' })).toThrow(/loop/);
    expect(() => campaignSlugRedirectRules({ 'old-slug': '/campaign/new' })).toThrow(/not a pair of slugs/);
    expect(() => campaignSlugRedirectRules({ 'Old Slug': 'new' })).toThrow(/not a pair of slugs/);
  });

  it('builds from the shipped map without throwing', () => {
    expect(() => campaignSlugRedirectRules()).not.toThrow();
    expect(campaignSlugRedirectRules()).toHaveLength(
      Object.keys(CAMPAIGN_SLUG_REDIRECTS).length * SLUG_KEYED_PREFIXES.length
    );
  });
});

describe('every public entry point is covered', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

  it('next.config.ts installs the rules', () => {
    const config = read('next.config.ts');
    expect(config).toContain('campaignSlugRedirectRules()');
  });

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
      expect(src, rel).toContain('resolveCampaignSlug(');
      // No lookup by the raw body slug is left behind.
      expect(src, rel).not.toMatch(/\.eq\('slug', (?:parsed\.data\.)?campaignSlug\)/);
    }
  });
});
