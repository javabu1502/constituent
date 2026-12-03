import { describe, it, expect } from 'vitest';
import nextConfig from '../../next.config';

describe('next.config redirects', () => {
  it('forwards the old dashboard actions page to steps, permanently', async () => {
    const rules = (await nextConfig.redirects?.()) ?? [];
    const rule = rules.find((r) => r.source === '/dashboard/actions');
    expect(rule).toMatchObject({ destination: '/dashboard/steps', permanent: true });
  });
});
