import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { dispatchWebformDrain } from '../dispatch';

const ORIGINAL = { ...process.env };

describe('webform drain dispatch', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL };
  });
  afterEach(() => {
    process.env = { ...ORIGINAL };
  });

  it('is a no-op without a token, so the change ships dark', async () => {
    delete process.env.GITHUB_DISPATCH_TOKEN;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(dispatchWebformDrain()).resolves.toEqual({ dispatched: false, reason: 'no_token' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('treats GitHub 204 as dispatched', async () => {
    process.env.GITHUB_DISPATCH_TOKEN = 'ghp_test';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    await expect(dispatchWebformDrain()).resolves.toEqual({ dispatched: true });
  });

  it('posts to the workflow dispatch endpoint with the ref', async () => {
    process.env.GITHUB_DISPATCH_TOKEN = 'ghp_test';
    process.env.GITHUB_DISPATCH_OWNER = 'javabu1502';
    process.env.GITHUB_DISPATCH_REPO = 'constituent';
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    await dispatchWebformDrain();
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://api.github.com/repos/javabu1502/constituent/actions/workflows/webform-drain.yml/dispatches',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ ref: 'main' });
  });

  // A send must never fail because the worker could not be woken. The row is
  // already durably queued and the cron backstop will try again.
  it('reports an HTTP refusal instead of throwing', async () => {
    process.env.GITHUB_DISPATCH_TOKEN = 'ghp_test';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Bad credentials', { status: 401 }));
    const r = await dispatchWebformDrain();
    expect(r.dispatched).toBe(false);
    expect(r).toMatchObject({ reason: 'http_error' });
  });

  it('swallows a network error', async () => {
    process.env.GITHUB_DISPATCH_TOKEN = 'ghp_test';
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNRESET'));
    const r = await dispatchWebformDrain();
    expect(r.dispatched).toBe(false);
    expect(r).toMatchObject({ reason: 'network_error', detail: 'ECONNRESET' });
  });
});
