'use client';

import type { RoutingDecision } from '@/lib/routing/types';
import { useReducer, useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ReturnLine } from '@/components/auth/ReturnLine';
import { createClient } from '@/lib/supabase/client';
import type { Official, Address } from '@/lib/types';
import { AddressStep } from './AddressStep';
import { RepStep } from './RepStep';
import { TopicStep } from './TopicStep';
import { MessageStep } from './MessageStep';
import { SendStep } from './SendStep';
import { SupportNudge } from '@/components/ui/SupportNudge';
import { ShareActions } from './ShareActions';
import { useAutoSave, type SavedDraft } from '@/hooks/useAutoSave';
import { trackEvent } from '@/lib/analytics';
import { participateCopy } from '@/lib/copy/participate';
import { summarizeDone, doneHeadline } from '@/lib/send-flow';
import { transcriptLanguage } from '@/lib/contact-identity';
import { contactSendCopy } from '@/lib/copy/contact-send';

// Per-official message
export interface OfficialMessage {
  subject: string;
  body: string;
}

// State shape
export interface ContactState {
  step: 'topic' | 'compose' | 'address' | 'representative' | 'message' | 'send' | 'success';
  shareId: string | null;
  /** Per-official send status from this session ('cwc_submitted', 'email_opened'...), so a
   *  refresh or Back never re-arms a "Send to Congress" button that already fired. */
  sentStatus: Record<string, string>;
  /** False when the representatives lookup could not place the street (senators-only
   *  fallback). Congressional delivery is withheld until a lookup succeeds. */
  districtResolved: boolean;
  /** True when this flow was restored from a saved draft; sent cards then say so. */
  restoredFromDraft: boolean;
  address: Address | null;
  officials: Official[];
  selectedReps: Official[];
  contactMethod: 'email' | 'phone';
  tone: 'professional' | 'personal' | 'passionate';
  /** True once the person picked a tone themselves. The interview's suggested
   *  tone then no longer applies. */
  toneChosen: boolean;
  /** The guided interview as it happened, when the message came from one.
   *  Drafting reads the person's own turns from it. Cleared when the issue,
   *  the ask or the story is edited by hand, since it no longer matches. */
  interviewTranscript: { role: 'user' | 'assistant'; content: string }[] | null;
  // Topic form fields
  userName: string;
  // CWC-valid title (Mr./Mrs./Miss/Ms./Dr.), only collected when CWC
  // delivery is enabled; empty otherwise.
  userPrefix: string;
  userEmail: string;
  issue: string;
  /** The issue label in English when the person wrote in Spanish; used for the subject and the opening of an English letter. */
  issueEnglish: string;
  issueCategory: string;
  ask: string;
  personalWhy: string;
  // Message-first: the approved core message, drafted before address/officials.
  coreMessage: string;
  /** Who the letter goes to and why, decided at the address step. Null for the old path and for restored drafts. */
  routing: RoutingDecision | null;
  /** Level the guided interview decided on; null when the person wrote the form by hand. */
  /** AI-drafted frame from the core pass (subject/opening/ask), reused when
   *  a recipient is added later so every letter shares one voice. */
  coreFrame: {
    subject: string | null;
    /** The drafted subject when it is true to the person's own words (state and local letters use it). */
    subjectPersonal?: string | null;
    /** True when `subject` is the model's own line. */
    subjectDrafted?: boolean;
    opening: string | null;
    ask: string | null;
    /** Spanish reading copy of the core, for the sender's review only. */
    bodyEs?: string | null;
    /** The sender's own words in the language they wrote, appended to every letter. */
    original?: { language: 'en' | 'es'; text: string } | null;
    /** The classifier's one-line reason for which levels get the message. */
    jurisdictionReason?: string | null;
  } | null;
  // Per-official messages keyed by official name (like PoliAct)
  messages: Record<string, OfficialMessage>;
  // Per-official loading states
  loadingIds: Set<string>;
  isLoading: boolean;
  error: string | null;
}

// Action types
type ContactAction =
  | { type: 'SET_ADDRESS'; payload: Address }
  | { type: 'SET_OFFICIALS'; payload: Official[] }
  | { type: 'SELECT_REPS'; payload: Official[] }
  | { type: 'TOGGLE_REP'; payload: Official }
  | { type: 'SELECT_ALL_REPS' }
  | { type: 'SET_CONTACT_METHOD'; payload: 'email' | 'phone' }
  | { type: 'SET_TONE'; payload: 'professional' | 'personal' | 'passionate' }
  | { type: 'SUGGEST_TONE'; payload: 'professional' | 'personal' | 'passionate' }
  | { type: 'SET_INTERVIEW'; payload: { role: 'user' | 'assistant'; content: string }[] | null }
  | { type: 'SET_USER_NAME'; payload: string }
  | { type: 'PREFILL_USER_NAME'; payload: string }
  | { type: 'SET_USER_PREFIX'; payload: string }
  | { type: 'SET_USER_EMAIL'; payload: string }
  | { type: 'SET_ISSUE'; payload: { issue: string; category: string; issueEnglish?: string } }
  | { type: 'SET_ASK'; payload: string }
  | { type: 'SET_PERSONAL_WHY'; payload: string }
  | { type: 'SET_CORE'; payload: string }
  | { type: 'SET_ROUTING'; payload: RoutingDecision | null }
  | { type: 'SET_MESSAGE'; payload: { officialName: string; message: OfficialMessage } }
  | { type: 'SET_MESSAGES'; payload: Record<string, OfficialMessage> }
  | { type: 'UPDATE_MESSAGE'; payload: { officialName: string; field: 'subject' | 'body'; value: string } }
  | { type: 'SET_LOADING_ID'; payload: { officialId: string; loading: boolean } }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_SHARE_ID'; payload: string }
  | { type: 'SET_SENT_STATUS'; payload: { officialId: string; status: string } }
  | { type: 'SET_DISTRICT_RESOLVED'; payload: boolean }
  | { type: 'SET_RESTORED'; payload: boolean }
  | { type: 'SET_CORE_FRAME'; payload: ContactState['coreFrame'] }
  | { type: 'GO_TO_STEP'; payload: ContactState['step'] }
  | { type: 'RESET' };

const initialState: ContactState = {
  step: 'topic',
  address: null,
  officials: [],
  selectedReps: [],
  contactMethod: 'email',
  tone: 'professional',
  toneChosen: false,
  interviewTranscript: null,
  userName: '',
  userPrefix: '',
  userEmail: '',
  issue: '',
  issueEnglish: '',
  issueCategory: '',
  ask: '',
  personalWhy: '',
  coreMessage: '',
  routing: null,
  coreFrame: null,
  messages: {},
  loadingIds: new Set(),
  isLoading: false,
  error: null,
  shareId: null,
  sentStatus: {},
  districtResolved: true,
  restoredFromDraft: false,
};

function contactReducer(state: ContactState, action: ContactAction): ContactState {
  switch (action.type) {
    case 'SET_ADDRESS':
      return { ...state, address: action.payload, error: null };
    case 'SET_OFFICIALS':
      return { ...state, officials: action.payload };
    case 'SELECT_REPS':
      return { ...state, selectedReps: action.payload };
    case 'TOGGLE_REP': {
      const rep = action.payload;
      const isSelected = state.selectedReps.some(r => r.id === rep.id);
      const selectedReps = isSelected
        ? state.selectedReps.filter(r => r.id !== rep.id)
        : [...state.selectedReps, rep];
      return { ...state, selectedReps };
    }
    case 'SELECT_ALL_REPS':
      return { ...state, selectedReps: [...state.officials] };
    case 'SET_CONTACT_METHOD':
      return { ...state, contactMethod: action.payload, messages: {} };
    case 'SET_TONE':
      return { ...state, tone: action.payload, toneChosen: true, messages: {} };
    case 'SUGGEST_TONE':
      // The interview's guess. It never replaces a tone the person picked.
      if (state.toneChosen || state.tone === action.payload) return state;
      return { ...state, tone: action.payload, messages: {} };
    case 'SET_INTERVIEW':
      return { ...state, interviewTranscript: action.payload };
    case 'SET_USER_NAME':
      return { ...state, userName: action.payload };
    case 'PREFILL_USER_NAME':
      // Only fills an empty box, so nothing the person typed is replaced.
      return state.userName.trim() ? state : { ...state, userName: action.payload };
    case 'SET_USER_PREFIX':
      return { ...state, userPrefix: action.payload };
    case 'SET_USER_EMAIL':
      return { ...state, userEmail: action.payload };
    case 'SET_ISSUE':
      return {
        ...state,
        issue: action.payload.issue,
        issueEnglish: action.payload.issue === state.issue ? action.payload.issueEnglish ?? state.issueEnglish : action.payload.issueEnglish ?? '',
        issueCategory: action.payload.category,
        interviewTranscript: action.payload.issue === state.issue ? state.interviewTranscript : null,
      };
    case 'SET_ASK':
      return { ...state, ask: action.payload, interviewTranscript: action.payload === state.ask ? state.interviewTranscript : null };
    case 'SET_ROUTING':
      return { ...state, routing: action.payload };
    case 'SET_CORE':
      return { ...state, coreMessage: action.payload };
    case 'SET_CORE_FRAME':
      return { ...state, coreFrame: action.payload };
    case 'SET_PERSONAL_WHY':
      return {
        ...state,
        personalWhy: action.payload,
        interviewTranscript: action.payload === state.personalWhy ? state.interviewTranscript : null,
      };
    case 'SET_MESSAGE':
      return {
        ...state,
        messages: {
          ...state.messages,
          [action.payload.officialName]: action.payload.message,
        },
      };
    case 'SET_MESSAGES':
      return { ...state, messages: action.payload };
    case 'UPDATE_MESSAGE': {
      const { officialName, field, value } = action.payload;
      const existing = state.messages[officialName] || { subject: '', body: '' };
      return {
        ...state,
        messages: {
          ...state.messages,
          [officialName]: { ...existing, [field]: value },
        },
      };
    }
    case 'SET_LOADING_ID': {
      const newLoadingIds = new Set(state.loadingIds);
      if (action.payload.loading) {
        newLoadingIds.add(action.payload.officialId);
      } else {
        newLoadingIds.delete(action.payload.officialId);
      }
      return { ...state, loadingIds: newLoadingIds };
    }
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, error: action.payload };
    case 'SET_SHARE_ID':
      return { ...state, shareId: action.payload };
    case 'SET_SENT_STATUS':
      return { ...state, sentStatus: { ...state.sentStatus, [action.payload.officialId]: action.payload.status } };
    case 'SET_DISTRICT_RESOLVED':
      return { ...state, districtResolved: action.payload };
    case 'SET_RESTORED':
      return { ...state, restoredFromDraft: action.payload };
    case 'GO_TO_STEP':
      return { ...state, step: action.payload, error: null };
    case 'RESET':
      return initialState;
    default:
      return state;
  }
}

const STEPS = ['topic', 'address', 'message', 'send'] as const;
export function ContactFlow() {
  const [state, dispatch] = useReducer(contactReducer, initialState);
  const searchParams = useSearchParams();
  const profileLoaded = useRef(false);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [wasReset, setWasReset] = useState(false);

  // Wrap dispatch to detect RESET and clear auto-save
  const firstTouch = useRef(false);
  const wrappedDispatch = useCallback((action: ContactAction) => {
    if (action.type === 'RESET') {
      setWasReset(true);
    }
    if (action.type === 'GO_TO_STEP') {
      trackEvent('contact_step', { step: action.payload });
    }
    // First real interaction (typing/picking): the human-vs-bounce line.
    if (!firstTouch.current && (action.type === 'SET_ISSUE' || action.type === 'SET_PERSONAL_WHY' || action.type === 'SET_ASK')) {
      firstTouch.current = true;
      trackEvent('contact_engaged', { via: action.type });
    }
    dispatch(action);
  }, []);

  // Auto-save hook: persists draft to localStorage
  const { savedDraft, dismissDraft, clearDraft, justSaved } = useAutoSave(state, wasReset);
  const hasDeepLink = useMemo(
    () => searchParams.has('issue') || searchParams.has('ask') || searchParams.has('repId'),
    [searchParams]
  );

  // Restore a saved draft
  const restoreDraft = useCallback(async (draft: SavedDraft) => {
    dismissDraft();

    // Restore simple fields immediately
    if (draft.address) {
      dispatch({ type: 'SET_ADDRESS', payload: draft.address as Address });
    }
    dispatch({ type: 'SET_CONTACT_METHOD', payload: draft.contactMethod });
    if (draft.tone) dispatch({ type: 'SET_TONE', payload: draft.tone });
    if (draft.userName) dispatch({ type: 'SET_USER_NAME', payload: draft.userName });
    if (draft.userPrefix) dispatch({ type: 'SET_USER_PREFIX', payload: draft.userPrefix });
    if (draft.userEmail) dispatch({ type: 'SET_USER_EMAIL', payload: draft.userEmail });
    if (draft.issue) {
      dispatch({ type: 'SET_ISSUE', payload: { issue: draft.issue, category: draft.issueCategory } });
    }
    if (draft.ask) dispatch({ type: 'SET_ASK', payload: draft.ask });
    if (draft.personalWhy) dispatch({ type: 'SET_PERSONAL_WHY', payload: draft.personalWhy });
    if (Object.keys(draft.messages).length > 0) {
      dispatch({ type: 'SET_MESSAGES', payload: draft.messages });
    }
    for (const [officialId, status] of Object.entries(draft.sentStatus ?? {})) {
      dispatch({ type: 'SET_SENT_STATUS', payload: { officialId, status } });
    }
    dispatch({ type: 'SET_DISTRICT_RESOLVED', payload: draft.districtResolved ?? true });
    dispatch({ type: 'SET_RESTORED', payload: true });

    // Re-fetch officials if address is available
    if (draft.address) {
      dispatch({ type: 'SET_LOADING', payload: true });
      try {
        const response = await fetch('/api/representatives', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(draft.address),
        });
        const data = await response.json();
        if (data.officials?.length > 0) {
          dispatch({ type: 'SET_OFFICIALS', payload: data.officials });
          const matchedReps = data.officials.filter(
            (o: Official) => draft.selectedRepIds.includes(o.id)
          );
          if (matchedReps.length > 0) {
            dispatch({ type: 'SELECT_REPS', payload: matchedReps });
          }
        }
      } catch {
        dispatch({ type: 'GO_TO_STEP', payload: 'address' });
        dispatch({ type: 'SET_LOADING', payload: false });
        return;
      }
      dispatch({ type: 'SET_LOADING', payload: false });
    }

    // Navigate to saved step. Drafts saved before the message-first flow may
    // point at retired steps — land them where the current flow makes sense.
    const savedStep = draft.step as ContactState['step'];
    const step: ContactState['step'] =
      savedStep === 'representative' || savedStep === 'compose' ? 'topic' : savedStep;
    dispatch({ type: 'GO_TO_STEP', payload: step });
  }, [dismissDraft]);

  // Auto-fill from user profile and handle repId deep-linking
  useEffect(() => {
    if (profileLoaded.current) return;
    profileLoaded.current = true;

    // Landing beacon: fires once per mount, BEFORE any interaction. Without
    // it, a human who lands on /contact and bounces at the first screen is
    // invisible in the funnel — indistinguishable from a bot. Vercel counts
    // the pageview; this tells us the app actually booted for them, and the
    // deep-link flag splits organic arrivals from our own campaign links.
    trackEvent('contact_landed', {
      deepLink: searchParams.has('issue') || searchParams.has('ask') || searchParams.has('repId'),
      utmSource: searchParams.get('utm_source') ?? 'none',
    });

    // Read deep-link params
    const deepIssue = searchParams.get('issue');
    const deepAsk = searchParams.get('ask');
    const deepIssueCategory = searchParams.get('issueCategory');

    // Helper: pre-fill topic fields from deep-link params
    const applyTopicDeepLink = () => {
      if (deepIssue) {
        dispatch({ type: 'SET_ISSUE', payload: { issue: deepIssue, category: deepIssueCategory ?? '' } });
      }
      if (deepAsk) {
        dispatch({ type: 'SET_ASK', payload: deepAsk });
      }
    };

    // Helper: decide which step to skip to after rep selection
    const getTargetStep = (): ContactState['step'] => {
      return 'topic';
    };

    const supabase = createClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      setIsAuthenticated(!!user);
      if (!user) {
        // Even for unauthenticated users, pre-fill issue if available
        applyTopicDeepLink();
        return;
      }

      if (user.email) {
        dispatch({ type: 'SET_USER_EMAIL', payload: user.email });
      }
      if (user.user_metadata?.full_name) {
        dispatch({ type: 'SET_USER_NAME', payload: user.user_metadata.full_name });
      }

      // Pre-fill topic fields from deep-link
      applyTopicDeepLink();

      // Details from their most recent letter, only for a signed-in session.
      // Fills an empty name; the person can still change it.
      fetch('/api/me/letter-details')
        .then((res) => (res.ok ? res.json() : null))
        .then((d: { name?: string | null } | null) => {
          if (d?.name) dispatch({ type: 'PREFILL_USER_NAME', payload: d.name });
        })
        .catch(() => {});

      // Try to load profile for address skip
      fetch('/api/profile')
        .then((res) => (res.ok ? res.json() : null))
        .then((profile) => {
          if (!profile?.street || !profile?.city || !profile?.state || !profile?.zip) return;

          // Set address from profile
          const address: Address = {
            street: profile.street,
            city: profile.city,
            state: profile.state,
            zip: profile.zip,
          };
          dispatch({ type: 'SET_ADDRESS', payload: address });

          // Set cached reps if available (merge local officials)
          const reps: Official[] | null = profile.representatives;
          const localOfficials: Official[] | null = profile.local_officials;
          const allOfficials = [...(reps || []), ...(localOfficials || [])];
          if (allOfficials.length > 0) {
            dispatch({ type: 'SET_OFFICIALS', payload: allOfficials });

            // Check for repId deep-link
            const repId = searchParams.get('repId');
            if (repId) {
              const matchedRep = allOfficials.find((r) => r.id === repId);
              if (matchedRep) {
                dispatch({ type: 'SELECT_REPS', payload: [matchedRep] });
                dispatch({ type: 'GO_TO_STEP', payload: getTargetStep() });
                return;
              }
            }
            // Message-first: stay on the story step. The saved address just
            // pre-fills the address step to a one-click confirm later.
          } else {
            // Has address but no cached reps - fetch them and skip
            fetch('/api/profile/representatives', { method: 'POST' })
              .then((res) => (res.ok ? res.json() : null))
              .then((data) => {
                const fetchedOfficials = [
                  ...(data?.officials || []),
                  ...(data?.localOfficials || []),
                ];
                if (fetchedOfficials.length > 0) {
                  dispatch({ type: 'SET_OFFICIALS', payload: fetchedOfficials });

                  const repId = searchParams.get('repId');
                  if (repId) {
                    const matchedRep = fetchedOfficials.find((r: Official) => r.id === repId);
                    if (matchedRep) {
                      dispatch({ type: 'SELECT_REPS', payload: [matchedRep] });
                      dispatch({ type: 'GO_TO_STEP', payload: getTargetStep() });
                      return;
                    }
                  }
                  // Message-first: stay on the story step (see above).
                }
              })
              .catch(() => {});
          }
        })
        .catch(() => {});
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentStepIndex = STEPS.indexOf(state.step as typeof STEPS[number]);
  // The chrome follows the language the person wrote the interview in, as
  // the review and send steps do. Before an interview it is English.
  const lang = transcriptLanguage(state.interviewTranscript);
  const cs = contactSendCopy(lang);

  const goToStep = useCallback((step: ContactState['step']) => {
    dispatch({ type: 'GO_TO_STEP', payload: step });
  }, []);

  const goBack = useCallback(() => {
    const prevIndex = currentStepIndex - 1;
    if (prevIndex >= 0) {
      goToStep(STEPS[prevIndex]);
    }
  }, [currentStepIndex, goToStep]);

  // Success screen
  if (state.step === 'success') {
    // One line per official, saying what actually happened to that message.
    const t = participateCopy(lang);
    const done = summarizeDone(state.selectedReps.filter((r) => state.messages[r.name]), state.sentStatus ?? {}, t);
    const phone = state.contactMethod === 'phone';
    const goBackToCard = (officialId: string) => {
      wrappedDispatch({ type: 'GO_TO_STEP', payload: 'send' });
      setTimeout(() => document.getElementById(`send-card-${officialId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    };
    return (
      <div className="w-full max-w-2xl mx-auto">
        <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 overflow-hidden p-8">
          <div className="text-center">
            {done.anyActed && (
              <div className="w-20 h-20 bg-green-100 dark:bg-green-900 rounded-full flex items-center justify-center mx-auto mb-6">
                <svg className="w-10 h-10 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
            )}
            <h3 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
              {doneHeadline(done, t, phone)}
            </h3>
            {!done.anyActed && (
              <p className="text-gray-600 dark:text-gray-300 mb-4">{t.sendWhenReady}</p>
            )}
            <ul className="mb-6 space-y-1.5 text-left">
              {done.lines.map((line) => (
                <li key={line.id} className="text-sm text-gray-700 dark:text-gray-300">
                  {line.text}
                  {line.canGoBack && (
                    <>
                      {' '}
                      <button
                        type="button"
                        onClick={() => goBackToCard(line.id)}
                        className="text-purple-600 dark:text-purple-400 hover:underline font-medium"
                      >
                        {t.doneGoBack}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {done.anyActed && <SupportNudge lang={lang} />}
            {done.anyActed && state.shareId && (
              <ShareActions
                shareId={state.shareId}
                repName={state.selectedReps.length === 1 ? state.selectedReps[0].name : cs.officialsCount(state.selectedReps.length)}
                issue={state.issue}
                lang={lang}
              />
            )}
            <button
              onClick={() => wrappedDispatch({ type: 'RESET' })}
              className="w-full mt-6 py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium transition-colors"
            >
              {cs.writeAnother}
            </button>
            <ReturnLine signedIn={isAuthenticated} email={state.userEmail} lang={lang} className="mt-4 text-sm text-gray-600 dark:text-gray-300" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto">
      {/* Resume draft banner */}
      {savedDraft && !hasDeepLink && state.step === 'topic' && (
        <div className="mb-4 mx-4 p-4 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-700 rounded-xl flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-purple-900 dark:text-purple-100">
              Resume your draft?
            </p>
            <p className="text-xs text-purple-700 dark:text-purple-300 mt-0.5 truncate">
              You were working on a letter about &quot;{savedDraft.issue || 'a topic'}&quot;
            </p>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button
              onClick={() => restoreDraft(savedDraft)}
              className="px-3 py-1.5 text-xs font-medium bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors"
            >
              Resume
            </button>
            <button
              onClick={() => { dismissDraft(); clearDraft(); }}
              className="px-3 py-1.5 text-xs font-medium text-purple-600 dark:text-purple-400 hover:bg-purple-100 dark:hover:bg-purple-900/40 rounded-lg transition-colors"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Progress indicator */}
      <div className="mb-8 px-4">
        {/* Step counter */}
        <div className="text-center mb-4">
          <span className="text-sm font-medium text-purple-600 dark:text-purple-400">
            {cs.stepOf(currentStepIndex + 1, STEPS.length)}
          </span>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mt-1">
            {cs.stepLabels[state.step]}
          </h2>
          {cs.stepDescriptions[state.step] && (
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {cs.stepDescriptions[state.step]}
            </p>
          )}
          {justSaved && (
            <p className="text-xs text-green-600 dark:text-green-400 mt-1.5 flex items-center justify-center gap-1 animate-fade-in">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              {cs.draftSaved}
            </p>
          )}
        </div>

        {/* Progress bar */}
        <div className="flex items-center gap-2">
          {STEPS.map((step, index) => (
            <div key={step} className="flex-1 flex items-center">
              <div
                className={`h-2 w-full rounded-full transition-colors ${
                  index < currentStepIndex
                    ? 'bg-purple-600'
                    : index === currentStepIndex
                    ? 'bg-purple-400'
                    : 'bg-gray-200 dark:bg-gray-700'
                }`}
              />
            </div>
          ))}
        </div>

        {/* Step dots */}
        <div className="flex justify-between mt-2 px-1">
          {STEPS.map((step, index) => (
            <div
              key={step}
              className={`flex flex-col items-center ${
                index <= currentStepIndex ? 'text-purple-600 dark:text-purple-400' : 'text-gray-400 dark:text-gray-500'
              }`}
            >
              <div
                className={`w-3 h-3 rounded-full border-2 ${
                  index < currentStepIndex
                    ? 'bg-purple-600 border-purple-600'
                    : index === currentStepIndex
                    ? 'bg-surface dark:bg-gray-800 border-purple-600'
                    : 'bg-surface dark:bg-gray-800 border-gray-300 dark:border-gray-600'
                }`}
              />
              <span className="text-xs mt-1 hidden sm:block">
                {cs.stepLabels[step]}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Step content card */}
      <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 overflow-hidden">
        {state.step === 'address' && (
          <AddressStep state={state} dispatch={wrappedDispatch} />
        )}
        {false && state.step === 'representative' && (
          <RepStep state={state} dispatch={wrappedDispatch} onBack={goBack} />
        )}
        {state.step === 'topic' && (
          <TopicStep state={state} dispatch={wrappedDispatch} onBack={goBack} />
        )}
        {state.step === 'message' && (
          <MessageStep state={state} dispatch={wrappedDispatch} onBack={goBack} />
        )}
        {state.step === 'send' && (
          <SendStep state={state} dispatch={wrappedDispatch} onBack={goBack} />
        )}
      </div>

      {/* Privacy notice */}
      <div className="mt-6 px-4">
        <div className="flex items-start gap-3 p-4 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700">
          <svg
            className="w-5 h-5 text-gray-400 dark:text-gray-500 flex-shrink-0 mt-0.5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
            />
          </svg>
          <div>
            <h4 className="text-sm font-medium text-gray-900 dark:text-white">{cs.privacyTitle}</h4>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {cs.privacyLead}{' '}
              <Link href="/privacy" className="underline">{cs.privacyLink}</Link>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// Export types for use in step components
export type { ContactAction };
