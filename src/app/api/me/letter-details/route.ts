import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { profileLimiter } from '@/lib/rate-limit';
import { latestLetterDetails } from '@/lib/my-letters';

export const dynamic = 'force-dynamic';

/**
 * GET /api/me/letter-details
 * Details from the signed-in person's most recent letter. The address comes
 * from the session, never from the request, so nobody can look up another
 * person's letters. Takes no parameters.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const limit = profileLimiter.check(user.id);
  if (!limit.success) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter ?? 60) } },
    );
  }
  void request;

  const details = await latestLetterDetails(createAdminClient(), user.email);
  return NextResponse.json(details ?? {}, { headers: { 'Cache-Control': 'private, no-store' } });
}
