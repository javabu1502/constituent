import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { dispatchWebformDrain } from '@/lib/webform/dispatch';
import { isCronRequest } from '@/lib/admin-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/cron/webform-dispatch — wake the webform worker if work is waiting.
 *
 * The drain itself cannot live on Vercel (Playwright), so it runs in GitHub
 * Actions. Its own `schedule` is unreliable: GitHub throttles scheduled
 * events, and on 2026-12-02 consecutive runs were 8 to 22 hours apart
 * against a cron asking for every twenty minutes. Messages sat queued for
 * most of a day.
 *
 * enqueueWebformDelivery already dispatches a run the moment a message is
 * queued. This is the backstop for everything that path cannot cover: a
 * dispatch that failed, a row released back to the queue by a crashed
 * worker, a retry whose run_after has come due, and anything an admin
 * approves out of 'held' later.
 *
 * Only dispatches when a row is actually claimable, so a quiet queue costs
 * one cheap count query and starts no runner.
 */
export async function GET(request: NextRequest) {
  if (!isCronRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (process.env.WEBFORM_DELIVERY_ENABLED !== 'true') {
    return NextResponse.json({ skipped: true, reason: 'WEBFORM_DELIVERY_ENABLED is not true' });
  }

  try {
    const db = createAdminClient();
    const nowIso = new Date().toISOString();

    // Claimable means queued and due, or leased with a lease that has run
    // out. The second case is a worker that died mid-run: the claim function
    // reclaims such a row, but this check used to count only 'queued', so a
    // crashed run left its row stranded until GitHub's own schedule next
    // fired, which is hours. A row whose run_after is in the future is a
    // backoff we should not cut short.
    const { count, error } = await db
      .from('webform_send_queue')
      .select('id', { count: 'exact', head: true })
      .or(
        `and(status.eq.queued,run_after.is.null),and(status.eq.queued,run_after.lte.${nowIso}),and(status.eq.leased,lease_expires_at.lt.${nowIso})`,
      );

    if (error) {
      console.error('[webform-dispatch] queue read failed:', error.message);
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const waiting = count ?? 0;
    if (waiting === 0) return NextResponse.json({ ok: true, waiting: 0, dispatched: false });

    const result = await dispatchWebformDrain();
    console.log(`[webform-dispatch] ${waiting} waiting, dispatch=${JSON.stringify(result)}`);
    return NextResponse.json({ ok: true, waiting, ...result });
  } catch (e) {
    const err = e as Error;
    console.error('[webform-dispatch] failed:', err.message);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
