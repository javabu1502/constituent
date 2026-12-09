'use client';

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { trackEvent } from '@/lib/analytics';
import type { ContactState, ContactAction } from './ContactFlow';
import type { Official } from '@/lib/types';
import { CWC_ENABLED } from '@/lib/cwc-prefixes';
import { transcriptLanguage } from '@/lib/contact-identity';
import { contactSendCopy } from '@/lib/copy/contact-send';
import { extraCopy } from '@/lib/copy/participate-extra';
import { hasInterviewAnswers } from '@/lib/interview-review';
import { useCwcActiveOffices, congressChannel, isNonParticipatingSenator, participatingSenateCount, cwcOfficeCodeFor, submitAdoptionSignature, CWC_SUBMITTED_STATUS, WEBFORM_SUBMITTED_STATUS, CWC_HELD_STATUS, CWC_CONFIRM_STATUS, describeCwcOutcome, deliveryUndecided, isSentStatus, cwcStateFromStatus, cwcAccepted, type SendOutcome, type CwcButtonState } from '@/lib/cwc-client';
import { CwcAdoptionAsk } from '@/components/ui/CwcAdoptionAsk';
import Link from 'next/link';
import { ReturnLine } from '@/components/auth/ReturnLine';
import { Button } from '@/components/ui/Button';
import { formatPhone } from '@/lib/utils';
import {
  determineDeliveryMethod,
  generateMailtoLink,
  type DeliveryInfo,
} from '@/lib/delivery';
import { useTurnstile } from '@/components/ui/Turnstile';
import { participateCopy } from '@/lib/copy/participate';
import { isStrongerStatus } from '@/lib/delivery-status';
import { sendGroupFor, groupOfficials, selfSendWalkthrough, hasStarterPlaceholder } from '@/lib/send-flow';

// /contact is English only; the review and done strings are shared with the
// campaign flow.
interface SendStepProps {
  state: ContactState;
  dispatch: React.Dispatch<ContactAction>;
  onBack: () => void;
}

function getPartyColors(party: string): { bg: string; text: string; border: string } {
  const p = party.toLowerCase();
  if (p.includes('democrat')) {
    return { bg: 'bg-blue-100', text: 'text-blue-700', border: 'border-blue-200' };
  }
  if (p.includes('republican')) {
    return { bg: 'bg-red-100', text: 'text-red-700', border: 'border-red-200' };
  }
  return { bg: 'bg-gray-100', text: 'text-gray-700', border: 'border-gray-200' };
}

// Icons
function EmailIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  );
}

function ExternalLinkIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
    </svg>
  );
}

function PhoneIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
    </svg>
  );
}

function CopyIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
    </svg>
  );
}

function WarningIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
    </svg>
  );
}

interface OfficialCardProps {
  official: Official;
  message: { subject: string; body: string };
  deliveryInfo: DeliveryInfo;
  contactMethod: 'email' | 'phone';
  lang: 'en' | 'es';
  isCallComplete?: boolean;
  onMarkCallComplete?: () => void;
  onSend?: (deliveryStatus: string) => Promise<SendOutcome | void> | void;
  /** 'cwc' = office accepts CWC delivery; 'webform' = we file the office's
   *  own contact form. Either way: ONE "Send to Congress" action and no
   *  email/copy actions (the message must not reach the office twice). */
  cwcDelivery?: 'cwc' | 'webform' | null;
  /** Status recorded for this official earlier (this session or a restored draft). */
  priorStatus?: string;
  /** True while the office list has not resolved: one disabled button, no mailto. */
  checkingDelivery?: boolean;
  /** True when the flow came back from a saved draft; sent cards say "earlier". */
  restored?: boolean;
  /** Present for a senator whose office is not on the CWC list. */
  adoptionAsk?: { participating: number; defaultChecked: boolean; onSign: () => void };
  /** Told the card's state after each send click, so the send step can group
   *  the card by the channel it ends up using. */
  onCardState?: (state: CwcButtonState) => void;
}

function OfficialCard({ official, message, deliveryInfo, contactMethod, lang, isCallComplete, onMarkCallComplete, onSend, cwcDelivery, priorStatus, checkingDelivery, restored, adoptionAsk, onCardState }: OfficialCardProps) {
  const t = participateCopy(lang);
  const c = contactSendCopy(lang);
  const x = extraCopy[lang];
  const [signChecked, setSignChecked] = useState(adoptionAsk?.defaultChecked ?? false);
  // Every email/form/website action: record the adoption signature when the
  // box is checked, then the normal tracking.
  const [signed, setSigned] = useState(false);
  // A second click inside two seconds is a double click, not a second send.
  const [busy, setBusy] = useState(false);
  const pulseBusy = () => {
    setBusy(true);
    setTimeout(() => setBusy(false), 2000);
  };
  const send = (status: string) => {
    if (adoptionAsk && signChecked) { adoptionAsk.onSign(); setSigned(true); }
    pulseBusy();
    return onSend?.(status);
  };
  const [messageCopied, setMessageCopied] = useState(false);
  const copy = cwcDelivery === 'webform'
    ? { idle: t.webformIdle, sending: t.webformSending, sent: t.webformSent, held: t.webformHeld }
    : { idle: t.cwcIdle, sending: t.cwcSending, sent: t.cwcSent, held: t.cwcHeld };
  const submitStatus = cwcDelivery === 'webform' ? WEBFORM_SUBMITTED_STATUS : CWC_SUBMITTED_STATUS;
  const priorCwcState = cwcStateFromStatus(priorStatus);
  const [cwcState, setCwcState] = useState<CwcButtonState>(priorCwcState);
  const [cwcNote, setCwcNote] = useState<string>(priorCwcState === 'sent' ? copy.sent : priorCwcState === 'held' ? copy.held : priorCwcState === 'confirm' ? t.cwcConfirmEmail : copy.idle);
  // After a failed hand-off the card falls back to the email/form actions.
  // Blocked and cooldown keep the CWC branch and show only the note.
  const showCwc = cwcDelivery && cwcState !== 'failed';
  const cwcLocked = cwcState === 'blocked' || cwcState === 'cooldown';
  useEffect(() => {
    onCardState?.(cwcState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwcState]);
  // A starter draft still carrying its bracketed prompt is not a message yet.
  const placeholderBlocked = cwcState !== 'sent' && cwcState !== 'held' && cwcState !== 'confirm' && hasStarterPlaceholder(message.body);
  // The message already left through email, a form, a website, or a call.
  const openedBefore = isSentStatus(priorStatus) && priorCwcState === 'idle';
  const [sendAgain, setSendAgain] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);
  const [phoneCopied, setPhoneCopied] = useState(false);
  const partyColors = getPartyColors(official.party);

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.body);
      setMessageCopied(true);
      setTimeout(() => setMessageCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  const copyEmail = async () => {
    if (!deliveryInfo.email) return;
    try {
      await navigator.clipboard.writeText(deliveryInfo.email);
      setEmailCopied(true);
      setTimeout(() => setEmailCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy email:', err);
    }
  };

  const copyPhone = async () => {
    if (!deliveryInfo.phone) return;
    try {
      await navigator.clipboard.writeText(deliveryInfo.phone);
      setPhoneCopied(true);
      setTimeout(() => setPhoneCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy phone:', err);
    }
  };

  // Generate mailto link if email available
  const mailtoLink = deliveryInfo.email
    ? generateMailtoLink(deliveryInfo.email, message.subject, message.body)
    : null;

  // Render phone card
  if (contactMethod === 'phone') {
    return (
      <div className={`p-4 rounded-xl border ${isCallComplete ? 'border-green-300 dark:border-green-700 bg-green-50 dark:bg-green-900/20' : 'border-rule dark:border-gray-700'}`}>
        {/* Official info */}
        <div className="mb-3">
          <div className="flex items-center gap-2 mb-0.5">
            <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${partyColors.bg} ${partyColors.text}`}>
              {official.party}
            </span>
            {official.level === 'state' && (
              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-purple-100 text-purple-700">
                {t.stateBadge}
              </span>
            )}
            {isCallComplete && (
              <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-green-100 text-green-700 dark:bg-green-800 dark:text-green-300 flex items-center gap-1">
                <CheckIcon className="w-3 h-3" />
                {c.called}
              </span>
            )}
          </div>
          <p className="font-semibold text-gray-900 dark:text-white">{official.name}</p>
          <p className="text-sm text-gray-600 dark:text-gray-400">{official.title}</p>
        </div>

        {/* Phone number and actions */}
        <div className="mb-3 space-y-3">
          {deliveryInfo.phone ? (
            <>
              {/* Prominent phone number as tel: link */}
              <div className="p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-700 rounded-xl text-center">
                <p className="text-xs text-purple-600 dark:text-purple-400 mb-1">{c.tapToCall}</p>
                <a
                  href={`tel:${deliveryInfo.phone.replace(/[^\d+]/g, '')}`}
                  onClick={() => send('initiated')}
                  className="text-2xl font-bold text-purple-700 dark:text-purple-300 hover:text-purple-800 dark:hover:text-purple-200 transition-colors"
                >
                  {formatPhone(deliveryInfo.phone)}
                </a>
              </div>
              {/* Copy phone number */}
              <button
                onClick={copyPhone}
                className="w-full flex items-center justify-center gap-1.5 py-2 border border-purple-300 dark:border-purple-600 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/30 rounded-lg text-sm font-medium transition-colors"
              >
                {phoneCopied ? (
                  <CheckIcon className="w-4 h-4 text-green-600 dark:text-green-400" />
                ) : (
                  <CopyIcon className="w-4 h-4" />
                )}
                {phoneCopied ? t.copied : c.copyNumber}
              </button>
              {/* Mark as complete button */}
              {!isCallComplete ? (
                <button
                  onClick={() => { onMarkCallComplete?.(); }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 border-2 border-green-300 dark:border-green-600 text-green-700 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/30 rounded-lg text-sm font-medium transition-colors"
                >
                  <CheckIcon className="w-4 h-4" />
                  {c.iMadeThisCall}
                </button>
              ) : (
                <span className="w-full flex items-center justify-center gap-2 py-2.5 bg-green-100 dark:bg-green-800 text-green-700 dark:text-green-300 rounded-lg text-sm font-medium">
                  <CheckIcon className="w-4 h-4" />
                  {c.callComplete}
                </span>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <div className="p-3 bg-gray-100 dark:bg-gray-700 rounded-xl text-center">
                <p className="text-sm text-gray-500 dark:text-gray-400">{c.noPhoneNumber}</p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                  {c.visitSiteForInfo}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Script preview */}
        <details className="group">
          <summary className="cursor-pointer text-xs font-medium text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 flex items-center gap-1">
            <ChevronIcon className="w-3 h-3 transition-transform group-open:rotate-90" />
            {c.viewScript}
          </summary>
          <div className="mt-2 p-3 bg-gray-50 dark:bg-gray-700 rounded-lg border border-gray-200 dark:border-gray-600 text-xs text-gray-700 dark:text-gray-300 whitespace-pre-line">
            {message.body}
          </div>
          <button
            onClick={copyMessage}
            className="mt-2 flex items-center justify-center gap-1.5 w-full py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-xs font-medium transition-colors"
          >
            {messageCopied ? (
              <CheckIcon className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
            ) : (
              <CopyIcon className="w-3.5 h-3.5" />
            )}
            {messageCopied ? t.copied : c.copyScript}
          </button>
        </details>
      </div>
    );
  }

  // Render email card based on delivery method
  return (
    <div id={`send-card-${official.id}`} className="p-4 rounded-xl border border-rule dark:border-gray-700">
      {/* Official info */}
      <div className="mb-3">
        <div className="flex items-center gap-2 mb-0.5">
          <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${partyColors.bg} ${partyColors.text}`}>
            {official.party}
          </span>
          {official.level === 'state' && (
            <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-purple-100 text-purple-700">
              {t.stateBadge}
            </span>
          )}
        </div>
        <p className="font-semibold text-gray-900 dark:text-white">{official.name}</p>
        <p className="text-sm text-gray-600 dark:text-gray-400">{official.title}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 italic truncate">
          {c.subjectLine(message.subject)}
        </p>
      </div>

      {/* CAPTCHA blocked note */}
      {deliveryInfo.captchaBlocked && deliveryInfo.note && (
        <div className="mb-3 p-2 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-lg flex items-start gap-2">
          <WarningIcon className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300">{deliveryInfo.note}</p>
        </div>
      )}

      {cwcDelivery && cwcState === 'failed' && (
        <div role="alert" className="mb-3 p-2 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-lg flex items-start gap-2">
          <WarningIcon className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-700 dark:text-amber-300">{cwcNote}</p>
        </div>
      )}

      {/* Primary action based on delivery method */}
      <div className="space-y-2">
        {checkingDelivery ? (
          // The office list has not resolved. One disabled button, so a
          // mailto click can never race a "Send to Congress" click later.
          <>
            <button
              type="button"
              disabled
              aria-busy="true"
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg text-sm font-medium bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-wait"
            >
              <span aria-hidden="true" className="w-4 h-4 border-2 border-gray-300 dark:border-gray-500 rounded-full animate-spin border-t-purple-600" />
              {x.checking}
            </button>
            <p className="text-xs text-gray-500 dark:text-gray-400 text-center">{x.checkingHelp}</p>
          </>
        ) : placeholderBlocked ? (
          <>
            <button
              type="button"
              disabled
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg text-sm font-medium bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-not-allowed"
            >
              {showCwc ? t.deliverSend : t.sendEmail}
            </button>
            <p className="text-xs text-gray-600 dark:text-gray-400 text-center" role="status">{t.placeholderBlock}</p>
          </>
        ) : showCwc && cwcLocked ? (
          // Refused by the content gate, or this person wrote this office
          // within the last week. No send actions of any kind.
          <div role="alert" className="p-3 rounded-lg bg-gray-50 dark:bg-gray-700/40 border border-gray-200 dark:border-gray-600">
            <p className="text-sm text-gray-700 dark:text-gray-200">{cwcNote}</p>
          </div>
        ) : showCwc ? (
          // Office participates in Communicating With Congress: one action,
          // delivered by us. No email app, no copy: sending it twice breaks
          // the office's grouping and counts the constituent twice.
          <>
            <button
              type="button"
              disabled={cwcState !== 'idle'}
              onClick={async () => {
                setCwcState('sending');
                setCwcNote(copy.sending);
                const outcome = await onSend?.(submitStatus);
                const d = describeCwcOutcome(outcome ?? undefined, lang);
                setCwcState(d.state);
                setCwcNote(d.already ? d.note : d.state === 'sent' ? copy.sent : d.state === 'held' ? copy.held : d.note);
              }}
              className={`flex items-center justify-center gap-2 w-full py-2.5 rounded-lg text-sm font-medium transition-colors ${cwcState === 'sent' ? 'bg-green-600 text-white cursor-default' : cwcState === 'held' || cwcState === 'confirm' ? 'bg-amber-500 text-white cursor-default' : cwcState === 'sending' ? 'bg-purple-400 text-white cursor-wait' : 'bg-purple-600 hover:bg-purple-700 text-white'}`}
            >
              {cwcState === 'sent' ? <CheckIcon className="w-4 h-4" /> : cwcState === 'held' || cwcState === 'confirm' ? <WarningIcon className="w-4 h-4" /> : <EmailIcon className="w-4 h-4" />}
              {cwcState === 'sent' ? t.sentToCongress : cwcState === 'held' ? x.heldButton : cwcState === 'confirm' ? x.confirmButton : cwcState === 'sending' ? t.sending : t.deliverSend}
            </button>
            <p className="text-xs text-gray-500 dark:text-gray-400 text-center" aria-live="polite">{cwcNote}</p>
          </>
        ) : openedBefore && !sendAgain ? (
          // Already opened in the email app (or a form, or a call) once.
          <>
            <div className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg text-sm font-medium bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-200">
              <CheckIcon className="w-4 h-4" />
              {restored ? x.openedEarlier : x.openedBefore}
            </div>
            <button
              type="button"
              onClick={() => setSendAgain(true)}
              className="flex items-center justify-center gap-1.5 w-full py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-xs font-medium transition-colors"
            >
              {x.sendAgain}
            </button>
          </>
        ) : deliveryInfo.method === 'staffer_email' && deliveryInfo.email ? (
          // Staffer email - open in email client as primary action
          <>
            {mailtoLink ? (
              <button
                disabled={busy}
                onClick={() => { window.open(mailtoLink, '_blank'); send('email_opened'); }}
                className="flex items-center justify-center gap-2 w-full py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition-colors"
              >
                <EmailIcon className="w-4 h-4" />
                {t.sendEmail}
              </button>
            ) : (
              <button
                disabled={busy}
                onClick={() => { copyEmail(); send('email_copied'); }}
                className="flex items-center justify-center gap-2 w-full py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition-colors"
              >
                {emailCopied ? <CheckIcon className="w-4 h-4" /> : <CopyIcon className="w-4 h-4" />}
                {emailCopied ? t.copied : c.copyEmailAddress}
              </button>
            )}
            <p className="text-[10px] text-gray-400 dark:text-gray-500 text-center">
              {c.opensWithLetter}
            </p>
            {!deliveryInfo.captchaBlocked && deliveryInfo.note && (
              <p className="text-xs text-gray-500 dark:text-gray-400">{deliveryInfo.note}</p>
            )}
            {official.level === 'federal' && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {c.someEmailsFail}
              </p>
            )}
          </>
        ) : deliveryInfo.method === 'contact_form' && deliveryInfo.contactFormUrl ? (
          // Contact form - copy message then open form
          <>
            <a
              href={deliveryInfo.contactFormUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={busy}
              onClick={(e) => { if (busy) { e.preventDefault(); return; } copyMessage(); send('form_opened'); }}
              className="flex items-center justify-center gap-2 w-full py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-sm font-medium transition-colors"
            >
              <ExternalLinkIcon className="w-4 h-4" />
              {t.openContactForm}
            </a>
            <p className="text-[10px] text-gray-400 dark:text-gray-500 text-center">
              {c.copiedLetterForm}
            </p>
          </>
        ) : deliveryInfo.method === 'website' && deliveryInfo.websiteUrl ? (
          // Website fallback
          <>
            <a
              href={deliveryInfo.actionUrl || deliveryInfo.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={busy}
              onClick={(e) => { if (busy) { e.preventDefault(); return; } copyMessage(); send('website_opened'); }}
              className="flex items-center justify-center gap-2 w-full py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-sm font-medium transition-colors"
            >
              <ExternalLinkIcon className="w-4 h-4" />
              {t.visitWebsite}
            </a>
            <p className="text-[10px] text-gray-400 dark:text-gray-500 text-center">
              {c.copiedLetterSite}
            </p>
          </>
        ) : (
          // No method available
          <span className="flex items-center justify-center gap-2 w-full py-2.5 bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400 rounded-lg text-sm">
            {t.noContactMethod}
          </span>
        )}

        {/* Secondary actions row (none under CWC delivery, none while checking) */}
        {!showCwc && !checkingDelivery && adoptionAsk && (
          <CwcAdoptionAsk
            senatorLastName={official.lastName || official.name.split(' ').pop() || official.name}
            participating={adoptionAsk.participating}
            defaultChecked={adoptionAsk.defaultChecked}
            onCheckedChange={setSignChecked}
            signed={signed}
            lang={lang}
          />
        )}

        {!showCwc && !checkingDelivery && <div className="flex flex-col sm:flex-row gap-2">
          {deliveryInfo.method === 'staffer_email' ? (
            <>
              {/* Copy Email Address */}
              <button
                disabled={busy}
                onClick={() => { copyEmail(); send('email_copied'); }}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-xs font-medium transition-colors"
              >
                {emailCopied ? (
                  <CheckIcon className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                ) : (
                  <CopyIcon className="w-3.5 h-3.5" />
                )}
                {emailCopied ? t.copied : c.copyEmailAddress}
              </button>
              {/* Copy Message */}
              <button
                onClick={copyMessage}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-xs font-medium transition-colors"
              >
                {messageCopied ? (
                  <CheckIcon className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                ) : (
                  <CopyIcon className="w-3.5 h-3.5" />
                )}
                {messageCopied ? t.copied : t.copyMessage}
              </button>
            </>
          ) : (
            <>
              {/* Copy Email Address (secondary for non-staffer methods) */}
              {deliveryInfo.email && (
                <button
                  onClick={copyEmail}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-xs font-medium transition-colors"
                >
                  {emailCopied ? (
                    <CheckIcon className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                  ) : (
                    <CopyIcon className="w-3.5 h-3.5" />
                  )}
                  {emailCopied ? t.copied : c.copyEmail}
                </button>
              )}
              {/* Copy Message */}
              <button
                onClick={copyMessage}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-xs font-medium transition-colors"
              >
                {messageCopied ? (
                  <CheckIcon className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                ) : (
                  <CopyIcon className="w-3.5 h-3.5" />
                )}
                {messageCopied ? t.copied : t.copyMessage}
              </button>
            </>
          )}
        </div>}
      </div>

      {/* Note for contact form method */}
      {deliveryInfo.method === 'contact_form' && !deliveryInfo.captchaBlocked && deliveryInfo.note && (
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400 italic">{deliveryInfo.note}</p>
      )}

      {/* Message preview */}
      <details className="mt-3 group">
        <summary className="cursor-pointer text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 flex items-center gap-1">
          <ChevronIcon className="w-3 h-3 transition-transform group-open:rotate-90" />
          {c.readThisLetter}
        </summary>
        <div className="mt-2 p-3 bg-gray-50 dark:bg-gray-700 rounded-lg border border-gray-200 dark:border-gray-600 text-xs text-gray-600 dark:text-gray-300 whitespace-pre-line max-h-32 overflow-y-auto">
          {message.body}
        </div>
      </details>
    </div>
  );
}

export function SendStep({ state, dispatch, onBack }: SendStepProps) {
  const { selectedReps, messages, contactMethod } = state;
  const lang = transcriptLanguage(state.interviewTranscript);
  const t = participateCopy(lang);
  const c = contactSendCopy(lang);
  const x = extraCopy[lang];
  const [completedCalls, setCompletedCalls] = useState<Set<string>>(new Set());
  const [userId, setUserId] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const { getToken, TurnstileWidget } = useTurnstile();
  // The optional box that lets My Democracy keep the guide answers for a month. Unticked to start; saved once, with the first send.
  const [keepAnswers, setKeepAnswers] = useState(false);
  const answersKept = useRef(false);
  const canKeepAnswers = hasInterviewAnswers(state.interviewTranscript);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) setUserId(user.id);
      setAuthChecked(true);
    });
  }, []);

  // Calculate delivery info for each official
  const deliveryInfoMap = useMemo(() => {
    const map = new Map<string, DeliveryInfo>();
    for (const official of selectedReps) {
      map.set(official.id, determineDeliveryMethod(official, contactMethod, undefined, lang));
    }
    return map;
  }, [selectedReps, contactMethod, lang]);

  // Which offices accept CWC delivery (live list; empty until loaded → email path).
  const cwcOffices = useCwcActiveOffices();
  const cwcFields = { prefix: state.userPrefix, email: state.userEmail, street: state.address?.street, zip: state.address?.zip };
  // A street the geocoder could not place never gets a congressional channel.
  const channelFor = (official: Official) => (contactMethod !== 'phone' ? congressChannel(official, cwcOffices, cwcFields, state.districtResolved) : null);
  const cwcDeliverable = (official: Official) => channelFor(official) !== null;
  const undecidedFor = (official: Official) => contactMethod === 'email' && state.districtResolved && deliveryUndecided(official, cwcOffices);

  // Each card's own state after a send click. A failed hand-off moves the
  // card to the self-send group.
  const [cardStates, setCardStates] = useState<Record<string, CwcButtonState>>({});
  const reportCardState = useCallback((id: string, cardState: CwcButtonState) => {
    setCardStates((m) => (m[id] === cardState ? m : { ...m, [id]: cardState }));
  }, []);
  const reviewable = selectedReps.filter((o) => messages[o.name] && deliveryInfoMap.get(o.id));
  const sendGroups = groupOfficials(reviewable, (o) =>
    sendGroupFor({ channel: channelFor(o), undecided: undecidedFor(o), cardState: cardStates[o.id] }));

  const markCallComplete = (officialId: string) => {
    setCompletedCalls(prev => new Set([...prev, officialId]));
  };

  // Count delivery methods for summary
  const deliverySummary = useMemo(() => {
    let emailCount = 0;
    let formCount = 0;
    let phoneCount = 0;
    let cwcCount = 0;

    for (const [id, info] of deliveryInfoMap.entries()) {
      const official = selectedReps.find((o) => o.id === id);
      if (official && cwcDeliverable(official)) { cwcCount++; continue; }
      if (info.method === 'staffer_email') emailCount++;
      else if (info.method === 'contact_form' || info.method === 'website') formCount++;
      else if (info.method === 'phone') phoneCount++;
    }

    return { emailCount, formCount, phoneCount, cwcCount };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliveryInfoMap, cwcOffices, state.userPrefix, state.userEmail, state.address?.street, state.address?.zip, contactMethod]);

  const trackSend = async (official: Official, deliveryStatus: string): Promise<SendOutcome> => {
    const msg = messages[official.name];
    const deliveryInfo = deliveryInfoMap.get(official.id);
    if (!msg || !deliveryInfo) return { ok: false };

    // Opening the email app, a form, or the dialer happened whether or not
    // the record of it saves, so the card and the done screen say so now.
    const isCongressSend = deliveryStatus === CWC_SUBMITTED_STATUS || deliveryStatus === WEBFORM_SUBMITTED_STATUS;
    const prior = state.sentStatus?.[official.id];
    if (!isCongressSend && (!prior || isStrongerStatus(deliveryStatus, prior))) {
      dispatch({ type: 'SET_SENT_STATUS', payload: { officialId: official.id, status: deliveryStatus } });
    }

    const turnstileToken = await getToken();
    try {
    const res = await fetch('/api/track-send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        advocate_name: state.userName,
        advocate_email: state.userEmail || undefined,
        lang,
        advocate_city: state.address?.city || '',
        advocate_state: state.address?.state || '',
        advocate_district: official.district || undefined,
        legislator_name: official.name,
        legislator_id: official.id,
        legislator_party: official.party,
        legislator_level: official.level,
        legislator_chamber: official.chamber,
        issue_area: state.issueCategory || state.issue,
        issue_subtopic: state.issue,
        message_body: msg.body,
        // The schema takes email | phone | webform | cwc; DeliveryInfo.method is
        // the finer-grained routing label, so map it here.
        delivery_method:
          deliveryStatus === CWC_SUBMITTED_STATUS ? 'cwc'
          : deliveryStatus === WEBFORM_SUBMITTED_STATUS ? 'webform'
          : contactMethod === 'phone' ? 'phone'
          : deliveryInfo.method === 'staffer_email' ? 'email'
          : 'webform',
        delivery_status: deliveryStatus,
        user_id: userId || undefined,
        turnstileToken: turnstileToken || undefined,
        // CWC delivery payload: ONLY on the "Send to Congress" click (never on
        // an email/copy click, so an office can't get the message twice), and
        // only when the rollout flag is on, the office is federal, and every
        // required field was collected. The server gates again.
        cwc:
          (deliveryStatus === CWC_SUBMITTED_STATUS || deliveryStatus === WEBFORM_SUBMITTED_STATUS) &&
          CWC_ENABLED &&
          official.level === 'federal' &&
          state.userPrefix &&
          state.userEmail &&
          state.address?.street &&
          /^\d{5}/.test(state.address?.zip ?? '')
            ? {
                prefix: state.userPrefix,
                street: state.address.street.trim(),
                zip: state.address.zip.trim().match(/^\d{5}(-\d{4})?/)?.[0] ?? state.address.zip.trim(),
                email: state.userEmail.trim(),
                subject: msg.subject.slice(0, 500),
                senate_class: official.chamber === 'senate' ? official.senateClass : undefined,
              }
            : undefined,
      }),
    });
      if (res.ok && keepAnswers && canKeepAnswers && !answersKept.current) {
        answersKept.current = true;
        const reviewToken = await getToken().catch(() => '');
        fetch('/api/interview-review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript: state.interviewTranscript, letter: msg.body, lang, turnstileToken: reviewToken }),
        }).then((r) => { if (!r.ok) answersKept.current = false; }).catch(() => { answersKept.current = false; });
      }
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        console.error('[track-send] Failed:', res.status, data);
        return { ok: false, error: typeof data?.error === 'string' ? data.error : undefined };
      }
      if (data?.shareId) {
        dispatch({ type: 'SET_SHARE_ID', payload: data.shareId });
      }
      // A CWC hand-off only counts once the queue accepted it (queued or
      // held). Held is remembered as its own client-side status so a
      // refresh brings the card back in the held state, not green.
      const outcome: SendOutcome = { ok: true, cwc: data?.cwc };
      if (isCongressSend && cwcAccepted(outcome)) {
        dispatch({ type: 'SET_SENT_STATUS', payload: { officialId: official.id, status: data?.cwc?.status === 'held' ? CWC_HELD_STATUS : data?.cwc?.status === 'awaiting_confirmation' ? CWC_CONFIRM_STATUS : deliveryStatus } });
      }
      trackEvent('message_sent', {
        method: deliveryStatus === CWC_SUBMITTED_STATUS ? 'cwc' : deliveryStatus === WEBFORM_SUBMITTED_STATUS ? 'webform' : contactMethod === 'phone' ? 'phone' : 'email',
        issue: state.issueCategory || 'unknown',
      });
      return outcome;
    } catch (err) {
      console.error('[track-send] Failed:', err);
      return { ok: false };
    }
  };

  const handleDone = () => {
    dispatch({ type: 'GO_TO_STEP', payload: 'success' });
  };

  return (
    <div className="p-6 sm:p-8">
      <TurnstileWidget />
      {/* Header */}
      <div className="text-center mb-6">
        {contactMethod === 'phone' && (
          <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-3 ${
            completedCalls.size === selectedReps.length ? 'bg-green-100 dark:bg-green-900' : 'bg-purple-100 dark:bg-purple-900'
          }`}>
            {completedCalls.size === selectedReps.length ? (
              <svg className="w-7 h-7 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            ) : (
              <PhoneIcon className="w-7 h-7 text-purple-600 dark:text-purple-400" />
            )}
          </div>
        )}
        <h3 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
          {contactMethod === 'phone'
            ? completedCalls.size === selectedReps.length
              ? c.allCallsComplete
              : c.callYourOfficials
            : selectedReps.length === 1
            ? c.letterReady
            : c.lettersReady(selectedReps.length)}
        </h3>
        <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
          {contactMethod === 'phone'
            ? completedCalls.size > 0
              ? c.callsComplete(completedCalls.size, selectedReps.length)
              : c.callEach
            : sendGroups.delivered.length > 0 && sendGroups.self.length > 0
            ? t.reviewMix(sendGroups.delivered.length, sendGroups.self.length)
            : sendGroups.delivered.length > 0
            ? t.reviewAllDelivered
            : deliverySummary.emailCount > 0 && deliverySummary.formCount === 0
            ? t.sendEachBelow
            : c.opensInEmailOrForm}
        </p>
      </div>

      {canKeepAnswers && (
        <label className="mb-4 flex items-start gap-3 p-3 rounded-xl border border-gray-200 dark:border-gray-700 cursor-pointer">
          <input
            type="checkbox"
            checked={keepAnswers}
            onChange={(e) => setKeepAnswers(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
          />
          <span>
            <span className="block text-sm font-medium text-gray-900 dark:text-white">{x.keepAnswersTitle}</span>
            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{x.keepAnswersBody}</span>
          </span>
        </label>
      )}

      {!state.districtResolved && contactMethod === 'email' && (
        <div role="alert" className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl">
          <p className="text-sm text-amber-800 dark:text-amber-300">{x.unresolved}</p>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
            {x.unresolvedHelp}
          </p>
          <button
            type="button"
            onClick={() => dispatch({ type: 'GO_TO_STEP', payload: 'address' })}
            className="mt-2 text-xs font-medium text-amber-900 dark:text-amber-200 underline"
          >
            {x.changeAddress}
          </button>
        </div>
      )}

      {/* Per-official cards */}
      <div className="space-y-4 mb-6">
        {(() => {
          const renderCard = (official: Official) => {
          const msg = messages[official.name];
          const deliveryInfo = deliveryInfoMap.get(official.id);

          if (!msg || !deliveryInfo) return null;

          return (
            <OfficialCard
              key={official.id}
              onCardState={(cardState) => reportCardState(official.id, cardState)}
              lang={lang}
              official={official}
              message={msg}
              deliveryInfo={deliveryInfo}
              contactMethod={contactMethod}
              isCallComplete={completedCalls.has(official.id)}
              onMarkCallComplete={() => markCallComplete(official.id)}
              onSend={(status) => trackSend(official, status)}
              cwcDelivery={channelFor(official)}
              priorStatus={state.sentStatus?.[official.id]}
              checkingDelivery={undecidedFor(official)}
              restored={state.restoredFromDraft}
              adoptionAsk={
                contactMethod === 'email' && isNonParticipatingSenator(official, cwcOffices)
                  ? {
                      participating: participatingSenateCount(cwcOffices),
                      defaultChecked: true,
                      onSign: () => {
                        void (async () => {
                          const turnstileToken = await getToken().catch(() => '');
                          submitAdoptionSignature({
                            senator_id: official.id,
                            senator_name: official.name,
                            state: (state.address?.state || official.state || '').slice(0, 2).toUpperCase(),
                            office_code: cwcOfficeCodeFor(official) ?? undefined,
                            name: state.userName,
                            email: state.userEmail,
                            city: state.address?.city || undefined,
                            zip: state.address?.zip?.match(/^\d{5}(-\d{4})?/)?.[0],
                            source: 'contact',
                            turnstileToken: turnstileToken || undefined,
                          });
                        })();
                      },
                    }
                  : undefined
              }
            />
          );
          };
          // Phone calls are all made by the person: no groups.
          if (contactMethod === 'phone') return selectedReps.map(renderCard);
          const walk = selfSendWalkthrough(sendGroups.delivered, sendGroups.self, state.sentStatus ?? {}, cardStates);
          // One keyed list, so a card that falls back to email keeps its
          // state when it moves under the other heading.
          return [
            sendGroups.delivered.length > 0 && (
              <div key="group-delivered" className="pt-2">
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{t.groupDeliveredHeading}</h4>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t.groupDeliveredHelp}</p>
              </div>
            ),
            ...sendGroups.delivered.map(renderCard),
            sendGroups.self.length > 0 && (
              <div key="group-self" className="pt-2">
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{t.groupSelfHeading}</h4>
                <p className="text-xs text-gray-500 dark:text-gray-400">{t.groupSelfHelp}</p>
                {walk && (
                  <p className="mt-1 text-sm text-gray-700 dark:text-gray-300" role="status">
                    {walk.next ? t.walkthrough(walk.total, walk.position, walk.next.name) : t.walkthroughDone(walk.total)}
                  </p>
                )}
              </div>
            ),
            ...sendGroups.self.map(renderCard),
          ];
        })()}
      </div>

      {/* Phone tips (phone only) */}
      {contactMethod === 'phone' && (
        <div className="mb-6 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-700 rounded-xl">
          <p className="text-xs font-medium text-purple-700 dark:text-purple-300 mb-2">{c.phoneTipsTitle}</p>
          <ul className="text-xs text-purple-700 dark:text-purple-300 space-y-1">
            {c.phoneTips.map((tip, i) => (
              <li key={i} className="flex gap-2">
                <span className="flex-shrink-0">&bull;</span>
                {tip}
              </li>
            ))}
          </ul>
        </div>
      )}


      <p className="text-xs text-gray-500 dark:text-gray-400 text-center mb-4">
        {c.seeOur}{' '}
        <Link href="/privacy" className="text-purple-600 dark:text-purple-400 hover:underline">{t.privacyPolicy}</Link>{' '}
        {c.forDetails}
      </p>
      <ReturnLine signedIn={authChecked ? !!userId : null} email={state.userEmail} lang={lang} />

      <div className="flex gap-3">
        <Button variant="secondary" onClick={onBack} className="flex-1">
          {c.backToEdit}
        </Button>
        <Button onClick={handleDone} className="flex-1">
          {t.done}
        </Button>
      </div>
    </div>
  );
}
