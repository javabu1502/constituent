/**
 * Wake the webform delivery worker.
 *
 * Senate offices that are not on CWC are filed through their own contact
 * forms, which needs Playwright, which cannot run on Vercel. So the drain
 * lives in a GitHub Actions workflow (.github/workflows/webform-drain.yml)
 * and that workflow asks to be scheduled every twenty minutes.
 *
 * It does not run every twenty minutes. GitHub throttles scheduled events,
 * and on 2026-12-02 the last five runs were 8 to 22 hours apart: about 2.7
 * runs a day against the 72 the cron asks for. A queued message therefore
 * waited up to half a day before anyone tried to file it, and nothing in the
 * product said so. The CWC queue never had this problem because it drains
 * from a Vercel cron, which fires when it says it will.
 *
 * The fix keeps Playwright on a real runner and stops relying on GitHub's
 * scheduler: `workflow_dispatch` is already enabled on the workflow, so both
 * the enqueue path and a Vercel cron can start a run on demand.
 *
 * Ships dark. With no GITHUB_DISPATCH_TOKEN every call is a no-op and
 * delivery falls back to whenever GitHub's schedule next fires, which is
 * exactly today's behaviour.
 */

const OWNER = process.env.GITHUB_DISPATCH_OWNER ?? 'javabu1502';
const REPO = process.env.GITHUB_DISPATCH_REPO ?? 'constituent';
const WORKFLOW = 'webform-drain.yml';
const REF = process.env.GITHUB_DISPATCH_REF ?? 'main';

export type DispatchResult =
  | { dispatched: true }
  | { dispatched: false; reason: 'no_token' | 'http_error' | 'network_error'; detail?: string };

/**
 * Ask GitHub to run the webform drain now.
 *
 * Never throws. A send must not fail because the worker could not be woken:
 * the row is already durably queued, and the workflow's own schedule remains
 * as the backstop.
 */
export async function dispatchWebformDrain(): Promise<DispatchResult> {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) return { dispatched: false, reason: 'no_token' };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: REF }),
      },
    );

    // 204 No Content is the documented success.
    if (res.status === 204) return { dispatched: true };

    const detail = `${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`;
    console.error('[webform-dispatch] GitHub refused the dispatch:', detail);
    return { dispatched: false, reason: 'http_error', detail };
  } catch (e) {
    const detail = (e as Error).message;
    console.error('[webform-dispatch] dispatch failed:', detail);
    return { dispatched: false, reason: 'network_error', detail };
  }
}
