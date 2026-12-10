import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import nextConfig from '../../next.config';

const root = join(__dirname, '..', '..');

describe('next.config redirects', () => {
  it('sends both old all-actions addresses to the dashboard, never to each other', async () => {
    const rules = (await nextConfig.redirects?.()) ?? [];
    const old = ['/dashboard/actions', '/dashboard/steps'];
    for (const source of old) {
      expect(rules.find((r) => r.source === source)?.destination).toBe('/dashboard');
    }
    expect(rules.filter((r) => old.includes(r.destination))).toEqual([]);
  });

  it('the all-actions page is gone', () => {
    expect(existsSync(join(root, 'src/app/dashboard/actions/page.tsx'))).toBe(false);
    expect(existsSync(join(root, 'src/app/dashboard/steps/page.tsx'))).toBe(false);
  });
});
