import { NextResponse } from 'next/server';
import { callClaude, extractJSON, deDash } from '@/lib/claude';
import { createAdminClient } from '@/lib/supabase';
import { STORY_COMPOSE_PROMPT, STORY_REVISE_PROMPT, composeSystemBlocks } from '@/lib/story-interview-prompt';
import { storyComposeSchema, parseBody } from '@/lib/schemas';
import { chatLimiter, getClientIp } from '@/lib/rate-limit';
import { enforceDailyQuota, resolveUsageIdentity } from '@/lib/usage-quota';
import { verifyTurnstile } from '@/lib/turnstile';
import { draftProblemDetails, draftWordBudget, draftWordTarget, hasRhetoricalCadence, repairDraft, tellerNotes, type DraftProblem } from '@/lib/story-draft-check';
import { detectLanguage } from '@/lib/language';
import { isRatherNotSay, storyMinWords } from '@/lib/copy/storyteller';
import { campaignSlugCandidates } from '@/lib/campaign-slug-redirects';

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
  // read as an answer (audit 2026-09-29).
  const transcript = messages
    .map((m) => `${m.role === 'user' ? 'Storyteller' : 'Guide'}: ${m.content}`)
    .join('\n\n');
  // "Rather not say" is a button, not the storyteller's words.
  const tellerText = messages.filter((m) => m.role === 'user' && !isRatherNotSay(m.content)).map((m) => m.content).join('\n');
  const tellerMsgs = messages.filter((m) => m.role === 'user' && !isRatherNotSay(m.content)).map((m) => m.content);
  const tellerWords = tellerText.split(/\s+/).filter(Boolean).length;

  // Campaign language and names (best effort): the language picks which
  // messages the storyteller sees; the organization's name may appear in the
  // draft without counting as an invented proper noun.
  let language: 'en' | 'es' = detectLanguage(tellerText);
  const allow: string[] = [];
  try {
    const admin = createAdminClient();
    const { data: campaign } = await admin
      .from('campaigns')
      .select('language, org_name, headline')
      .in('slug', campaignSlugCandidates(campaignSlug))
      .single();
    if (campaign?.language === 'es' || campaign?.language === 'en') language = campaign.language;
    for (const v of [campaign?.org_name, campaign?.headline]) if (typeof v === 'string' && v.trim()) allow.push(v);
  } catch {
    // The transcript's own language and an empty allowlist are fine.
  }
  const copy = COPY[language];

  // The same rule the button uses (storyMinWords): 40 of their own words, or
  // 15 when they have said they would rather not say more.
  if (!isRevision && tellerWords < storyMinWords(messages)) {
    return NextResponse.json({ error: copy.needMore }, { status: 422 });
  }
  // A written story, not their answers pasted together: no floor tied to how
  // much they typed. Thin material gives a short story. The cap is 2x their
  // words, 100 to 300.
  const maxWords = draftWordBudget(tellerWords);
  const target = draftWordTarget(tellerWords);
  const minWords = null;

  try {
    // Revision mode: the storyteller has a draft and a plain-language edit
    // request; the transcript stays the source of truth for facts.
    const userContent = isRevision
      ? `INTERVIEW TRANSCRIPT (source of truth for facts):\n${transcript}\n\nCURRENT TITLE: ${currentTitle?.trim() || '(none)'}\n\nCURRENT DRAFT:\n${currentBody!.trim()}\n\nSTORYTELLER'S EDIT REQUEST: ${revisionNote!.trim()}`
      : transcript;
    const systemBase = isRevision ? STORY_REVISE_PROMPT : STORY_COMPOSE_PROMPT;
    const lengthNote = isRevision ? '' : `\n\nThe storyteller wrote ${tellerWords} words in total. Write a complete short story of about ${target.low} to ${maxWords} words, using every fact they gave. Never add anything to reach a length.`;
    type Composed = { title?: string; body?: string; notes?: unknown };
    let json = null as Composed | null;
    let correction = '';
    let remaining: DraftProblem[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await callClaude(composeSystemBlocks(systemBase, lengthNote, correction), userContent, 1600, { feature: isRevision ? 'story-revise' : 'story-compose' });
      json = extractJSON(text) as Composed | null;
      // An empty body is the composer saying the storyteller wrote nothing
      // about the campaign's topic. That is an answer, not a failure: an
      // off-topic rant used to come back as a memo titled "No usable story
      // collected".
      if (!isRevision && json && typeof json.body === 'string' && json.body.trim().length === 0) {
        return NextResponse.json({ error: copy.offTopic }, { status: 422 });
      }
      if (!json || typeof json.body !== 'string' || json.body.trim().length < 20) break;
      const problems = draftProblemDetails(json.body, tellerText, isRevision ? null : maxWords, isRevision ? null : target.low, { allow, requireNumbers: !isRevision, title: isRevision ? undefined : json.title, addedStatus: !isRevision });
      if (!isRevision && typeof json.title === 'string' && hasRhetoricalCadence(json.title)) {
        problems.push({ code: 'cadence', detail: '', message: 'the title has a rhetorical shape; make it a plain statement of the issue in their terms' });
      }
      remaining = problems;
      if (problems.length === 0 || attempt === 1) break;
      correction = `YOUR PREVIOUS DRAFT HAD THESE PROBLEMS: ${problems.map((p) => p.message).join('; ')}. Rewrite it using only what the storyteller said, still as a written story.`;
    }

    if (!json || typeof json.body !== 'string' || json.body.trim().length < 20) {
      return NextResponse.json(
        { error: isRevision ? copy.editFailed : copy.needMore },
        { status: 422 }
      );
    }

    // An added status phrase or banned shape that survived the retry: drop the
    // sentence, or fall back to a plain title in the teller's own words.
    if (!isRevision && remaining.some((p) => p.code === 'added_status' || p.code === 'cadence')) {
      const fixed = repairDraft(typeof json.title === 'string' ? json.title : '', json.body, tellerMsgs);
      if ((fixed.removed.length || fixed.titleReplaced) && fixed.body.trim().length >= 20) {
        json.title = fixed.title;
        json.body = fixed.body;
        remaining = remaining.filter((p) => p.code !== 'added_status' && p.code !== 'cadence');
        const again = draftProblemDetails(json.body, tellerText, maxWords, null, { allow, requireNumbers: true, title: json.title });
        remaining = [...remaining, ...again.filter((p) => p.code === 'added_status' || p.code === 'cadence')];
      }
    }

    // A problem that survived the retry ships with the draft, but the
    // storyteller is told exactly what to check (audit 2026-10-23).
    if (remaining.length) {
      console.warn('[stories/compose] draft kept problems after retry:', remaining.map((p) => p.message).join('; '));
    }
    const modelNotes = Array.isArray(json.notes)
      ? (json.notes as unknown[]).filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map((n) => deDash(n.trim()).slice(0, 240))
          // A note is about their story. One that talks about our rules is dropped.
          .filter((n) => !/\b(guidelines?|instructions?|system prompt|the prompt|not allowed|rules? (?:say|flag|require)|pautas|instrucciones)\b/i.test(n))
      : [];
    const notes = [...tellerNotes(remaining, language), ...modelNotes].slice(0, 8);
    return NextResponse.json({
      title: deDash((json.title || '').slice(0, 120)),
      body: deDash(json.body.trim().slice(0, 8000)),
      notes,
    });
  } catch (err) {
    console.error('Story compose API error:', err);
    return NextResponse.json({ error: copy.failed }, { status: 500 });
  }
}
