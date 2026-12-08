import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isCampaignClosed } from '@/lib/campaign-close';
import { createClient } from '@/lib/supabase/server';
import { trackSendSchema, parseBody } from '@/lib/schemas';
import { hasStarterPlaceholder } from '@/lib/send-flow';
import { writeLimiter, getClientIp } from '@/lib/rate-limit';
import { resolveUsageIdentity, enforceOfficeSendQuota, enforceDailyQuota, hashIp } from '@/lib/usage-quota';
import { recordSendRefusal } from '@/lib/send-refusals';
import { verifyTurnstile } from '@/lib/turnstile';
import { captchaStrictFor } from '@/lib/campaign-captcha';
import { enqueueCwcDeliveries } from '@/lib/cwc';
import { campaignOrganization } from '@/lib/cwc/organization';
import { routerFederalBasis } from '@/lib/cwc/router-basis';
import { decideFederalMatterConfirmed, isValidFederalBasis, isFederalRouterEvidence, logFederalBlock, type FederalBasis, type FederalGateResult } from '@/lib/cwc/federal-gate';
import { cwcQueueRow } from '@/lib/cwc/queue';
import { buildCwcQueueItem, shouldEnqueueCwc, type CampaignBillContext } from '@/lib/cwc/enqueue-from-send';
import { buildWebformQueueItem, enqueueWebformDelivery, webformQueueRow } from '@/lib/webform/queue';
import { CWC_MESSAGE_STATUS, WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from '@/lib/cwc/message-status';
import { isStrongerStatus } from '@/lib/delivery-status';
import { locTopicsForIssueArea } from '@/lib/cwc/topics';
import { normalizeEmail } from '@/lib/return-link';
import { errInfo, dbErr } from '@/lib/safe-log';

// The CWC enqueue path (after()) reaches congressional endpoints through the
// undici static-IP proxy — Node runtime required.
export const runtime = 'nodejs';
// The CWC enqueue runs an LLM content screen before responding (~2-5s).
export const maxDuration = 60;

/** What the client is told about CWC delivery for this send. */
export type CwcSendStatus =
  | 'queued' | 'held' | 'blocked' | 'skipped' | 'error'
  // The letter was already in the queue, so nothing new was queued and the
  // writer is told which of the two is true rather than "queued".
  | 'already_delivered' | 'already_in_progress'
  // Nothing marked the letter a federal matter, so it was not queued for Congress.
  | 'not_federal';

/**
 * POST /api/track-send
 * Log a message send event to Supabase
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const { success, retryAfter } = writeLimiter.check(ip);
  if (!success) {
    await recordSendRefusal('rate_limited', { status: 429, ipHash: hashIp(ip) });
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    await recordSendRefusal('invalid_json', { status: 400, ipHash: hashIp(ip) });
    return NextResponse.json(
      { error: 'Invalid JSON in request body' },
      { status: 400 }
    );
  }

  const parsed = parseBody(trackSendSchema, raw);
  if (!parsed.success) {
    // A rejected payload was never parsed, so every field logged as null and
    // the refusal could not say what it was. Eight months of state and local
    // sends were refused and the table recorded only that something had been.
    // Pull the identifying bits off the raw body so the next one names itself.
    const r = (raw ?? {}) as Record<string, unknown>;
    const rawLegislatorId = typeof r.legislator_id === 'string' ? r.legislator_id : null;
    console.error('[track-send] schema rejected:', {
      level: typeof r.legislator_level === 'string' ? r.legislator_level : null,
      idLength: rawLegislatorId?.length ?? null,
      status: typeof r.delivery_status === 'string' ? r.delivery_status : null,
      detail: parsed.error,
    });
    await recordSendRefusal('schema_rejected', {
      status: 400,
      ipHash: hashIp(ip),
      legislatorId: rawLegislatorId?.slice(0, 120) ?? null,
      campaignId: typeof r.campaign_id === 'string' ? r.campaign_id : null,
    });
    return NextResponse.json(
      { error: parsed.error },
      { status: 400 }
    );
  }

  const body = parsed.data;

  // A letter we deliver must not carry the bracketed prompt a starter draft
  // leaves where the person's own words go. The page already stops this; the
  // check is repeated here because this is the last point before an office
  // receives it. Sends the person makes from their own mail app are theirs.
  if (
    (body.delivery_status === 'cwc_submitted' || body.delivery_status === 'webform_submitted') &&
    hasStarterPlaceholder(body.message_body)
  ) {
    await recordSendRefusal('placeholder_body', {
      status: 422,
      campaignId: body.campaign_id || null,
      ipHash: hashIp(ip),
      legislatorId: body.legislator_id,
    });
    return NextResponse.json(
      { error: 'Your message still has a bracketed line to fill in. Replace it with your own words, or delete it, and send again.' },
      { status: 422 },
    );
  }

  // A scheduled canary walks this path every day so a payload shape we have
  // stopped accepting is found by us rather than by a constituent. The state
  // and local ids were rejected here for eight months while the page said
  // the message was counted, and nothing noticed because nothing was looking.
  //
  // It validates and stops: no row, no delivery, no side effects. Without
  // dry_run the secret does nothing, so the request still faces the bot check.
  const canarySecret = process.env.CANARY_SECRET;
  const isCanaryDryRun =
    !!canarySecret &&
    request.headers.get('x-canary-secret') === canarySecret &&
    (raw as { dry_run?: unknown }).dry_run === true;
  if (isCanaryDryRun) {
    // The dry run used to stop here, having proved only that zod accepted the
    // payload. That is the wrong layer. trackSendSchema takes
    // legislator_level as z.string().max(20), so 'local' sailed through it
    // while the database's own messages_legislator_level_check allowed just
    // 'federal' and 'state' and rejected every single local message with a
    // 500 — 0 local rows ever written, found 2026-12-02 by reading
    // send_refusals, not by this canary. The check that caught nothing was
    // written in response to exactly this kind of silent rejection.
    //
    // So round-trip it: insert the row the real path would insert, then
    // delete it. Every column default, type and check constraint gets
    // exercised. Nothing is kept.
    const probe = createAdminClient();
    const { data: probeRow, error: probeError } = await probe
      .from('messages')
      .insert({
        advocate_name: body.advocate_name,
        advocate_email: normalizeEmail(body.advocate_email) || null,
        advocate_city: body.advocate_city,
        advocate_state: body.advocate_state,
        advocate_district: body.advocate_district || null,
        legislator_name: body.legislator_name,
        legislator_id: body.legislator_id,
        legislator_party: body.legislator_party,
        legislator_level: body.legislator_level,
        legislator_chamber: body.legislator_chamber,
        issue_area: body.issue_area,
        issue_subtopic: body.issue_subtopic,
        issue_topic: locTopicsForIssueArea(body.issue_area, undefined, body.issue_subtopic)[0],
        message_body: '',
        delivery_method: body.delivery_method,
        delivery_status: body.delivery_status,
        message_intent: body.message_intent || null,
        user_id: null,
        campaign_id: null,
      })
      .select('id')
      .single();

    if (probeRow) {
      const { error: cleanupError } = await probe.from('messages').delete().eq('id', probeRow.id);
      // A probe row left behind would be counted as a real send forever.
      if (cleanupError) console.error('[track-send] canary probe row NOT deleted:', probeRow.id, cleanupError.message);
    }

    // The queue is the second place a federal send can be refused by the
    // database, and nothing exercised it: a check constraint or a missing
    // column there loses a congressional letter at enqueue. Build the real
    // queue item from this payload, write it as a HELD row in the TEST
    // environment (held rows are invisible to every drain, and the test
    // environment is never drained by production), then delete it. Nothing is
    // screened, claimed, sent or notified.
    let queueProbe: { ok: boolean; error?: string } | undefined;
    if (body.cwc && body.legislator_level === 'federal') {
      queueProbe = { ok: true };
      const probeKey = `canary:${probeRow?.id ?? 'no-row'}`;
      try {
        const built = buildCwcQueueItem({ body, cwc: body.cwc, campaign: null, messageId: probeRow?.id ?? 'canary' });
        if (!built.ok) {
          queueProbe = { ok: false, error: `could not build a queue item: ${built.skip}` };
        } else {
          const { error: qErr } = await probe.from('cwc_send_queue').insert(cwcQueueRow({ ...built.item, messageKey: probeKey }, 'test', 'held'));
          if (qErr) queueProbe = { ok: false, error: `cwc_send_queue: ${qErr.code}: ${qErr.message}` };
          const { error: qDel } = await probe.from('cwc_send_queue').delete().eq('message_key', probeKey).eq('environment', 'test');
          if (qDel) console.error('[track-send] canary cwc queue probe row NOT deleted:', probeKey, qDel.message);
        }
        if (body.legislator_chamber === 'senate') {
          const parts = body.advocate_name.trim().split(/\s+/);
          const { error: wErr } = await probe.from('webform_send_queue').insert(webformQueueRow({
            messageKey: probeKey, messageId: probeRow?.id, officialId: body.legislator_id, officialName: body.legislator_name,
            formUrl: 'recipe:canary',
            constituent: { prefix: body.cwc.prefix, firstName: parts[0], lastName: parts.slice(1).join(' ') || parts[0], email: body.cwc.email, street: body.cwc.street, city: body.advocate_city, state: body.advocate_state, zip: body.cwc.zip },
            message: { subject: body.cwc.subject, body: 'canary', topic: body.issue_area },
          }, 'held'));
          if (wErr) queueProbe = { ok: false, error: `webform_send_queue: ${wErr.code}: ${wErr.message}` };
          const { error: wDel } = await probe.from('webform_send_queue').delete().eq('message_key', probeKey);
          if (wDel) console.error('[track-send] canary webform queue probe row NOT deleted:', probeKey, wDel.message);
        }
      } catch (e) {
        queueProbe = { ok: false, error: (e as Error).message };
      }
    }

    return NextResponse.json({
      ok: !probeError && (queueProbe?.ok ?? true),
      dryRun: true,
      level: body.legislator_level,
      legislatorIdLength: body.legislator_id.length,
      hasChamber: typeof body.legislator_chamber === 'string',
      insertOk: !probeError,
      insertError: probeError ? `${probeError.code}: ${probeError.message}` : undefined,
      ...(queueProbe ? { queueInsertOk: queueProbe.ok, queueInsertError: queueProbe.error } : {}),
    });
  }

  const identity = await resolveUsageIdentity(ip);
  if (process.env.TURNSTILE_SECRET_KEY) {
    // Bot check stays on for the general website, off for an organization's
    // campaign (see src/lib/campaign-captcha.ts).
    const strict = await captchaStrictFor({ userId: identity.userId, campaignId: body.campaign_id || null });
    const valid = await verifyTurnstile(body.turnstileToken || '', { strict });
    if (!valid) {
      await recordSendRefusal('captcha_failed', {
        status: 403, campaignId: body.campaign_id || null, userId: identity.userId, ipHash: identity.ipHash,
      });
      return NextResponse.json({ error: 'CAPTCHA verification failed' }, { status: 403 });
    }
  }

  // If user_id is provided, verify it matches the authenticated user
  let verifiedUserId: string | null = body.user_id || null;
  if (verifiedUserId) {
    try {
      const authClient = await createClient();
      const { data: { user } } = await authClient.auth.getUser();
      if (!user || user.id !== verifiedUserId) {
        verifiedUserId = user?.id || null;
      }
    } catch {
      verifiedUserId = null;
    }
  }

  // There used to be a 7-day per-legislator cooldown here. Removed
  // 2026-12-02 (Jared: "I don't love the 7 day cooldown"). It had never
  // once fired in production — send_refusals held zero of them — because it
  // ran only for signed-in users and almost every send is anonymous. It was
  // also wrong in three ways: it was per-legislator rather than per-topic,
  // so writing about student loans blocked you from writing about anything
  // else to that office for a week; it counted rows this route writes for
  // "open email" and "copy" clicks, which deliver nothing; and it applied
  // only to signed-in users, so creating an account bought you a
  // restriction that staying logged out did not.
  //
  // The per-office daily cap below is the real guard. It counts only what we
  // actually deliver, through CWC or an office's own web form, and it keys
  // on email or user id so it covers anonymous senders too. That is the
  // limit that protects our standing with the offices.

  // Per-office daily cap on messages WE deliver to a congressional office.
  // Since the per-legislator cooldown was removed above, this is the only
  // limit standing between one sender and an office.
  //
  // The delivery dedupe does not provide one: it keys on the exact body, so
  // changing a single character produces a new key and a real second
  // delivery. This counts sends, not text, so editing the letter does not
  // buy another one.
  //
  // Only the channels we deliver on. A message the person sends from their
  // own mail app is between them and the office.
  const deliversToOffice =
    !!body.cwc && (body.delivery_status === 'cwc_submitted' || body.delivery_status === 'webform_submitted');
  if (deliversToOffice && body.legislator_id) {
    const officeQuota = await enforceOfficeSendQuota({
      email: body.cwc?.email ?? body.advocate_email ?? null,
      userId: verifiedUserId,
      officialId: body.legislator_id,
    });
    if (!officeQuota.allowed) {
      await recordSendRefusal('office_quota', {
        status: 429, campaignId: body.campaign_id || null, userId: verifiedUserId,
        ipHash: identity.ipHash, legislatorId: body.legislator_id,
      });
      return NextResponse.json(
        {
          error:
            'You have reached the daily limit for messages to this office. Congressional offices treat repeated messages from one person as spam, which costs every constituent who writes through us. Please try again tomorrow, or write to a different official.',
        },
        { status: 429 },
      );
    }
  }

  // The bot check is lenient on org campaigns and lets a request with no
  // token through. For anything we actually deliver to an office, that path
  // gets a durable per-IP daily cap so a script cannot flood offices under
  // our delivery agent by attaching any public campaign's id.
  if (deliversToOffice && !verifiedUserId && !body.turnstileToken) {
    const tokenless = await enforceDailyQuota(ip, 'deliver_without_captcha', identity);
    if (!tokenless.allowed) {
      await recordSendRefusal('captcha_failed', {
        status: 429, campaignId: body.campaign_id || null, userId: null,
        ipHash: identity.ipHash, legislatorId: body.legislator_id,
      });
      return NextResponse.json(
        { error: 'We could not confirm this send came from a person. Please reload the page and try again.' },
        { status: 429 },
      );
    }
  }

  try {
    const supabase = createAdminClient();

    // A campaign the organizer closed stops accepting messages. The
    // participate route and the story route both check this; track-send did
    // not, so a tab left open on a closed campaign kept inserting messages
    // and enqueueing CWC deliveries after the organizer had shut it down.
    let orgCampaign = false;
    if (body.campaign_id) {
      const { data: camp } = await supabase
        .from('campaigns')
        .select('status, is_official, campaign_type')
        .eq('id', body.campaign_id)
        .single();
      // Only an organization campaign takes the flag, the same test the form
      // uses to show the notice. A flag sent for any other campaign is ignored.
      orgCampaign = !!camp && camp.is_official === false && camp.campaign_type !== 'storytelling';
      if (camp && isCampaignClosed(camp.status as string | null)) {
        await recordSendRefusal('campaign_closed', {
          status: 409, campaignId: body.campaign_id, userId: verifiedUserId, ipHash: identity.ipHash,
        });
        return NextResponse.json(
          { error: 'This campaign has closed and is no longer accepting messages.' },
          { status: 409 },
        );
      }
    }

    // The row this request ends up pointing at, whether it was created now
    // or already existed.
    let messageRowId: string | null = null;
    const shareWithOrg = orgCampaign && body.share_with_org === true;


    // One row per person per official per campaign, not one per click.
    //
    // She opens her mail app, copies the text, comes back and opens it again.
    // Each was an insert, so on 2026-11-13 one constituent writing to five
    // officials produced ten rows and every count on the site read it as ten
    // messages. Copying is not sending, and opening twice is not writing
    // twice.
    //
    // Bounded by a week, matching the legislator cooldown: the same person
    // writing to the same office about the same thing a month later is a
    // second message and should look like one.
    const sameSender = normalizeEmail(body.advocate_email);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    type ExistingRow = { id: string; delivery_status: string | null };
    let existing: ExistingRow | null = null;
    if (sameSender) {
      // Wrapped, and deliberately. This is a tidiness lookup: if it cannot
      // run, the right outcome is an extra row, not a constituent losing
      // their message because the deduplication query failed.
      try {
        let q = supabase
          .from('messages')
          .select('id, delivery_status')
          .eq('advocate_email', sameSender)
          .eq('legislator_id', body.legislator_id)
          .gte('created_at', weekAgo)
          .order('created_at', { ascending: false })
          .limit(1);
        q = body.campaign_id ? q.eq('campaign_id', body.campaign_id) : q.is('campaign_id', null);
        const { data: found } = await q.maybeSingle();
        existing = (found as ExistingRow | null) ?? null;
      } catch (e) {
        console.error('[track-send] dedupe lookup failed, inserting a new row:', errInfo(e));
      }
    }

    if (existing) {
      // Only ever forward. A copy click arriving after an open must not
      // reduce what we believe happened.
      if (isStrongerStatus(body.delivery_status, existing.delivery_status)) {
        await supabase
          .from('messages')
          .update({ delivery_status: body.delivery_status, delivery_method: body.delivery_method })
          .eq('id', existing.id);
      }
      messageRowId = existing.id;
      // An earlier click may have made the row shared. An opt-out now always
      // wins. A row is never flipped to shared here. The error is ignored so
      // this is harmless before the column exists.
      if (orgCampaign && body.share_with_org === false) {
        try {
          await supabase
            .from('messages')
            .update({ share_with_org: false, message_body: verifiedUserId ? body.message_body : '' })
            .eq('id', existing.id);
        } catch { /* ignored */ }
      }
    }

    const messageRow: Record<string, unknown> = {
      advocate_name: body.advocate_name,
      advocate_email: normalizeEmail(body.advocate_email) || null,
      advocate_city: body.advocate_city,
      advocate_state: body.advocate_state,
      advocate_district: body.advocate_district || null,
      legislator_name: body.legislator_name,
      legislator_id: body.legislator_id,
      legislator_party: body.legislator_party,
      legislator_level: body.legislator_level,
      legislator_chamber: body.legislator_chamber,
      issue_area: body.issue_area,
      issue_subtopic: body.issue_subtopic,
      // issue_area is whatever the classifier or the person typed, so one
      // subject arrives under several spellings and no count can be trusted.
      // Store the Library of Congress policy area beside it. The sender's own
      // wording above is left untouched.
      issue_topic: locTopicsForIssueArea(body.issue_area, undefined, body.issue_subtopic)[0],
      // Only retain the message text for signed-in users, so they can re-read it
      // in their dashboard. Anonymous sends keep the trend metadata above but we
      // do NOT store what they wrote (left empty).
      // The one other case: a letter sent through an organization's campaign
      // by someone who was shown the disclosure and did not opt out.
      message_body: verifiedUserId || shareWithOrg ? body.message_body : '',
      delivery_method: body.delivery_method,
      delivery_status: body.delivery_status,
      message_intent: body.message_intent || null,
      user_id: verifiedUserId,
      campaign_id: body.campaign_id || null,
    };
    // Only organization-campaign sends carry the flag. Absent means not
    // shared, which is also the column default.
    if (orgCampaign) messageRow.share_with_org = shareWithOrg;
    let inserted: { data: { id: string } | null; error: { code?: string; message?: string } | null } = messageRowId
      ? { data: { id: messageRowId }, error: null }
      : await supabase.from('messages').insert(messageRow).select('id').single();
    // A database that has not had the share_with_org migration yet has no such
    // column. Store the row without it, and without the letter text, so the
    // send still records and nothing is shared.
    if (inserted.error && orgCampaign && /share_with_org/.test(inserted.error.message ?? '')) {
      delete messageRow.share_with_org;
      messageRow.message_body = verifiedUserId ? body.message_body : '';
      inserted = await supabase.from('messages').insert(messageRow).select('id').single();
    }
    const { data, error } = inserted;

    if (error) {
      console.error('[track-send] Supabase insert error:', dbErr(error));
      await recordSendRefusal('insert_failed', {
        status: 500, campaignId: body.campaign_id || null, userId: verifiedUserId,
        ipHash: identity.ipHash, legislatorId: body.legislator_id,
      });
      return NextResponse.json(
        { error: 'Failed to log message' },
        { status: 500 }
      );
    }

    // CWC delivery: enqueue BEFORE responding so the constituent learns the
    // real outcome (the button used to turn green regardless; audit 09-28).
    // Gated on: server flag + client payload + federal office + the
    // constituent having pressed "Send to Congress" (status cwc_submitted).
    //
    // Delivery truth (audit 2026-10-23): the row above was inserted with the
    // client's 'cwc_submitted'. Every path that does NOT leave a queued row
    // corrects it here (skipped / failed); the queue writes held / blocked,
    // and the drain writes delivered / refused / failed.
    let cwc: { status: CwcSendStatus; reason?: string } | undefined;
    // A repeat click on a letter the office already has must not turn it into
    // "failed" because this request's own enqueue skipped or threw.
    const alreadyDelivered = /_delivered$/.test(existing?.delivery_status ?? '');
    const markFailure = (id: string | undefined, status: Parameters<typeof setMessageDeliveryStatus>[2]) =>
      alreadyDelivered ? Promise.resolve(false) : setMessageDeliveryStatus(supabase, id, status);
    // Federal-matter gate, independent of the UI. Only letters marked federal
    // on positive evidence may be queued for platform delivery to Congress.
    // Fail closed: an error deciding is a block.
    let federalBasis: FederalBasis | undefined;
    let preloadedCampaign: CampaignBillContext | null = null;
    const wantsPlatformDelivery =
      !!body.cwc && body.legislator_level === 'federal' && !!data?.id &&
      (body.delivery_status === 'cwc_submitted' || body.delivery_status === 'webform_submitted');
    if (wantsPlatformDelivery) {
      let gate: FederalGateResult;
      try {
        let campRow: (CampaignBillContext & { target_level?: string | null }) | null = null;
        if (body.campaign_id) {
          const { data: c } = await supabase
            .from('campaigns')
            .select('slug, bill_level, bill_congress, bill_type, bill_number, direction, headline, target_level')
            .eq('id', body.campaign_id)
            .single();
          campRow = (c as typeof campRow) ?? null;
          preloadedCampaign = campRow;
        }
        // /contact: no usable basis from the client (deep link, restored draft,
        // direct caller) means the server asks the router itself.
        const clientOk = isValidFederalBasis(body.federal_basis) && isFederalRouterEvidence(body.federal_basis.evidence);
        const routerBasis = !body.campaign_id && !clientOk
          ? await routerFederalBasis({ issue: body.issue_area, ask: body.issue_subtopic, state: body.advocate_state, city: body.advocate_city })
          : null;
        gate = await decideFederalMatterConfirmed({
          campaign: campRow, hasCampaignId: !!body.campaign_id, clientBasis: body.federal_basis, routerBasis,
          issueText: `${body.issue_area} ${body.issue_subtopic}`, subject: body.cwc?.subject, message: body.message_body,
        });
      } catch (e) {
        gate = { ok: false, code: 'error', detail: (e as Error).message.slice(0, 100) };
      }
      if (gate.ok) {
        federalBasis = gate.basis;
      } else {
        const webform = body.delivery_status === 'webform_submitted';
        logFederalBlock(gate.code, { channel: webform ? 'webform' : 'cwc', campaign: !!body.campaign_id, office: null });
        if (!/_delivered$/.test(existing?.delivery_status ?? '')) {
          await setMessageDeliveryStatus(supabase, data!.id as string, webform ? WEBFORM_MESSAGE_STATUS.blocked : CWC_MESSAGE_STATUS.blocked);
        }
        cwc = { status: 'not_federal', reason: gate.code };
      }
    }
    if (!cwc && shouldEnqueueCwc(body) && body.cwc && data?.id) {
      const cwcPayload = body.cwc;
      const messageId = data.id as string;
      try {
        let campaign: CampaignBillContext | null = preloadedCampaign;
        if (body.campaign_id && !campaign) {
          const { data: c } = await supabase
            .from('campaigns')
            .select('slug, bill_level, bill_congress, bill_type, bill_number, direction, headline')
            .eq('id', body.campaign_id)
            .single();
          campaign = (c as CampaignBillContext | null) ?? null;
        }
        const organization = await campaignOrganization(createAdminClient(), body.campaign_id);
        const built = buildCwcQueueItem({ body, cwc: cwcPayload, campaign, messageId, federalBasis, organization });
        if (!built.ok) {
          console.log(`[track-send] cwc skip (${messageId}): ${built.skip}`);
          cwc = { status: 'skipped', reason: built.skip };
          await markFailure(messageId, CWC_MESSAGE_STATUS.skipped);
        } else {
          const result = await enqueueCwcDeliveries([built.item], 'production', { ipHash: identity.ipHash });
          console.log(`[track-send] cwc enqueue (${messageId}):`, JSON.stringify(result));
          const prior = result.existing.find((e) => e.outcome === 'already_delivered' || e.outcome === 'already_in_progress');
          cwc =
            result.notFederalKeys.length > 0 ? { status: 'not_federal' }
            : result.blockedKeys.length > 0 ? { status: 'blocked' }
            : prior ? { status: prior.outcome as 'already_delivered' | 'already_in_progress' }
            : result.held > 0 ? { status: 'held' }
            : { status: 'queued' };
        }
      } catch (e) {
        console.error(`[track-send] cwc enqueue failed (${messageId}):`, (e as Error).message);
        cwc = { status: 'error' };
        await markFailure(messageId, CWC_MESSAGE_STATUS.failed);
      }
    }

    // Webform delivery: a non-CWC senator whose own contact form we file
    // (flag-gated inside buildWebformQueueItem). Same outcome shape as cwc.
    if (!cwc && body.delivery_status === 'webform_submitted' && body.cwc && body.legislator_level === 'federal' && data?.id) {
      try {
        const campaignRef = body.campaign_id ? `campaign-${body.campaign_id}` : `contact-${(body.issue_area + '-' + body.issue_subtopic).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const built = await buildWebformQueueItem(body, body.cwc, campaignRef, undefined, data.id as string, federalBasis);
        if (!built.ok) {
          console.log(`[track-send] webform skip (${data.id}): ${built.skip}`);
          cwc = { status: 'skipped', reason: built.skip };
          await markFailure(data.id as string, WEBFORM_MESSAGE_STATUS.skipped);
        } else {
          const r = await enqueueWebformDelivery(built.item, { ipHash: identity.ipHash });
          console.log(`[track-send] webform enqueue (${data.id}): ${r.status}`);
          cwc = { status: r.status };
        }
      } catch (e) {
        console.error(`[track-send] webform enqueue failed (${data?.id}):`, (e as Error).message);
        cwc = { status: 'error' };
        await markFailure(data?.id as string | undefined, WEBFORM_MESSAGE_STATUS.failed);
      }
    }

    return NextResponse.json({ success: true, shareId: data?.id, ...(cwc ? { cwc } : {}) });
  } catch (err) {
    console.error('[track-send] Unexpected error:', errInfo(err));
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
