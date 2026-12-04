'use client';

import { useState, useCallback } from 'react';
import type { ContactState, ContactAction } from './ContactFlow';
import { chooseRecipientLevels, type GovLevel } from '@/lib/issue-jurisdiction';
import { chooseLocalOfficials, localBodyKind } from '@/lib/local-routing';
import { requestRouting } from '@/lib/routing/client';
import { officialsForTargets } from '@/lib/routing/apply';
import type { LocalBody } from '@/lib/routing/types';
import type { Official } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { AddressAutocomplete, type ParsedAddress } from '@/components/ui/AddressAutocomplete';
import { districtResolvedFrom, streetLooksUndeliverable } from '@/lib/cwc-client';
import { CWC_PREFIXES, CWC_ENABLED } from '@/lib/cwc-prefixes';
import { identityError, transcriptLanguage } from '@/lib/contact-identity';
import { participateCopy } from '@/lib/copy/participate';
import { extraCopy } from '@/lib/copy/participate-extra';
import { contactSendCopy } from '@/lib/copy/contact-send';

// Spanish for the strings this step adds. The labels reuse the campaign
// copy; the language follows what the person wrote in the interview.
const DETAILS_COPY = {
  en: {
    heading: 'Your details',
    line: 'Offices in Congress require a title, full name, email and home address. They go only to the offices you write to.',
    optional: '(optional)',
    emailNote: 'Offices in Congress require an email to accept your letter and to reply. Shared only with the offices you write to.',
    emailNoteOptional: 'So your officials can reply to you. Shared only with the offices you write to.',
    addressLabel: 'Home address',
    fixAddress: 'Fix my address',
    continueSenators: 'Continue with my two U.S. senators only',
    footnote: 'We use your address to find your officials. Offices in Congress get it with your letter, so they know you live in their state or district. We save it only if you have an account.',
  },
  es: {
    heading: 'Sus datos',
    line: 'Las oficinas del Congreso requieren tratamiento, nombre completo, correo electrónico y domicilio. Solo se envían a las oficinas a las que usted escribe.',
    optional: '(opcional)',
    emailNote: 'Las oficinas del Congreso requieren un correo para aceptar su carta y responderle. Se comparte solo con las oficinas a las que escribe.',
    emailNoteOptional: 'Para que sus funcionarios puedan responderle. Se comparte solo con las oficinas a las que escribe.',
    addressLabel: 'Domicilio',
    fixAddress: 'Corregir mi dirección',
    continueSenators: 'Continuar solo con mis dos senadores de EE. UU.',
    footnote: 'Usamos su dirección para encontrar a sus funcionarios. Las oficinas del Congreso la reciben con su carta. Solo la guardamos si usted tiene una cuenta.',
  },
} as const;

interface AddressStepProps {
  state: ContactState;
  dispatch: React.Dispatch<ContactAction>;
}

export function AddressStep({ state, dispatch }: AddressStepProps) {
  const [address, setAddress] = useState<ParsedAddress>({
    street: state.address?.street || '',
    city: state.address?.city || '',
    state: state.address?.state || '',
    zip: state.address?.zip || '',
  });
  // A street that looks like a dorm, campus building, or PO Box gets one
  // warning before the lookup. The person can edit it or go ahead anyway.
  const [streetWarning, setStreetWarning] = useState(false);
  const [streetWarningAcked, setStreetWarningAcked] = useState(false);
  // The lookup came back senators-only because the geocoder could not place
  // the street. Stop on this step and offer the fix before the person writes
  // a letter they cannot send to Congress.
  const [unresolvedPrompt, setUnresolvedPrompt] = useState(false);
  // The district resolved but we hold no current House member for it: a seat
  // filled since the roster was refreshed, or a vacancy. The senators are
  // unaffected, so this is a notice, never a block.
  const [houseGap, setHouseGap] = useState<string | null>(null);

  const onAddressChange = useCallback((a: ParsedAddress) => {
    setAddress(a);
    setStreetWarning(false);
    setStreetWarningAcked(false);
    setHouseGap(null);
    setUnresolvedPrompt(false);
  }, []);

  // Congressional delivery needs a title and an email on the email path.
  const cwcRequired = CWC_ENABLED && state.contactMethod === 'email';
  const lang = transcriptLanguage(state.interviewTranscript);
  const d = DETAILS_COPY[lang];
  const pc = participateCopy(lang);
  const x = extraCopy[lang];
  const cs = contactSendCopy(lang);

  const lookup = async (acked: boolean) => {
    const idError = identityError(state, cwcRequired, lang);
    if (idError) {
      dispatch({ type: 'SET_ERROR', payload: idError });
      return;
    }
    if (!address.street.trim() || address.street.trim().length < 3) {
      dispatch({ type: 'SET_ERROR', payload: pc.errStreet });
      return;
    }
    if (address.city.trim().length < 3) {
      dispatch({ type: 'SET_ERROR', payload: pc.errCity });
      return;
    }
    if (!address.state) {
      dispatch({ type: 'SET_ERROR', payload: pc.errState });
      return;
    }
    if (!/^\d{5}(-\d{4})?$/.test(address.zip.trim())) {
      dispatch({ type: 'SET_ERROR', payload: pc.errZip });
      return;
    }
    if (!acked && streetLooksUndeliverable(address.street)) {
      dispatch({ type: 'SET_ERROR', payload: null });
      setStreetWarning(true);
      return;
    }

    dispatch({ type: 'SET_ADDRESS', payload: address });
    dispatch({ type: 'SET_LOADING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });

    try {
      const response = await fetch('/api/representatives', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(address),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || x.lookupFailed);
      }

      if (!data.officials || data.officials.length === 0) {
        throw new Error(x.noOfficialsFound);
      }

      dispatch({ type: 'SET_OFFICIALS', payload: data.officials });

      // The route falls back to senators-only with a warning when the
      // geocoder cannot place the street. A message sent through Congress
      // then is refused later, after the person has left. Carry the flag so
      // the send step withholds "Send to Congress" and says why.
      const resolved = districtResolvedFrom(data);
      dispatch({ type: 'SET_DISTRICT_RESOLVED', payload: resolved });
      setHouseGap(typeof data.houseWarning === 'string' ? data.houseWarning : null);

      // No recipient picker: map the story to the RIGHT officials. Only the
      // PRIMARY (weight-2) levels receive the message. "Shares authority"
      // is context, not a mailing list; the old any-weight policy put an
      // open-borders message in a state senator's inbox. The personal story
      // is included so bill refs and casework phrasing inside it count.
      // The platform decides which level can act, not the person and not the
      // interview (Jared, 2026-12-02: "we should be making the determination
      // not them"). The interview used to ask and its answer overrode these
      // rules, which meant a second copy of the jurisdiction logic lived in
      // prose inside the system prompt — and it disagreed. That prose filed
      // federal student aid under the states.
      const all = data.officials as Official[];
      // One decision, made from the ask and the issue only (the story never
      // routes): the body that holds the power, double checked. See
      // src/lib/routing. With no issue or ask to read, the old rules apply.
      const askText = [state.issue, state.ask].filter(Boolean).join(' ').trim();
      let relevant: Official[];
      if (askText.length >= 3) {
        const kinds = { school_district: 'school', city: 'city', county: 'county' } as const;
        const localBodies = [...new Set(all.filter((o) => o.level === 'local').map((o) => kinds[localBodyKind(o) as keyof typeof kinds]).filter(Boolean))] as LocalBody[];
        const decision = await requestRouting({
          issue: state.issue || state.ask,
          ask: state.issue ? state.ask || undefined : undefined,
          category: state.issueCategory || undefined,
          state: address.state,
          city: address.city,
          localBodies,
          lang,
          draftReason: state.coreFrame?.jurisdictionReason || undefined,
        });
        dispatch({ type: 'SET_ROUTING', payload: decision });
        relevant = officialsForTargets(all, decision.targets);
        // A body the product cannot reach has no recipients: the letter step
        // drafts it for the person to send themselves.
        const noRecipients = decision.status === 'unreachable' && decision.targets.levels.length === 0;
        const nonLocal = all.filter((o) => o.level !== 'local');
        dispatch({ type: 'SELECT_REPS', payload: noRecipients ? [] : relevant.length > 0 ? relevant : nonLocal.length > 0 ? nonLocal : all });
      } else {
        dispatch({ type: 'SET_ROUTING', payload: null });
        const levels = new Set(
          chooseRecipientLevels({ issue: state.issue, issueCategory: state.issueCategory, ask: state.ask, personalWhy: state.personalWhy }),
        );
        const issueText = `${state.issue || ''} ${state.issueCategory || ''} ${state.ask || ''} ${state.personalWhy || ''}`;
        relevant = chooseLocalOfficials(all.filter((o) => levels.has((o.level as GovLevel) ?? 'federal')), issueText);
        const nonLocal = all.filter((o) => o.level !== 'local');
        dispatch({ type: 'SELECT_REPS', payload: relevant.length > 0 ? relevant : nonLocal.length > 0 ? nonLocal : all });
      }

      // Save address + officials to profile for logged-in users (fire-and-forget)
      fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...address,
          representatives: data.officials,
        }),
      }).catch(() => {}); // Silently ignore for anonymous users (401)

      // Senators-only means no congressional delivery for the House seat and
      // a CWC refusal for anything we did send. Advancing here hid that until
      // the review step, after the letter was written (2026-10-20: two
      // Lynchburg students refused post-hoc). A mistyped street is the usual
      // cause, so stop once and let them correct it.
      if (!resolved) {
        setUnresolvedPrompt(true);
        return;
      }

      dispatch({ type: 'GO_TO_STEP', payload: 'message' });
    } catch (err) {
      dispatch({
        type: 'SET_ERROR',
        payload: err instanceof Error ? err.message : cs.wentWrong,
      });
    } finally {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await lookup(streetWarningAcked);
  };

  return (
    <div className="p-6 sm:p-8">
      <div className="text-center mb-8">
        <div className="w-16 h-16 bg-purple-100 dark:bg-purple-900 rounded-full flex items-center justify-center mx-auto mb-4">
          <svg
            aria-hidden="true"
            className="w-8 h-8 text-purple-600 dark:text-purple-400"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
            />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"
            />
          </svg>
        </div>
        <h3 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
          {d.heading}
        </h3>
        <p className="text-gray-500 dark:text-gray-400 mt-2 text-sm max-w-sm mx-auto">
          {d.line}
        </p>
      </div>

      {/* Came back from the review step after a failed geocode: say why. */}
      {state.address && !state.districtResolved && !unresolvedPrompt && (
        <div role="alert" className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl">
          <p className="text-sm text-amber-800 dark:text-amber-300">{x.unresolved}</p>
        </div>
      )}

      {/* District fine, House seat not on file. Senators still go through. */}
      {houseGap && state.districtResolved && (
        <div role="status" className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl">
          <p className="text-sm text-amber-800 dark:text-amber-300">{houseGap}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <div className={`mb-5 ${cwcRequired ? 'grid grid-cols-[7.5rem_1fr] gap-3' : ''}`}>
            {cwcRequired && (
              <div>
                <label htmlFor="contact-prefix" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {pc.title} <span className="text-red-500">*</span>
                </label>
                <select
                  id="contact-prefix"
                  value={state.userPrefix}
                  onChange={(e) => dispatch({ type: 'SET_USER_PREFIX', payload: e.target.value })}
                  className="w-full px-3 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white"
                >
                  <option value="" disabled>{pc.choose}</option>
                  {CWC_PREFIXES.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="contact-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                {lang === 'es' ? pc.yourName : 'Your Name'} <span className="text-red-500">*</span>
              </label>
              <input
                id="contact-name"
                type="text"
                value={state.userName}
                onChange={(e) => dispatch({ type: 'SET_USER_NAME', payload: e.target.value })}
                placeholder={lang === 'es' ? pc.yourNamePlaceholder : 'Your full name'}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="contact-email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              {lang === 'es' ? pc.email : 'Your Email'}{' '}
              {cwcRequired ? <span className="text-red-500">*</span> : <span className="text-gray-400 dark:text-gray-500 font-normal">{d.optional}</span>}
            </label>
            <input
              id="contact-email"
              type="email"
              value={state.userEmail}
              onChange={(e) => dispatch({ type: 'SET_USER_EMAIL', payload: e.target.value })}
              placeholder={lang === 'es' ? 'nombre@ejemplo.com' : 'you@example.com'}
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
            />
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {cwcRequired ? d.emailNote : d.emailNoteOptional}
            </p>
          </div>
        </div>

        <AddressAutocomplete
          initialAddress={state.address || undefined}
          onAddressChange={onAddressChange}
          label={d.addressLabel}
          lang={lang}
        />

        {unresolvedPrompt && (
          <div role="alert" className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl space-y-3">
            <p className="text-sm text-amber-800 dark:text-amber-300">{x.unresolved}</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => {
                  setUnresolvedPrompt(false);
                  document.getElementById('address-autocomplete')?.focus();
                }}
                className="flex-1 py-2 px-3 text-sm font-medium bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors"
              >
                {d.fixAddress}
              </button>
              <button
                type="button"
                onClick={() => {
                  setUnresolvedPrompt(false);
                  dispatch({ type: 'GO_TO_STEP', payload: 'message' });
                }}
                className="flex-1 py-2 px-3 text-sm font-medium border border-amber-300 dark:border-amber-600 text-amber-800 dark:text-amber-200 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
              >
                {d.continueSenators}
              </button>
            </div>
          </div>
        )}

        {streetWarning && (
          <div role="alert" className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl space-y-3">
            <p className="text-sm text-amber-800 dark:text-amber-300">{x.streetWarning}</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => {
                  setStreetWarning(false);
                  document.getElementById('address-autocomplete')?.focus();
                }}
                className="flex-1 py-2 px-3 text-sm font-medium bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition-colors"
              >
                {x.editAddress}
              </button>
              <button
                type="button"
                disabled={state.isLoading}
                onClick={() => {
                  setStreetWarningAcked(true);
                  setStreetWarning(false);
                  void lookup(true);
                }}
                className="flex-1 py-2 px-3 text-sm font-medium border border-amber-300 dark:border-amber-600 text-amber-800 dark:text-amber-200 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors disabled:opacity-50"
              >
                {x.useAnyway}
              </button>
            </div>
          </div>
        )}

        {state.error && (
          <div role="alert" className="p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl">
            <div className="flex items-start gap-3">
              <svg
                aria-hidden="true"
                className="w-5 h-5 text-red-500 dark:text-red-400 flex-shrink-0 mt-0.5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <p className="text-sm text-red-700 dark:text-red-300">{state.error}</p>
            </div>
          </div>
        )}

        <Button
          type="submit"
          className="w-full"
          size="lg"
          isLoading={state.isLoading}
        >
          {state.isLoading ? pc.findingOfficials : pc.findMyOfficials}
        </Button>
      </form>

      <p className="text-xs text-gray-500 dark:text-gray-400 text-center mt-6">
        {d.footnote}
      </p>
    </div>
  );
}
