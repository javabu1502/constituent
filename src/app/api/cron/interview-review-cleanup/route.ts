import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isCronRequest } from '@/lib/admin-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/cron/interview-review-cleanup: daily. Deletes kept answers once their month is up. */
export async function GET(request: NextRequest) {
  if (!isCronRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = createAdminClient();
  const { data, error } = await db
    .from('interview_reviews')
    .delete()
    .lt('expires_at', new Date().toISOString())
    .select('id');
  if (error) {
    console.error('[interview-review-cleanup] failed:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ deleted: data?.length ?? 0 });
}
