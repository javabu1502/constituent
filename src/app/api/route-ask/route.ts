import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, routeLimiter } from '@/lib/rate-limit';
import { decideRouting } from '@/lib/routing';
import { anthropicRoutingModel } from '@/lib/routing/model';
import { logRoutingDecision } from '@/lib/usage-log';
import { levelOf } from '@/lib/routing/types';

export const runtime = 'nodejs';
export const maxDuration = 30;

const schema = z.object({
  issue: z.string().trim().max(400),
  ask: z.string().trim().max(800).optional(),
  category: z.string().trim().max(80).optional(),
  state: z.string().trim().max(2).optional(),
  city: z.string().trim().max(80).optional(),
  county: z.string().trim().max(80).optional(),
  localBodies: z.array(z.enum(['city', 'county', 'school'])).max(3).optional(),
  lang: z.enum(['en', 'es']).optional(),
});

/**
 * POST /api/route-ask
 * Decide which body can act on what the person asked. Reads nothing and
 * writes nothing: no database, no letter text kept, one log line per decision.
 */
export async function POST(request: NextRequest) {
  const { success, retryAfter } = routeLimiter.check(getClientIp(request));
  if (!success) {
    return NextResponse.json({ error: 'Too many tries in a short time. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success || (!parsed.data.issue && !parsed.data.ask)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const decision = await decideRouting({ ...parsed.data, issue: parsed.data.issue || parsed.data.ask || '' }, anthropicRoutingModel);
  logRoutingDecision({
    source: decision.source,
    level: decision.targets.levels.join('+') || levelOf(decision.bodies[0]),
    body: decision.bodies.join('+'),
    confidence: decision.confidence,
    status: decision.status,
    needsConfirmation: decision.needsConfirmation,
    checkRan: decision.check.ran,
    checkAgreed: decision.check.agreed,
    checkChanged: decision.check.changed,
  });
  return NextResponse.json({ decision });
}
