import { describe, it, expect, vi } from 'vitest';
import {
  normalizeEmail,
  parseEmailParam,
  safeRedirectPath,
  signInHref,
  shouldShowReturnLine,
  ilikeExact,
} from '@/lib/return-link';
import { claimLettersForEmail } from '@/lib/my-letters';
import { constituentEmailCopy, signInLine } from '@/lib/cwc/notify';
import { renderStageAdvanceEmail } from '@/lib/campaign-updates';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('email normalisation', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Jane@Example.COM ')).toBe('jane@example.com');
    expect(normalizeEmail(null)).toBe('');
  });

  it('claims letters case-insensitively with the pattern escaped', async () => {
    const calls: Array<[string, unknown[]]> = [];
    const chain: Record<string, unknown> = {};
    for (const m of ['update', 'is', 'ilike']) {
      chain[m] = (...a: unknown[]) => {
        calls.push([m, a]);
        return chain;
      };
    }
    const admin = { from: vi.fn(() => chain) } as unknown as SupabaseClient;
    await claimLettersForEmail(admin, 'u1', '  Jane_Doe@Example.com ');
    expect(calls).toContainEqual(['ilike', ['advocate_email', 'jane\\_doe@example.com']]);
    expect(calls).toContainEqual(['update', [{ user_id: 'u1' }]]);
  });

  it('does nothing without an email', async () => {
    const admin = { from: vi.fn() } as unknown as SupabaseClient;
    await claimLettersForEmail(admin, 'u1', '  ');
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('escapes ilike wildcards', () => {
    expect(ilikeExact('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });
});

describe('?email= validation', () => {
  it('accepts a normal address and normalises it', () => {
    expect(parseEmailParam(' Jane@Example.com ')).toBe('jane@example.com');
  });
  it('rejects malformed, markup and oversized values', () => {
    expect(parseEmailParam('not-an-email')).toBeNull();
    expect(parseEmailParam('<script>alert(1)</script>@x.co')).toBeNull();
    expect(parseEmailParam('a b@x.co')).toBeNull();
    expect(parseEmailParam(`${'a'.repeat(260)}@x.co`)).toBeNull();
    expect(parseEmailParam(null)).toBeNull();
    expect(parseEmailParam('')).toBeNull();
  });
  it('builds an encoded link and drops invalid addresses', () => {
    expect(signInHref('a+b@x.co')).toBe('/login?email=a%2Bb%40x.co');
    expect(signInHref('bad')).toBe('/login');
    expect(signInHref('a@x.co', 'https://mydemocracy.app/')).toBe('https://mydemocracy.app/login?email=a%40x.co');
  });
  it('keeps the open-redirect protection', () => {
    expect(safeRedirectPath('/dashboard/x')).toBe('/dashboard/x');
    expect(safeRedirectPath('//evil.com')).toBe('/dashboard');
    expect(safeRedirectPath('/\\evil.com')).toBe('/dashboard');
    expect(safeRedirectPath('https://evil.com')).toBe('/dashboard');
    expect(safeRedirectPath(null)).toBe('/dashboard');
  });
});

describe('done-screen line visibility', () => {
  it('shows only when signed out with a usable email', () => {
    expect(shouldShowReturnLine(false, 'a@x.co')).toBe(true);
    expect(shouldShowReturnLine(true, 'a@x.co')).toBe(false);
    expect(shouldShowReturnLine(null, 'a@x.co')).toBe(false);
    expect(shouldShowReturnLine(false, '')).toBe(false);
    expect(shouldShowReturnLine(false, 'nope')).toBe(false);
  });
});

describe('closing line in emails', () => {
  it('is added to the constituent notices with the address prefilled and no token', () => {
    const { html } = constituentEmailCopy(
      { channel: 'cwc', officialName: 'Sen. X', constituentEmail: 'Jane@Example.com' },
      'delivered',
    );
    expect(html).toContain('To see your letters, <a href="');
    expect(html).toContain('/login?email=jane%40example.com');
    expect(html).not.toMatch(/token|code=/i);
  });
  it('is left out when there is no usable address', () => {
    expect(signInLine(null)).toBe('');
    expect(signInLine('nope')).toBe('');
  });
  it('is added to the update email only when a link is given', () => {
    const base = { orgName: null, billRef: null, parentHeadline: 'H', stageHeadline: 'S', stageUrl: 'https://x', unsubscribeUrl: 'https://u' };
    expect(renderStageAdvanceEmail(base)).not.toContain('To see your letters');
    expect(renderStageAdvanceEmail({ ...base, signInUrl: 'https://x/login?email=a%40x.co' })).toContain('To see your letters, <a href="https://x/login?email=a%40x.co">sign in</a>');
  });
});
