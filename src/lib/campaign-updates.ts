/**
 * Advance-the-campaign emails — the retention engine. When an org opens the
 * next stage of an initiative, everyone who already acted hears about it:
 * "the bill moved, here's the next action." Recipients are advocate emails
 * collected (with notice) on org-campaign participation.
 *
 * Compliance: every send checks email_suppressions and carries a one-click
 * unsubscribe link (HMAC-signed, no account needed). Demo/test data
 * (@example.com and demo- campaigns) is never actually mailed.
 */
import { createAdminClient } from '@/lib/supabase';
import { senderAddress } from '@/lib/resend';
import { Resend } from 'resend';
import { signInHref } from '@/lib/return-link';
import { signingSecret, verifyAgainstAny, hmacHex } from '@/lib/signing-secrets';
import { errInfo, scrubMessage } from '@/lib/safe-log';

export const UPDATES_LIST = 'campaign_updates';

function payload(email: string): string {
  return `${UPDATES_LIST}:${email.toLowerCase()}`;
}

/**
 * HMAC token binding an email to the campaign-updates list.
 *
 * Signed with CAMPAIGN_UPDATES_SECRET once that is set, and with
 * CRON_SECRET until then. These links are in mail already delivered, so
 * both keep verifying: rotating the cron secret must not take away a
 * supporter's ability to unsubscribe from an email they already have.
 */
export function updatesUnsubscribeToken(email: string): string {
  return hmacHex(signingSecret('campaign-updates'), payload(email), 32);
}

export function verifyUpdatesUnsubscribeToken(email: string, token: string): boolean {
  try {
    return verifyAgainstAny('campaign-updates', payload(email), token, (sec, p) => hmacHex(sec, p, 32));
  } catch {
    return false;
  }
}

export interface AdvanceSendResult {
  eligible: number;
  sent: number;
  suppressed: number;
  skippedTestData: number;
}

/**
 * Email every prior participant of an initiative about its new stage.
 * Batched via Resend; failures are logged, never thrown (stage creation must
 * not break on email hiccups).
 */
export async function sendStageAdvanceEmails(args: {
  parentId: string;
  parentSlug: string;
  parentHeadline: string;
  orgName: string | null;
  billRef: string | null;
  stageSlug: string;
  stageHeadline: string;
}): Promise<AdvanceSendResult> {
  const admin = createAdminClient();
  const result: AdvanceSendResult = { eligible: 0, sent: 0, suppressed: 0, skippedTestData: 0 };

  // Audience: distinct emails across the whole initiative (parent + stages).
  const { data: children } = await admin.from('campaigns').select('id').eq('parent_campaign_id', args.parentId);
  const ids = [args.parentId, ...(children ?? []).map((c) => c.id as string)];
  const { data: actions } = await admin
    .from('campaign_actions')
    .select('participant_email, participant_name')
    .in('campaign_id', ids)
    .not('participant_email', 'is', null)
    .limit(10000);

  const byEmail = new Map<string, string | null>();
  for (const a of actions ?? []) {
    const e = String(a.participant_email).trim().toLowerCase();
    if (e && !byEmail.has(e)) byEmail.set(e, (a.participant_name as string) ?? null);
  }
  result.eligible = byEmail.size;
  if (byEmail.size === 0) return result;

  const { data: suppressions } = await admin
    .from('email_suppressions')
    .select('email')
    .eq('list', UPDATES_LIST)
    .in('email', [...byEmail.keys()]);
  const suppressed = new Set((suppressions ?? []).map((s) => String(s.email)));
  result.suppressed = suppressed.size;

  if (!process.env.RESEND_API_KEY) {
    console.warn('[campaign-updates] RESEND_API_KEY not set — skipping send');
    return result;
  }
  const resend = new Resend(process.env.RESEND_API_KEY);
  const from = senderAddress();
  const stageUrl = `https://www.mydemocracy.app/campaign/${args.stageSlug}`;
  const subject = stageAdvanceSubject(args.parentHeadline);

  for (const [email, name] of byEmail) {
    if (suppressed.has(email)) continue;
    // Demo/test advocates are counted but never mailed.
    if (email.endsWith('@example.com') || args.parentSlug.startsWith('demo-')) {
      result.skippedTestData += 1;
      continue;
    }
    const unsub = `https://www.mydemocracy.app/api/campaign-updates/unsubscribe?e=${encodeURIComponent(email)}&t=${updatesUnsubscribeToken(email)}`;
    const html = renderStageAdvanceEmail({
      orgName: args.orgName,
      billRef: args.billRef,
      parentHeadline: args.parentHeadline,
      stageHeadline: args.stageHeadline,
      stageUrl,
      firstName: name ? name.split(' ')[0] : null,
      unsubscribeUrl: unsub,
      signInUrl: signInHref(email, 'https://www.mydemocracy.app'),
    });
    try {
      const { error } = await resend.emails.send({ from, to: email, subject, html });
      if (error) console.error('[campaign-updates] send failed:', scrubMessage(error.message));
      else result.sent += 1;
    } catch (err) {
      console.error('[campaign-updates] send threw:', errInfo(err));
    }
  }
  console.log(`[campaign-updates] ${args.stageSlug}: eligible=${result.eligible} sent=${result.sent} suppressed=${result.suppressed} testSkipped=${result.skippedTestData}`);
  return result;
}

/**
 * The email itself, as one function.
 *
 * An organisation is about to mail its whole supporter list and could not see
 * what it said. A preview built separately from the sender would drift from
 * it the first time either changed, so both render from here: what the
 * preview shows is what goes out, by construction.
 */
export function renderStageAdvanceEmail(args: {
  orgName: string | null;
  billRef: string | null;
  parentHeadline: string;
  stageHeadline: string;
  stageUrl: string;
  /** Null in a preview, where there is no particular recipient. */
  firstName?: string | null;
  unsubscribeUrl: string;
  /** Sign-in page with the recipient's address filled in. Omitted in a preview. */
  signInUrl?: string;
}): string {
  return `
      <div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
        <p style="font-size:13px;color:#7C3AED;font-weight:600;margin:0 0 4px">${escapeHtml(args.orgName || 'My Democracy')}</p>
        <h2 style="margin:0 0 12px;font-size:20px">${escapeHtml(args.billRef ? `${args.billRef} has moved` : 'There is an update')}</h2>
        <p style="font-size:15px;line-height:1.5">${escapeHtml(args.firstName ? `${args.firstName}, you` : 'You')} wrote to your officials about
        &ldquo;${escapeHtml(args.parentHeadline)}&rdquo; on My Democracy. The bill has moved, and there is a new letter you can send.</p>
        <p style="font-size:16px;font-weight:600;margin:16px 0 8px">${escapeHtml(args.stageHeadline)}</p>
        <p style="margin:20px 0">
          <a href="${args.stageUrl}" style="background:#7C3AED;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:15px;font-weight:600">Read the update</a>
        </p>
        ${args.signInUrl ? `<p style="font-size:14px;line-height:1.5">To see your letters, <a href="${escapeHtml(args.signInUrl)}">sign in</a> with this email address.</p>` : ''}
        <p style="font-size:12px;color:#777;line-height:1.5;margin-top:28px">
          You're receiving this because you wrote about this issue on My Democracy.
          <a href="${args.unsubscribeUrl}" style="color:#777">Unsubscribe from campaign updates</a>.
        </p>
      </div>`;
}

/** The subject line, shared for the same reason. */
export function stageAdvanceSubject(parentHeadline: string): string {
  return `An update on ${parentHeadline}`;
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
