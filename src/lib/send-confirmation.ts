import { createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase';
import { isConstituentEmailEnabled, sendConstituentEmail } from '@/lib/resend';
import { escapeHtml, siteUrl } from '@/lib/cwc/notify';
import { senderHash } from '@/lib/cwc/duplicates';
import type { FederalBasis } from '@/lib/cwc/federal-gate';
import { CWC_MESSAGE_STATUS, WEBFORM_MESSAGE_STATUS, setMessageDeliveryStatus } from '@/lib/cwc/message-status';
import { deliverFederalLetter, type CwcSendStatus, type TrackSendInput } from '@/lib/federal-delivery';

/**
 * Email confirmation before a letter goes to Congress (House CWC standards
 * § A.12(a)(ii): accuracy of the sender's email). Decided by Jared
 * 2026-12-08: a letter from someone not signed in as that email waits until
 * they press Confirm in an email we send. Signed-in senders are unaffected.
 *
 * One confirmation covers every letter the same address sends within half an
 * hour, so writing to two senators and a representative is one email.
 * The confirm page asks for a button press: link scanners in mail systems
 * open links on their own, and a GET must never send a letter.
 */

type DbClient = ReturnType<typeof createAdminClient>;

export const CONFIRM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const GROUP_WINDOW_MS = 30 * 60 * 1000;

export type Lang = 'en' | 'es';

let dbFactory: () => DbClient = createAdminClient;
type Mailer = (to: string, subject: string, html: string) => Promise<'sent' | 'skipped'>;
let mailer: Mailer = sendConstituentEmail;
let deliver: typeof deliverFederalLetter = deliverFederalLetter;

/** Test seams. Pass nothing to restore. */
export function setConfirmationDeps(opts: { db?: () => DbClient; mail?: Mailer; deliver?: typeof deliverFederalLetter } = {}): void {
  dbFactory = opts.db ?? createAdminClient;
  mailer = opts.mail ?? sendConstituentEmail;
  deliver = opts.deliver ?? deliverFederalLetter;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Whether this letter waits for a confirmed email. Off when constituent email
 * cannot be sent at all, so a letter is never held for an email that will
 * never arrive, and off when FEDERAL_EMAIL_CONFIRM is 'off'.
 */
export function needsEmailConfirmation(
  opts: { email: string; signedInEmail?: string | null },
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.FEDERAL_EMAIL_CONFIRM === 'off') return false;
  const email = opts.email.trim().toLowerCase();
  if (opts.signedInEmail && opts.signedInEmail.trim().toLowerCase() === email) return false;
  if (!isConstituentEmailEnabled(env)) {
    console.warn('[send-confirmation] constituent email is off, so this letter is sent without email confirmation');
    return false;
  }
  return true;
}

interface PendingPayload {
  body: TrackSendInput;
  federalBasis?: FederalBasis;
}

const COPY = {
  en: {
    subject: 'Confirm your letter to Congress',
    html: (official: string, link: string) =>
      `<p>You asked us to deliver your letter${official ? ` to ${escapeHtml(official)}` : ''}.</p>
<p>Press the button to confirm this is your email address. We send the letter after you confirm.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#5b2a86;color:#fff;border-radius:6px;text-decoration:none">Confirm and send</a></p>
<p>The link works for 7 days. If you did not write this letter, ignore this email and nothing will be sent.</p>`,
  },
  es: {
    subject: 'Confirme su carta al Congreso',
    html: (official: string, link: string) =>
      `<p>Nos pidió entregar su carta${official ? ` a ${escapeHtml(official)}` : ''}.</p>
<p>Presione el botón para confirmar que este es su correo electrónico. Enviamos la carta después de que confirme.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#5b2a86;color:#fff;border-radius:6px;text-decoration:none">Confirmar y enviar</a></p>
<p>El enlace funciona durante 7 días. Si usted no escribió esta carta, ignore este correo y no se enviará nada.</p>`,
  },
} as const;

/**
 * Park a letter until its sender confirms. Returns 'awaiting_confirmation',
 * or, when the email could not be sent, delivers straight away so the letter
 * is never stuck.
 */
export async function holdForConfirmation(input: {
  body: TrackSendInput;
  messageId: string;
  federalBasis?: FederalBasis;
  ipHash: string | null;
  now?: number;
}): Promise<{ status: CwcSendStatus; reason?: string } | undefined> {
  const db = dbFactory();
  const now = input.now ?? Date.now();
  const email = input.body.cwc!.email.trim();
  const hash = senderHash(email);
  const channel = input.body.delivery_status === 'webform_submitted' ? 'webform' : 'cwc';
  const lang: Lang = input.body.lang === 'es' ? 'es' : 'en';
  const payload: PendingPayload = { body: input.body, federalBasis: input.federalBasis };

  // An open confirmation from the last half hour takes this letter too.
  const { data: open } = await db
    .from('federal_send_confirmations')
    .select('id')
    .eq('sender_hash', hash)
    .is('confirmed_at', null)
    .not('email_sent_at', 'is', null)
    .gte('created_at', new Date(now - GROUP_WINDOW_MS).toISOString())
    .gt('expires_at', new Date(now).toISOString())
    .order('created_at', { ascending: false })
    .limit(1);
  let confirmationId = (open as Array<{ id: string }> | null)?.[0]?.id;
  let token: string | null = null;

  if (!confirmationId) {
    token = randomBytes(32).toString('base64url');
    const { data: created, error } = await db
      .from('federal_send_confirmations')
      .insert({
        token_hash: hashToken(token),
        sender_hash: hash,
        email,
        lang,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + CONFIRM_TTL_MS).toISOString(),
      })
      .select('id')
      .single();
    if (error || !created) {
      console.error('[send-confirmation] could not record the confirmation; sending without it:', error?.message);
      return deliver({ body: input.body, messageId: input.messageId, federalBasis: input.federalBasis, campaign: null, ipHash: input.ipHash });
    }
    confirmationId = (created as { id: string }).id;
  }

  const { error: pendErr } = await db.from('federal_send_pending').insert({
    confirmation_id: confirmationId,
    message_id: input.messageId,
    channel,
    official_name: input.body.legislator_name?.trim() || null,
    payload,
    ip_hash: input.ipHash,
  });
  if (pendErr) {
    console.error('[send-confirmation] could not park the letter; sending without confirmation:', pendErr.message);
    return deliver({ body: input.body, messageId: input.messageId, federalBasis: input.federalBasis, campaign: null, ipHash: input.ipHash });
  }

  if (token) {
    const link = `${siteUrl()}/confirm-send/${token}`;
    const copy = COPY[lang];
    const sent = await mailer(email, copy.subject, copy.html(input.body.legislator_name?.trim() ?? '', link));
    if (sent !== 'sent') {
      // No email went out, so nobody can confirm. Send now and close it.
      console.error('[send-confirmation] confirmation email not sent; delivering without it');
      await db.from('federal_send_pending').delete().eq('confirmation_id', confirmationId);
      await db.from('federal_send_confirmations').delete().eq('id', confirmationId);
      return deliver({ body: input.body, messageId: input.messageId, federalBasis: input.federalBasis, campaign: null, ipHash: input.ipHash });
    }
    await db.from('federal_send_confirmations').update({ email_sent_at: new Date(now).toISOString() }).eq('id', confirmationId);
  }

  await setMessageDeliveryStatus(
    db,
    input.messageId,
    channel === 'webform' ? WEBFORM_MESSAGE_STATUS.awaitingConfirmation : CWC_MESSAGE_STATUS.awaitingConfirmation,
  );
  return { status: 'awaiting_confirmation' };
}

export interface ConfirmationView {
  state: 'ready' | 'confirmed' | 'expired' | 'not_found';
  lang: Lang;
  letters: Array<{ officialName: string | null; outcome: string | null }>;
}

async function findByToken(db: DbClient, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { data } = await db
    .from('federal_send_confirmations')
    .select('id, lang, expires_at, confirmed_at')
    .eq('token_hash', hashToken(token))
    .maybeSingle();
  return (data as { id: string; lang: string; expires_at: string; confirmed_at: string | null } | null) ?? null;
}

async function lettersFor(db: DbClient, confirmationId: string) {
  const { data } = await db
    .from('federal_send_pending')
    .select('id, official_name, outcome')
    .eq('confirmation_id', confirmationId)
    .order('id', { ascending: true });
  return ((data ?? []) as Array<{ official_name: string | null; outcome: string | null }>).map((r) => ({
    officialName: r.official_name,
    outcome: r.outcome,
  }));
}

/** What the confirm page shows before the button is pressed. Changes nothing. */
export async function viewConfirmation(token: string, now: number = Date.now()): Promise<ConfirmationView> {
  const db = dbFactory();
  const c = await findByToken(db, token);
  if (!c) return { state: 'not_found', lang: 'en', letters: [] };
  const lang: Lang = c.lang === 'es' ? 'es' : 'en';
  const letters = await lettersFor(db, c.id);
  if (c.confirmed_at) return { state: 'confirmed', lang, letters };
  if (Date.parse(c.expires_at) <= now) return { state: 'expired', lang, letters };
  return { state: 'ready', lang, letters };
}

/**
 * The person pressed Confirm. Each waiting letter goes through the normal
 * delivery path, and its stored copy is deleted. Safe to call twice: only the
 * first call that marks the confirmation sends anything.
 */
export async function confirmAndRelease(token: string, now: number = Date.now()): Promise<ConfirmationView> {
  const db = dbFactory();
  const c = await findByToken(db, token);
  if (!c) return { state: 'not_found', lang: 'en', letters: [] };
  const lang: Lang = c.lang === 'es' ? 'es' : 'en';
  if (c.confirmed_at) return { state: 'confirmed', lang, letters: await lettersFor(db, c.id) };
  if (Date.parse(c.expires_at) <= now) return { state: 'expired', lang, letters: await lettersFor(db, c.id) };

  const { data: won } = await db
    .from('federal_send_confirmations')
    .update({ confirmed_at: new Date(now).toISOString() })
    .eq('id', c.id)
    .is('confirmed_at', null)
    .select('id');
  if (!won || (won as unknown[]).length === 0) {
    return { state: 'confirmed', lang, letters: await lettersFor(db, c.id) };
  }

  const { data: pending } = await db
    .from('federal_send_pending')
    .select('id, message_id, payload, ip_hash')
    .eq('confirmation_id', c.id)
    .is('released_at', null)
    .order('id', { ascending: true });
  for (const p of (pending ?? []) as Array<{ id: number; message_id: string; payload: PendingPayload | null; ip_hash: string | null }>) {
    let outcome: string = 'error';
    if (p.payload?.body) {
      // The sender proved the address, so the letter is no longer waiting.
      const body = p.payload.body;
      await setMessageDeliveryStatus(
        db,
        p.message_id,
        body.delivery_status === 'webform_submitted' ? WEBFORM_MESSAGE_STATUS.submitted : CWC_MESSAGE_STATUS.submitted,
      );
      const r = await deliver({ body, messageId: p.message_id, federalBasis: p.payload.federalBasis, campaign: null, ipHash: p.ip_hash });
      outcome = r?.status ?? 'error';
    }
    await db
      .from('federal_send_pending')
      .update({ released_at: new Date(now).toISOString(), outcome, payload: null })
      .eq('id', p.id);
  }
  return { state: 'confirmed', lang, letters: await lettersFor(db, c.id) };
}

/**
 * Letters whose link expired unused: mark them not sent and delete the
 * stored copy. Run from the CWC queue cron.
 */
export async function expireUnconfirmed(now: number = Date.now()): Promise<number> {
  const db = dbFactory();
  const { data: expired } = await db
    .from('federal_send_confirmations')
    .select('id')
    .is('confirmed_at', null)
    .lte('expires_at', new Date(now).toISOString())
    // Older ones were handled by an earlier run.
    .gte('expires_at', new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString())
    .limit(200);
  let n = 0;
  for (const c of (expired ?? []) as Array<{ id: string }>) {
    const { data: rows } = await db
      .from('federal_send_pending')
      .update({ released_at: new Date(now).toISOString(), outcome: 'expired', payload: null })
      .eq('confirmation_id', c.id)
      .is('released_at', null)
      .select('message_id, channel');
    for (const r of (rows ?? []) as Array<{ message_id: string; channel: string }>) {
      n++;
      await setMessageDeliveryStatus(db, r.message_id, r.channel === 'webform' ? WEBFORM_MESSAGE_STATUS.unconfirmed : CWC_MESSAGE_STATUS.unconfirmed);
    }
  }
  return n;
}
