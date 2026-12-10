import { NextRequest, NextResponse } from 'next/server';
import { confirmAndRelease } from '@/lib/send-confirmation';

// Delivery reaches congressional endpoints through the static-IP proxy.
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/confirm-send { token }
 * The sender pressed Confirm on /confirm-send/[token]. Releases every letter
 * waiting on that confirmation. Safe to repeat.
 */
export async function POST(request: NextRequest) {
  let token = '';
  try {
    token = String(((await request.json()) as { token?: unknown }).token ?? '');
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const view = await confirmAndRelease(token);
  if (view.state === 'not_found') return NextResponse.json(view, { status: 404 });
  if (view.state === 'expired') return NextResponse.json(view, { status: 410 });
  return NextResponse.json(view);
}
