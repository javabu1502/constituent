import { describe, it, expect } from 'vitest';
import { sampleSalutation, letterAnatomy } from '../letter-anatomy';
import { mergeBranding, isPlaceholderUrl, realOrgUrl } from '../campaign-branding';

describe('sampleSalutation', () => {
  it('greets an Assemblymember on a Nevada Assembly bill', () => {
    expect(sampleSalutation({ level: 'state', billState: 'NV', billRef: 'AB 156' })).toBe('Dear Assemblymember [Last name],');
  });
  it('greets a state senator on a state Senate bill', () => {
    expect(sampleSalutation({ level: 'state', billState: 'NV', billRef: 'SB 264' })).toBe('Dear Senator [Last name],');
  });
  it('uses a federal title for a federal campaign', () => {
    expect(sampleSalutation({ level: 'federal', billRef: 'H.R. 1234' })).toBe('Dear Representative [Last name],');
    expect(sampleSalutation({ level: 'federal', billRef: 'S. 12' })).toBe('Dear Senator [Last name],');
  });
  it('never names a real person', () => {
    const parts = letterAnatomy({ level: 'state', billState: 'NV', billRef: 'AB 156' });
    const text = parts.map((p) => p.sample).join('\n');
    expect(text).not.toMatch(/Rosen/);
    expect(parts[0].sample).toBe('Dear Assemblymember [Last name],');
    expect(text).toMatch(/Assembly District/);
  });
});

describe('branding', () => {
  it('prefers the profile as it is now and falls back to the stored copy', () => {
    const b = mergeBranding(
      { org_name: 'Old Name', org_logo_url: null, brand_color: '#111111' },
      { org_name: 'New Name', org_logo_url: 'https://x/logo.png', brand_color: null },
    );
    expect(b.org_name).toBe('New Name');
    expect(b.org_logo_url).toBe('https://x/logo.png');
    expect(b.brand_color).toBe('#111111');
  });
  it('treats reserved example domains as no website', () => {
    expect(isPlaceholderUrl('https://example.org')).toBe(true);
    expect(isPlaceholderUrl('https://www.example.com/about')).toBe(true);
    expect(isPlaceholderUrl('https://notexample.org')).toBe(false);
    expect(realOrgUrl('https://example.org')).toBeNull();
    expect(realOrgUrl('https://nvhousing.org')).toBe('https://nvhousing.org');
    expect(mergeBranding({ org_url: 'https://example.org' }, null).org_url).toBeNull();
  });
});
