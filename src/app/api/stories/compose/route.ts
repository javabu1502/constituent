import { NextResponse } from 'next/server';
import { callClaude } from '@/lib/claude';
import { createAdminClient } from '@/lib/supabase';
import { storyComposeSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { verifyTurnstile } from '@/lib/turnstile';
import { composeStory } from '@/lib/story-compose';
import { EXTRAS_MODEL } from '@/lib/story-extras';
import { detectLanguage } from '@/lib/language';
import { isRatherNotSay, storyMinWords } from '@/lib/copy/storyteller';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';
import { errInfo } from '@/lib/safe-log';

// Two drafting passes plus parsing can run past the default function limit.
export const maxDuration = 60;

/**
 * POST /api/stories/compose
 * Compose a first-person story draft from the interview transcript.
 * Returns { title, body, notes }. The storyteller reviews + edits before consenting.
 */

const COPY = {
  en: {
    needMore: 'Could not compose a story yet. Try sharing a little more first.',
    editFailed: 'Could not make that edit. Try rewording the request.',
    failed: 'Something went wrong composing your story. Please try again.',
    offTopic: 'There is no story about this campaign’s topic in what you wrote yet. Add a little about your own experience with it and try again.',
  },
  es: {
    needMore: 'Todavía no pudimos redactar una historia. Comparta un poco más primero.',
    editFailed: 'No pudimos hacer ese cambio. Intente expresar la solicitud de otra forma.',
    failed: 'Algo salió mal al redactar su historia. Inténtelo de nuevo.',
    offTopic: 'Todavía no hay una historia sobre el tema de esta campaña en lo que escribió. Agregue un poco sobre su propia experiencia con el tema e inténtelo de nuevo.',
  },
} as const;

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const { success, retryAfter } = chatLimiter.check(ip);
  if (!success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'The story guide is unavailable right now. Please try again in a few minutes.' }, { status: 503 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = parseBody(storyComposeSchema, raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { campaignSlug, messages, turnstileToken, currentBody, currentTitle, revisionNote } = parsed.data;
  const isRevision = !!(revisionNote?.trim() && currentBody?.trim());

  const identity = await resolveUsageIdentity(ip);
  if (process.env.TURNSTILE_SECRET_KEY) {
    // Storytelling is lenient on a MISSING token: an organization's testers hit
    // "CAPTCHA verification failed" on 2026-10-09 because their network never
    // produced a Turnstile token. These routes are rate limited per IP and
    // daily-quota'd, and the org reviews every story, so a missing token is
    // allowed; a token that is present but invalid is still rejected.
    const valid = await verifyTurnstile(turnstileToken || '', { strict: false });
    if (!valid) {
      return NextResponse.json({ error: 'We could not confirm you are a person. Reload the page and try again.' }, { status: 403 });
    }
  }
  const { allowed } = await enforceDailyQuota(ip, 'chat', identity);
  if (!allowed) {
    return NextResponse.json({ error: 'Daily limit reached. Try again tomorrow.' }, { status: 429 });
  }

  // The storyteller's own words are the only source of facts. Guide turns are
  // kept as context, clearly marked, so an unanswered question can never be
  // read as an answer (audit 2026-09-29). "Rather not say" is a button, not
  // the storyteller's words.
  const tellerText = messages.filter((m) => m.role === 'user' && !isRatherNotSay(m.content)).map((m) => m.content).join('\n');
  const tellerWords = tellerText.split(/\s+/).filter(Boolean).length;

  // Campaign language and names (best effort): the language picks which
  // messages the storyteller sees; the organization's name may appear in the
  // draft without counting as an invented proper noun.
  let language: 'en' | 'es' = detectLanguage(tellerText);
  const allow: string[] = [];
  const topic: string[] = [];
  try {
    const admin = createAdminClient();
    const { data: campaign } = await admin
      .from('campaigns')
      .select('language, org_name, headline, story_prompt')
      .in('slug', campaignSlugCandidates(campaignSlug))
      .single();
    if (campaign?.language === 'es' || campaign?.language === 'en') language = campaign.language;
    for (const v of [campaign?.org_name, campaign?.headline]) if (typeof v === 'string' && v.trim()) allow.push(v);
    for (const v of [campaign?.headline, campaign?.story_prompt]) if (typeof v === 'string' && v.trim()) topic.push(v);
  } catch {
    // The transcript's own language and an empty allowlist are fine.
  }
  const copy = COPY[language];

  // The same rule the button uses (storyMinWords): 40 of their own words, or
  // 15 when they have said they would rather not say more.
  if (!isRevision && tellerWords < storyMinWords(messages)) {
    return NextResponse.json({ error: copy.needMore }, { status: 422 });
  }
  try {
    // One shared composer (src/lib/story-compose.ts): no length floor, no
    // "too short" retry, one retry that names any sentence that adds something,
    // then the sentence is dropped. The transcript stays the source of truth
    // for a revision too.
    const result = await composeStory({
      messages,
      allow,
      topic,
      language,
      currentBody,
      currentTitle,
      revisionNote,
      complete: (blocks, userContent, maxTokens, feature) => callClaude(blocks, userContent, maxTokens, { feature }),
      // Step one, the fact list. Steady output matters more than variety here.
      completeFacts: (blocks, userContent, maxTokens, feature) => callClaude(blocks, userContent, maxTokens, { feature, temperature: 0 }),
      // The title check and its one retry: a small model, strict JSON. Any failure leaves the title as written.
      judge: (system, user) => callClaude(system, user, 200, { model: EXTRAS_MODEL, temperature: 0, signal: AbortSignal.timeout(8000), feature: 'story-title-check' }),
    });
    if (!result.ok) {
      if (result.reason === 'off_topic') return NextResponse.json({ error: copy.offTopic }, { status: 422 });
      return NextResponse.json({ error: result.reason === 'edit_failed' ? copy.editFailed : copy.needMore }, { status: 422 });
    }
    return NextResponse.json({ title: result.title, body: result.body, notes: result.notes });
  } catch (err) {
    console.error('Story compose API error:', errInfo(err));
    return NextResponse.json({ error: copy.failed }, { status: 500 });
  }
}
