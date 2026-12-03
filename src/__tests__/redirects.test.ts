import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import nextConfig from '../../next.config';

const root = join(__dirname, '..', '..');

describe('next.config redirects', () => {
  it('does not redirect between the two dashboard actions paths, in either direction', async () => {
    const rules = (await nextConfig.redirects?.()) ?? [];
    const touching = rules.filter(
      (r) =>
        ['/dashboard/actions', '/dashboard/steps'].includes(r.source) ||
        ['/dashboard/actions', '/dashboard/steps'].includes(r.destination),
    );
    expect(touching).toEqual([]);
  });

  it('serves the same page at both paths', () => {
    expect(existsSync(join(root, 'src/app/dashboard/actions/page.tsx'))).toBe(true);
    const steps = readFileSync(join(root, 'src/app/dashboard/steps/page.tsx'), 'utf8');
    expect(steps).toMatch(/export \{ default, metadata \} from '\.\.\/actions\/page'/);
    expect(steps).not.toMatch(/redirect\(/);
  });
});
