import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { createClient } from '@/lib/supabase/server';
import { rateLimit, getClientIp } from '@/lib/rate-limit';
import { verifyTurnstile } from '@/lib/turnstile';
import { interviewReviewSchema, reviewExpiry } from '@/lib/interview-review';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limiter = rateLimit({ windowMs: 60 * 60_000, maxRequests: 6 });

/**
 * POST /api/interview-review: keep one person's answers to the letter guide,
 * and the letter written from them, for one month. Called only when the person
 * ticked the box on the main website's send screen. It takes no campaign: an
 * organization's campaign and a story never reach this route.
 */
export async function POST(request: NextRequest) {
  if (!limiter.check(getClientIp(request)).success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const parsed = interviewReviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const { transcript, letter, lang, turnstileToken } = parsed.data;
  if (!(await verifyTurnstile(turnstileToken ?? ''))) {
    return NextResponse.json({ error: 'Verification failed' }, { status: 403 });
  }

  // Tied to the account when signed in, so deleting the account deletes this too.
  let userId: string | null = null;
  try {
    const supabase = await createClient();
    userId = (await supabase.auth.getUser()).data.user?.id ?? null;
  } catch { /* not signed in */ }

  const db = createAdminClient();
  const { error } = await db.from('interview_reviews').insert({
    user_id: userId,
    language: lang,
    transcript,
    letter_body: letter,
    expires_at: reviewExpiry(),
  });
  if (error) {
    console.error('[interview-review] insert failed:', error.message);
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
