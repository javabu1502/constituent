'use client';

import { useCwcActiveOffices, congressChannel, CWC_COPY } from '@/lib/cwc-client';
import { useEffect, useState } from 'react';
import type { ContactState, ContactAction, OfficialMessage } from './ContactFlow';
import { Button } from '@/components/ui/Button';
import { PHONE_TIPS } from '@/lib/phone-tips';
import { useTurnstile } from '@/components/ui/Turnstile';
import { buildEnvelope } from '@/lib/envelope';
import { jurisdictionSource, sanitizeAiJurisdiction, selectLevels, type GovLevel } from '@/lib/issue-jurisdiction';
import { chooseLocalOfficials } from '@/lib/local-routing';
import { detectCasework } from '@/lib/casework';
import { auditMessageQuality } from '@/lib/message-quality';
import { salutationTitle } from '@/lib/utils';
import { transcriptLanguage } from '@/lib/contact-identity';
import { participateCopy } from '@/lib/copy/participate';
import { clipAtSentence } from '@/lib/clip-sentence';

interface MessageStepProps {
  state: ContactState;
  dispatch: React.Dispatch<ContactAction>;
  onBack: () => void;
}

/** Recipients grouped by level of government — shown while drafting and on
 * the review banner so the user always sees exactly who is receiving this
 * and at which level. */
const LEVEL_GROUPS: { level: string; label: string }[] = [
  { level: 'federal', label: 'Congress' },
  { level: 'state', label: 'State Legislature' },
  { level: 'local', label: 'Local' },
];

function RecipientChips({
  reps,
  available,
  onAdd,
}: {
  reps: ContactState['selectedReps'];
  /** Officials the router left out (never local); each renders as an add chip. */
  available?: ContactState['selectedReps'];
  onAdd?: (rep: ContactState['selectedReps'][number]) => void;
}) {
  return (
    <div className="space-y-1.5">
      {LEVEL_GROUPS.map(({ level, label }) => {
        const group = reps.filter((r) => ((r.level as string) ?? 'federal') === level);
        if (group.length === 0) return null;
        return (
          <div key={level} className="flex flex-wrap items-center justify-center gap-1.5">
            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}:</span>
            {group.map((rep) => (
              <span
                key={rep.id}
                className="inline-flex items-center px-2 py-0.5 text-xs rounded-full bg-surface dark:bg-gray-800 border border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200"
              >
                {rep.name}
              </span>
            ))}
          </div>
        );
      })}
      {available && available.length > 0 && onAdd && (
        <div className="pt-1.5 mt-1.5 border-t border-gray-200 dark:border-gray-600 flex flex-wrap items-center justify-center gap-1.5">
          <span className="text-xs text-gray-500 dark:text-gray-400">Also write to:</span>
          {available.map((rep) => (
            <button
              key={rep.id}
              type="button"
              onClick={() => onAdd(rep)}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full border border-dashed border-purple-300 dark:border-purple-600 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20"
            >
              <span aria-hidden="true">+</span>
              {rep.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function getPartyColors(party: string): { bg: string; text: string } {
  const p = party.toLowerCase();
  if (p.includes('democrat')) {
    return { bg: 'bg-blue-100', text: 'text-blue-700' };
  }
  if (p.includes('republican')) {
    return { bg: 'bg-red-100', text: 'text-red-700' };
  }
  return { bg: 'bg-gray-100', text: 'text-gray-700' };
}

/** Starter draft for when AI generation is unavailable (CAPTCHA failure,
 * outage, daily quota). Built entirely from the user's own words — their
 * issue, ask, and story — so it still reads as their message. */
function buildFallbackMessage(
  rep: ContactState['selectedReps'][number],
  opts: {
    contactMethod: ContactState['contactMethod'];
    issue: string;
    ask: string;
    personalWhy: string;
    userName: string;
    address: ContactState['address'];
  }
): OfficialMessage {
  const lastName = rep.lastName || rep.name.split(' ').pop();
  const salutation = salutationTitle(rep.title);
  const storyOrPrompt =
    opts.personalWhy.trim() || '[Add a sentence or two about why this matters to you personally.]';
  const from = opts.address ? ` from ${opts.address.city}, ${opts.address.state}` : '';

  if (opts.contactMethod === 'phone') {
    const body = [
      `Hi, my name is ${opts.userName}, and I'm a constituent${from}.`,
      `I'm calling about ${opts.issue.trim()}. ${opts.ask.trim()}`,
      storyOrPrompt,
      `Thank you for passing my concerns along to ${salutation} ${lastName}.`,
    ].join('\n\n');
    return { subject: `Call script: ${opts.issue.trim()}`, body };
  }

  const signature = opts.address
    ? `${opts.userName}\n${opts.address.city}, ${opts.address.state} ${opts.address.zip}`
    : opts.userName;
  const body = [
    `Dear ${salutation} ${lastName},`,
    `I am your constituent${from}. I am writing about ${opts.issue.trim()}. ${opts.ask.trim()}`,
    storyOrPrompt,
    'Thank you for your time and service.',
    `Sincerely,\n${signature}`,
  ].join('\n\n');
  return { subject: `From your constituent: ${opts.issue.trim().slice(0, 100)}`, body };
}

export function MessageStep({ state, dispatch, onBack }: MessageStepProps) {
  const { selectedReps, userName, issue, ask, personalWhy, messages, contactMethod, address } = state;
  // Which offices will receive this through CWC (so the copy never promises a
  // staffer email for a message that goes through the congressional system).
  const cwcOffices = useCwcActiveOffices();
  const cwcDeliverable = (o: ContactState['selectedReps'][number]) =>
    contactMethod === 'email' && congressChannel(o, cwcOffices, { prefix: state.userPrefix, email: state.userEmail, street: address?.street, zip: address?.zip }, state.districtResolved) !== null;
  const lang = transcriptLanguage(state.interviewTranscript);
  const pc = participateCopy(lang);
  const reasonText = clipAtSentence(state.coreFrame?.jurisdictionReason, 240);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [isGenerating, setIsGenerating] = useState(false);
  // Message-first path: true while the ONE core message is being drafted,
  // before any envelopes exist. Without it the step renders an empty review
  // screen for several seconds and the content pops in — jarring.
  const [isDraftingCore, setIsDraftingCore] = useState(false);
  const [feedback, setFeedback] = useState<Record<string, 'positive' | 'negative'>>({});
  const [suggestionInput, setSuggestionInput] = useState('');
  const [showSuggestionInput, setShowSuggestionInput] = useState(false);
  const [isRevising, setIsRevising] = useState(false);
  // True when any message is a manual-compose starter draft instead of an
  // AI draft — shown as an amber notice instead of the red error.
  const [usedFallback, setUsedFallback] = useState(false);
  // Best-practice warnings (non-blocking) surfaced on first Continue click.
  const [qualityWarnings, setQualityWarnings] = useState<string[]>([]);
  const { getToken, TurnstileWidget } = useTurnstile();

  const currentRep = selectedReps[reviewIndex];
  const currentMessage = currentRep ? messages[currentRep.name] : null;

  const generateMessages = async () => {
    setIsGenerating(true);
    dispatch({ type: 'SET_ERROR', payload: null });

    // Names that arrived over THIS stream — the `messages` closure is stale
    // once dispatches start, so the fallback below needs its own record of
    // what the AI actually delivered.
    const received = new Set<string>();
    try {
      const turnstileToken = await getToken();
      const response = await fetch('/api/generate-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          officials: selectedReps.map(o => ({
            name: o.name,
            lastName: o.lastName,
            stafferFirstName: o.stafferFirstName,
            bioguideId: o.level === 'federal' ? o.id : undefined,
            title: o.title,
            party: o.party,
            state: o.state,
            level: o.level,
            district: o.district,
          })),
          issue: issue.trim(),
          issueCategory: state.issueCategory || undefined,
          ask: ask.trim(),
          personalWhy: personalWhy.trim() || undefined,
          senderName: userName,
          address: address ? {
            street: address.street,
            city: address.city,
            state: address.state,
            zip: address.zip,
          } : undefined,
          contactMethod,
          tone: state.tone,
          turnstileToken: turnstileToken || undefined,
        }),
      });

      if (!response.ok) {
        // Non-OK response: try to parse JSON error
        const data = await response.json().catch(() => ({ error: 'We could not draft your letters just now. Press Try Again.' }));
        throw new Error(data.error || 'We could not draft your letters just now. Press Try Again.');
      }

      // SSE stream consumption
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Something went wrong. Please try again.');

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') continue;

          try {
            const msg = JSON.parse(data) as { officialName: string; subject: string; body: string };
            received.add(msg.officialName);
            dispatch({
              type: 'SET_MESSAGE',
              payload: { officialName: msg.officialName, message: { subject: msg.subject, body: msg.body } },
            });
          } catch {
            // Skip malformed lines
          }
        }
      }
    } catch (err) {
      // AI drafting failed — don't leave the user at a dead end. Fill every
      // rep that has no message (neither from this stream nor an earlier
      // attempt — never clobber AI drafts or user edits) with a starter
      // draft built from their own issue/ask/story, and say so. The red
      // error + Try Again only remains for the no-gaps case.
      console.error('Error generating messages:', err);
      let filled = false;
      for (const rep of selectedReps) {
        if (!received.has(rep.name) && !messages[rep.name]) {
          dispatch({
            type: 'SET_MESSAGE',
            payload: {
              officialName: rep.name,
              message: buildFallbackMessage(rep, { contactMethod, issue, ask, personalWhy, userName, address }),
            },
          });
          filled = true;
        }
      }
      if (filled) {
        setUsedFallback(true);
      } else {
        dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'We could not draft your letters just now. Press Try Again.' });
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const regenerateSingle = async (rep: typeof selectedReps[0]) => {
    dispatch({ type: 'SET_LOADING_ID', payload: { officialId: rep.name, loading: true } });
    dispatch({ type: 'SET_ERROR', payload: null });

    try {
      const turnstileToken = await getToken();
      const response = await fetch('/api/generate-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          officials: [{
            name: rep.name,
            lastName: rep.lastName,
            stafferFirstName: rep.stafferFirstName,
            bioguideId: rep.level === 'federal' ? rep.id : undefined,
            title: rep.title,
            party: rep.party,
            state: rep.state,
            level: rep.level,
            district: rep.district,
          }],
          issue: issue.trim(),
          issueCategory: state.issueCategory || undefined,
          ask: ask.trim(),
          personalWhy: personalWhy.trim() || undefined,
          senderName: userName,
          address: address ? {
            street: address.street,
            city: address.city,
            state: address.state,
            zip: address.zip,
          } : undefined,
          contactMethod,
          tone: state.tone,
          turnstileToken: turnstileToken || undefined,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({ error: 'We could not rewrite this letter just now. Try again in a minute.' }));
        throw new Error(data.error || 'We could not rewrite this letter just now. Try again in a minute.');
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('Something went wrong. Please try again.');

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') continue;

          try {
            const msg = JSON.parse(data) as { officialName: string; subject: string; body: string };
            dispatch({
              type: 'SET_MESSAGE',
              payload: { officialName: msg.officialName, message: { subject: msg.subject, body: msg.body } },
            });
          } catch {
            // Skip malformed lines
          }
        }
      }
    } catch (err) {
      console.error('Error regenerating message:', err);
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'We could not rewrite this letter just now. Try again in a minute.' });
    } finally {
      dispatch({ type: 'SET_LOADING_ID', payload: { officialId: rep.name, loading: false } });
      // Clear feedback for this rep since the message changed
      setFeedback(prev => {
        const next = { ...prev };
        delete next[rep.name];
        return next;
      });
    }
  };

  const reviseMessage = async (rep: typeof selectedReps[0], note: string) => {
    const currentMsg = messages[rep.name];
    if (!currentMsg || !note.trim()) return;

    setIsRevising(true);
    dispatch({ type: 'SET_ERROR', payload: null });

    try {
      const turnstileToken = await getToken();
      const response = await fetch('/api/generate-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          officials: [{
            name: rep.name,
            lastName: rep.lastName,
            stafferFirstName: rep.stafferFirstName,
            bioguideId: rep.level === 'federal' ? rep.id : undefined,
            title: rep.title,
            party: rep.party,
            state: rep.state,
            level: rep.level,
            district: rep.district,
          }],
          issue: issue.trim(),
          issueCategory: state.issueCategory || undefined,
          ask: ask.trim(),
          personalWhy: personalWhy.trim() || undefined,
          senderName: userName,
          address: address ? {
            street: address.street,
            city: address.city,
            state: address.state,
            zip: address.zip,
          } : undefined,
          contactMethod,
          tone: state.tone,
          revisionNote: note.trim(),
          existingMessage: currentMsg.body,
          turnstileToken: turnstileToken || undefined,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({ error: 'We could not make that change just now. Try again, or edit the letter yourself.' }));
        throw new Error(data.error || 'We could not make that change just now. Try again, or edit the letter yourself.');
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('Something went wrong. Please try again.');

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') continue;
          try {
            const msg = JSON.parse(data) as { officialName: string; subject: string; body: string };
            dispatch({
              type: 'SET_MESSAGE',
              payload: { officialName: msg.officialName, message: { subject: msg.subject || currentMsg.subject, body: msg.body } },
            });
          } catch {
            // skip
          }
        }
      }

      setSuggestionInput('');
      setShowSuggestionInput(false);
    } catch (err) {
      console.error('Error revising message:', err);
      dispatch({ type: 'SET_ERROR', payload: err instanceof Error ? err.message : 'We could not make that change just now. Try again, or edit the letter yourself.' });
    } finally {
      setIsRevising(false);
    }
  };

  const computeMessageHash = (party: string, issueCategory: string, tone: string): string => {
    const str = `${party}|${issueCategory}|${tone}`;
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash + str.charCodeAt(i)) & 0xffffffff;
    }
    return Math.abs(hash).toString(36);
  };

  const submitFeedback = (rep: typeof selectedReps[0], rating: 'positive' | 'negative') => {
    setFeedback(prev => ({ ...prev, [rep.name]: rating }));
    fetch('/api/message-feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messageHash: computeMessageHash(rep.party, state.issueCategory || '', state.tone),
        officialName: rep.name,
        officialParty: rep.party,
        issueCategory: state.issueCategory || undefined,
        tone: state.tone,
        contactMethod,
        rating,
      }),
    }).catch(() => {
      // Fire-and-forget — don't block the user
    });
  };

  // Build messages on mount if not already present. Message-first path: the
  // constituent already approved a core message, so each selected official
  // gets an instant deterministic envelope around it (no AI call). Legacy
  // path (restored drafts without a core) still generates per official.
  useEffect(() => {
    const repsNeedingMessages = selectedReps.filter(rep => !messages[rep.name]);
    if (repsNeedingMessages.length === 0) return;
    if (!state.coreMessage?.trim()) {
      // Message-first: draft the ONE core message now (story + goal), then
      // envelope it per official. Falls back to legacy per-official
      // generation if core drafting fails.
      void (async () => {
        setIsDraftingCore(true);
        try {
          const turnstileToken = await getToken().catch(() => '');
          const res = await fetch('/api/generate-core-message', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              issue: state.issue || state.issueCategory || 'an issue that matters to me',
              ask: state.ask || undefined,
              personalWhy: state.personalWhy?.trim() || undefined,
              // When the message came from the guided interview, the letter
              // is drafted from the person's own turns in it. The fields
              // above are the guide's short version: they still route the
              // message and say whether a personal detail was shared, and
              // the server does not also draft from them.
              interview: state.interviewTranscript && state.interviewTranscript.length > 1 ? state.interviewTranscript.slice(-30) : undefined,
              // So the opening can say where the writer lives.
              city: address?.city?.trim() || undefined,
              turnstileToken: turnstileToken || undefined,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.body) throw new Error(data.error || 'We could not draft your letters just now. Press Try Again.');
          dispatch({ type: 'SET_CORE', payload: data.body });
          dispatch({
            type: 'SET_CORE_FRAME',
            payload: {
              subject: typeof data.subject === 'string' ? data.subject : null,
              opening: typeof data.opening === 'string' ? data.opening : null,
              ask: typeof data.ask === 'string' ? data.ask : null,
              bodyEs: typeof data.body_es === 'string' ? data.body_es : null,
              original: data.original && typeof data.original.text === 'string' ? data.original : null,
              jurisdictionReason: typeof data.jurisdiction_reason === 'string' ? data.jurisdiction_reason : null,
            },
          });

          // Routing: the classifier decides which levels get the message,
          // choosing from EVERY official at the address (so it can add
          // Congress back, not just trim). A bill reference or casework is
          // unambiguous and stays authoritative. (Jared, 2026-10-13: a
          // "televised executions" letter went to state and local only.)
          // Documented priority: bill reference > casework > hand-audited
          // rule > AI. So the model's jurisdiction guess is consulted only
          // when none of the three above matched. This used to also defer to
          // a level the interview had asked the person for; the platform
          // makes that determination now, through the rules.
          const issueText = `${state.issue || ''} ${state.issueCategory || ''} ${state.ask || ''}`;
          const source = jurisdictionSource(issueText);
          if (data.jurisdiction && source === 'none') {
            const ai = sanitizeAiJurisdiction(data.jurisdiction);
            if (ai) {
              const levels = new Set(selectLevels(ai));
              const pool = state.officials.length > 0 ? state.officials : repsNeedingMessages;
              // One chamber, when only one can act. The classifier returns
              // levels, so a federal match used to mean both senators and the
              // House member even where the reason it printed said
              // "senators": a message about the Senate majority leader, who
              // is chosen by senators alone, still went to a member of the
              // House. Only ever narrows, and only on an explicit answer.
              const chamber = typeof data.federal_chamber === 'string' ? data.federal_chamber : null;
              const inScope = (o: { level?: string | null; chamber?: string | null }) => {
                if (!levels.has((o.level as GovLevel) ?? 'federal')) return false;
                if (o.level !== 'federal' || !chamber) return true;
                const isSenate = o.chamber === 'senate';
                return chamber === 'senate' ? isSenate : chamber === 'house' ? !isSenate : true;
              };
              const chosen = chooseLocalOfficials(pool.filter(inScope), `${issueText} ${state.personalWhy || ''}`);
              if (chosen.length > 0) {
                dispatch({ type: 'SELECT_REPS', payload: chosen });
              }
            }
          }
          // Envelopes are built by the effect below, once the office list
          // has resolved, so a CWC-bound letter carries no signature.
        } catch (err) {
          console.error('[contact] core drafting failed, using legacy generation:', err);
          generateMessages();
        } finally {
          setIsDraftingCore(false);
        }
      })();
      return;
    }
    if (state.coreMessage?.trim()) {
      // Restored or approved core: the effect below wraps it per official.
      return;
    }
    generateMessages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every official without a letter gets an envelope around the ONE core,
  // in the same voice: the first build, a restored draft, and a recipient
  // added later by the "Also write to" chips. It waits for the office list
  // so the signature decision is right: a CWC-bound letter carries name and
  // address in separate fields, and the review copy says so (found
  // 2026-10-23: envelopes built before the list loaded always had one).
  const selectedIds = selectedReps.map((r) => r.id).join(',');
  useEffect(() => {
    if (!state.coreMessage?.trim() || isDraftingCore || !cwcOffices.loaded) return;
    const missing = selectedReps.filter((rep) => !messages[rep.name]);
    if (missing.length === 0) return;
    const built: Record<string, { subject: string; body: string }> = {};
    for (const rep of missing) {
      built[rep.name] = buildEnvelope(state.coreMessage.trim(), rep, {
        committeeName: null,
        verb: null,
        billRef: null,
        stageGoal: undefined,
        headline: state.issue || state.issueCategory || 'this issue',
        senderName: state.userName || 'A constituent',
        city: state.address?.city ?? '',
        stateCode: state.address?.state ?? '',
        zip: state.address?.zip ?? '',
        coreSubject: state.coreFrame?.subject ?? null,
        coreOpening: state.coreFrame?.opening ?? null,
        coreAsk: state.coreFrame?.ask ?? null,
          originalWords: state.coreFrame?.original ?? null,
        signature: !cwcDeliverable(rep),
      });
    }
    dispatch({ type: 'SET_MESSAGES', payload: { ...messages, ...built } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, state.coreMessage, isDraftingCore, cwcOffices.loaded]);

  const updateMessage = (officialName: string, field: 'subject' | 'body', value: string) => {
    dispatch({
      type: 'UPDATE_MESSAGE',
      payload: { officialName, field, value },
    });
  };

  const handleContinue = () => {
    // Check all messages have content and pass the best-practice gate.
    const warnings: string[] = [];
    for (const rep of selectedReps) {
      const msg = messages[rep.name];
      if (!msg?.body?.trim()) {
        dispatch({
          type: 'SET_ERROR',
          payload: `${contactMethod === 'phone' ? 'The script' : 'The letter'} for ${rep.name} is empty. Write something or go back and rewrite it.`,
        });
        setReviewIndex(selectedReps.indexOf(rep));
        return;
      }
      const issues = auditMessageQuality(msg.body, { source: 'user' });
      const block = issues.find((i) => i.level === 'block');
      if (block) {
        dispatch({ type: 'SET_ERROR', payload: `Message for ${rep.name}: ${block.detail}` });
        setReviewIndex(selectedReps.indexOf(rep));
        return;
      }
      for (const w of issues) {
        if (w.level === 'warn' && !warnings.includes(w.detail)) warnings.push(w.detail);
      }
    }
    // Warnings inform but never block — it's their message. Shown once; a
    // second click proceeds.
    if (warnings.length > 0 && qualityWarnings.length === 0) {
      setQualityWarnings(warnings);
      return;
    }
    dispatch({ type: 'SET_ERROR', payload: null });
    dispatch({ type: 'GO_TO_STEP', payload: 'send' });
  };

  const loadedCount = Object.keys(messages).filter(name =>
    selectedReps.some(rep => rep.name === name)
  ).length;

  // Show full-screen spinner only when generating AND no messages have arrived yet.
  // The CAPTCHA widget MUST be mounted here too: drafting fires on mount and
  // getToken() waits for this step's own widget to solve. With the widget only
  // in the review view below, every anonymous draft waited 20s, sent no token,
  // got a 403, and fell back to the template letters (found 2026-10-13).
  // Also while the core exists and its envelopes wait on the office list.
  const waitingForEnvelopes = !!state.coreMessage?.trim() && selectedReps.length > 0 && loadedCount === 0 && !state.error;
  if ((isGenerating || isDraftingCore || waitingForEnvelopes) && loadedCount === 0) {
    return (
      <div className="p-6 sm:p-8">
        <TurnstileWidget />
        <div role="status" className="flex flex-col items-center justify-center py-16">
          <div className="relative">
            <div className="w-16 h-16 border-4 border-purple-200 dark:border-purple-800 rounded-full animate-spin border-t-purple-600"></div>
            <div className="absolute inset-0 flex items-center justify-center">
              <svg aria-hidden="true" className="w-6 h-6 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
              </svg>
            </div>
          </div>
          <p className="text-gray-600 dark:text-gray-300 mt-4 font-medium">
            {isDraftingCore || waitingForEnvelopes
              ? 'Writing your letter...'
              : contactMethod === 'phone'
              ? `Writing ${selectedReps.length} script${selectedReps.length > 1 ? 's' : ''}...`
              : `Writing ${selectedReps.length} letter${selectedReps.length > 1 ? 's' : ''}...`}
          </p>
          {isDraftingCore || waitingForEnvelopes ? (
            <div className="mt-4 max-w-md">
              <p className="text-gray-500 dark:text-gray-400 text-sm text-center mb-3">
                Drafting your letter. Each of these officials gets their own:
              </p>
              <RecipientChips reps={selectedReps} />
              <p className="text-gray-400 dark:text-gray-500 text-xs text-center mt-3">
                We only include officials who can act on this issue.
              </p>
            </div>
          ) : (
            <p className="text-gray-400 dark:text-gray-500 text-sm mt-1">
              {loadedCount} of {selectedReps.length} complete
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 sm:p-8">
      {/* Header */}
      <div className="text-center mb-6">
        <h3 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
          {contactMethod === 'phone' ? 'Read Your Scripts' : 'Read Your Letters'}
        </h3>
        <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
          {selectedReps.length > 1
            ? `${contactMethod === 'phone' ? 'Script' : 'Letter'} ${reviewIndex + 1} of ${selectedReps.length}. Edit anything. Nothing is sent yet.`
            : 'Edit anything. Nothing is sent yet.'}
        </p>
      </div>

      {state.coreFrame?.original && state.coreFrame.bodyEs && (
        <div className="mb-4 p-3 bg-gray-50 dark:bg-gray-700/40 border border-gray-200 dark:border-gray-600 rounded-xl space-y-2">
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
            Su mensaje se enviará en inglés junto con sus propias palabras en español.
          </p>
          <details>
            <summary className="text-sm text-purple-700 dark:text-purple-300 cursor-pointer select-none">
              Leer el mensaje en español
            </summary>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400 whitespace-pre-line border-l-2 border-purple-400 pl-3">
              {state.coreFrame.bodyEs}
            </p>
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              Esta es una traducción para que usted la revise. Si edita el texto en inglés, esta copia no cambia.
            </p>
          </details>
        </div>
      )}

      {/* The street could not be placed: congressional delivery is withheld
          (email instead) and the person can fix the address now. */}
      {!state.districtResolved && (
        <div role="alert" className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl">
          <p className="text-sm text-amber-800 dark:text-amber-300">{CWC_COPY.unresolvedAddress}</p>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
            Until we can find your address, your letters to Congress open in your email and you send them yourself.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="mt-2 text-xs font-medium text-amber-900 dark:text-amber-200 underline"
          >
            Re-enter my address
          </button>
        </div>
      )}

      {/* Personal-case detection: casework is what congressional offices are
          genuinely FOR, but an email alone can't start it. Tell them how. */}
      {(() => {
        const cw = detectCasework(`${state.issue || ''} ${state.ask || ''} ${state.personalWhy || ''}`);
        if (!cw.isCasework) return null;
        return (
          <div className="mb-4 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-xl">
            <p className="text-sm text-blue-800 dark:text-blue-200 font-medium">
              This sounds like a problem with a government agency. {cw.level === 'state' ? 'Your state legislator&apos;s office has' : 'Offices in Congress have'} staff who help with that.
            </p>
            <p className="text-xs text-blue-700 dark:text-blue-300 mt-1">
              Ask for &quot;casework help&quot; in your letter. The office will usually send you a form to sign so they can talk to the agency for you.
            </p>
          </div>
        );
      })()}

      {/* Who this goes to, and why: the bridge between the address they just
          entered and the officials they're suddenly looking at. */}
      {selectedReps.length > 0 && (
        <div className="mb-4 p-3 bg-gray-50 dark:bg-gray-700/40 border border-gray-200 dark:border-gray-600 rounded-xl">
          <p className="text-xs text-gray-600 dark:text-gray-300 mb-2">
            {pc.recipientsNote(selectedReps.length)}
          </p>
          {reasonText && (
            <p className="text-xs text-purple-700 dark:text-purple-300 mb-2">{reasonText}</p>
          )}
          <RecipientChips
            reps={selectedReps}
            // Only STATE legislators can be added by hand. Congress is decided by the
            // jurisdiction router alone (Jared, 2026-09-28): a constituent must never
            // route an out-of-jurisdiction message to a congressional office.
            available={state.officials.filter(
              (o) => o.level === 'state' && !selectedReps.some((s) => s.id === o.id),
            )}
            onAdd={(rep) => dispatch({ type: 'TOGGLE_REP', payload: rep })}
          />
        </div>
      )}

      {isGenerating && loadedCount > 0 && (
        <div className="mb-4 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-700 rounded-xl">
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 border-2 border-purple-200 dark:border-purple-700 rounded-full animate-spin border-t-purple-600" />
            <p className="text-sm text-purple-700 dark:text-purple-300">
              {loadedCount} of {selectedReps.length} {contactMethod === 'phone' ? 'scripts' : 'letters'} ready
            </p>
          </div>
        </div>
      )}

      {qualityWarnings.length > 0 && (
        <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl">
          <p className="text-sm text-amber-800 dark:text-amber-300 font-medium">A quick check before you send:</p>
          <ul className="text-xs text-amber-700 dark:text-amber-400 mt-1 space-y-1 list-disc pl-4">
            {qualityWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-2">
            These are suggestions. Edit the letter below, or continue as is.
          </p>
        </div>
      )}

      {usedFallback && (
        <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-xl">
          <p className="text-sm text-amber-800 dark:text-amber-300 font-medium">
            We could not draft your {contactMethod === 'phone' ? 'script' : 'letter'} just now, so we started each one from your own words.
          </p>
          <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
            Add a sentence or two in your own words before sending. Offices notice letters that are personal.
          </p>
        </div>
      )}

      {state.error && (
        <div role="alert" className="mb-4 p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-red-700 dark:text-red-300">{state.error}</p>
            {Object.keys(messages).length < selectedReps.length && (
              <button
                onClick={generateMessages}
                className="shrink-0 px-3 py-1.5 text-sm font-medium text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-900/50 hover:bg-red-200 dark:hover:bg-red-900/70 rounded-lg transition-colors"
              >
                Try Again
              </button>
            )}
          </div>
        </div>
      )}

      {/* Official tabs */}
      {selectedReps.length > 1 && (
        <div className="relative mb-4">
        <div className="flex gap-1 overflow-x-auto pb-3 -mx-2 px-2">
          {selectedReps.map((rep, i) => {
            const partyColors = getPartyColors(rep.party);
            const isActive = i === reviewIndex;
            const hasMessage = !!messages[rep.name];

            return (
              <button
                key={rep.id}
                onClick={() => setReviewIndex(i)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-purple-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                }`}
              >
                <span
                  aria-label={rep.party}
                  className={`w-5 h-5 rounded-full text-xs flex items-center justify-center ${
                  isActive ? 'bg-white/20' : partyColors.bg
                } ${isActive ? 'text-white' : partyColors.text}`}>
                  {rep.party.charAt(0)}
                </span>
                <span className="truncate max-w-[100px]">
                  {rep.lastName || rep.name.split(' ').pop()}
                </span>
                {state.loadingIds.has(rep.name) ? (
                  <div className="w-4 h-4 border-2 border-gray-300 dark:border-gray-500 rounded-full animate-spin border-t-purple-600" />
                ) : hasMessage ? (
                  <svg aria-hidden="true" className="w-4 h-4 text-green-500" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                ) : isGenerating ? (
                  <div className="w-4 h-4 border-2 border-gray-300 dark:border-gray-500 rounded-full animate-spin border-t-purple-600" />
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="pointer-events-none absolute right-0 top-0 bottom-3 w-8 bg-gradient-to-l from-surface dark:from-gray-800 to-transparent sm:hidden" />
        </div>
      )}

      {/* Current rep info */}
      {currentRep && (
        <div className="mb-4 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-700 rounded-xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                role="img"
                aria-label={currentRep.name}
                className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold ${
                getPartyColors(currentRep.party).bg
              } ${getPartyColors(currentRep.party).text}`}>
                {currentRep.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
              </div>
              <div>
                <p className="font-medium text-gray-900 dark:text-white">{currentRep.name}</p>
                <p className="text-xs text-gray-600 dark:text-gray-400">{currentRep.title}</p>
              </div>
            </div>
            <span className={`px-2 py-1 text-xs font-medium rounded-full ${
              getPartyColors(currentRep.party).bg
            } ${getPartyColors(currentRep.party).text}`}>
              {currentRep.party}
            </span>
          </div>
          {/* How this one is delivered */}
          {cwcDeliverable(currentRep) ? (
            <p className="mt-2 text-xs text-purple-700 dark:text-purple-300">
              We deliver this one to the office when you press Send on the next step. Your name and address go with it, so you do not need to sign it.
            </p>
          ) : contactMethod === 'email' && currentRep.stafferFirstName ? (
            <p className="mt-2 text-xs text-purple-700 dark:text-purple-300">
              You send this one yourself from your email. It goes to {currentRep.stafferFirstName}{currentRep.stafferLastName ? ` ${currentRep.stafferLastName}` : ''}, who works for {currentRep.chamber === 'senate' ? 'Sen.' : 'Rep.'} {currentRep.lastName || currentRep.name.split(' ').pop()}.
            </p>
          ) : null}
        </div>
      )}

      {/* Subject (email only) and Body/Script */}
      {currentMessage && (
        <>
          {contactMethod === 'email' && (
            <div className="mb-4">
              <label htmlFor="message-subject" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Subject
              </label>
              <input
                id="message-subject"
                type="text"
                value={currentMessage.subject}
                onChange={(e) => currentRep && updateMessage(currentRep.name, 'subject', e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white"
              />
            </div>
          )}

          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <label htmlFor="message-body" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                {contactMethod === 'phone' ? 'Phone Script' : 'Your Letter'}
              </label>
              <span className="text-xs text-gray-400 dark:text-gray-500">
                {currentMessage.body.trim().split(/\s+/).filter(Boolean).length} words
              </span>
            </div>
            <textarea
              id="message-body"
              value={currentMessage.body}
              onChange={(e) => currentRep && updateMessage(currentRep.name, 'body', e.target.value)}
              rows={contactMethod === 'phone' ? 6 : 8}
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent resize-none font-mono text-sm leading-relaxed bg-surface dark:bg-gray-700 text-gray-900 dark:text-white"
            />
            {/* Regenerate + Feedback row */}
            <div className="flex items-center justify-between mt-2">
              {/* Feedback */}
              <div className="flex items-center gap-1">
                {currentRep && feedback[currentRep.name] ? (
                  <span className="text-xs text-gray-500 dark:text-gray-400">Thanks</span>
                ) : currentRep ? (
                  <>
                    <span className="text-xs text-gray-500 dark:text-gray-400 mr-1">Is this draft good?</span>
                    <button
                      onClick={() => currentRep && submitFeedback(currentRep, 'positive')}
                      className="p-1 text-gray-400 hover:text-green-600 dark:hover:text-green-400 transition-colors"
                      title="Yes, helpful"
                    >
                      <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 10h4.764a2 2 0 011.789 2.894l-3.5 7A2 2 0 0115.263 21h-4.017c-.163 0-.326-.02-.485-.06L7 20m7-10V5a2 2 0 00-2-2h-.095c-.5 0-.905.405-.905.905 0 .714-.211 1.412-.608 2.006L7 11v9m7-10h-2M7 20H5a2 2 0 01-2-2v-6a2 2 0 012-2h2.5" />
                      </svg>
                    </button>
                    <button
                      onClick={() => currentRep && submitFeedback(currentRep, 'negative')}
                      className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                      title="No, not helpful"
                    >
                      <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14H5.236a2 2 0 01-1.789-2.894l3.5-7A2 2 0 018.736 3h4.018c.163 0 .326.02.485.06L17 4m-7 10v2a3.5 3.5 0 003.5 3.5h.095a.905.905 0 00.905-.905c0-.714.211-1.412.608-2.006L17 13V4m-7 10h2m5-6h2a2 2 0 012 2v6a2 2 0 01-2 2h-2.5" />
                      </svg>
                    </button>
                  </>
                ) : null}
              </div>
              {/* Suggest a change + Regenerate */}
              <div className="flex items-center gap-3">
                {currentRep && (
                  <button
                    onClick={() => setShowSuggestionInput(!showSuggestionInput)}
                    className="flex items-center gap-1 text-sm font-medium text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 transition-colors"
                  >
                    <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                    Ask for a change
                  </button>
                )}
                {currentRep && (
                  <button
                    onClick={() => regenerateSingle(currentRep)}
                    disabled={state.loadingIds.has(currentRep.name)}
                    className="flex items-center gap-1 text-sm font-medium text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {state.loadingIds.has(currentRep.name) ? (
                      <div className="w-4 h-4 border-2 border-rule dark:border-gray-700 rounded-full animate-spin border-t-gray-500" />
                    ) : (
                      <svg aria-hidden="true" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    )}
                    Rewrite this letter
                  </button>
                )}
              </div>
            </div>

            {/* Suggestion input */}
            {showSuggestionInput && currentRep && (
              <div className="mt-3 p-3 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-700 rounded-xl">
                <label htmlFor="message-suggestion" className="block text-xs font-medium text-purple-700 dark:text-purple-300 mb-1.5">
                  What should be different?
                </label>
                <div className="flex gap-2">
                  <input
                    id="message-suggestion"
                    type="text"
                    value={suggestionInput}
                    onChange={(e) => setSuggestionInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && suggestionInput.trim() && !isRevising) {
                        reviseMessage(currentRep, suggestionInput);
                      }
                    }}
                    placeholder={"e.g., \"I'm not a gig worker, I'm a teacher\" or \"Make it shorter\""}
                    maxLength={500}
                    className="flex-1 px-3 py-2 text-sm border border-purple-200 dark:border-purple-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                  <button
                    onClick={() => reviseMessage(currentRep, suggestionInput)}
                    disabled={!suggestionInput.trim() || isRevising}
                    className="px-3 py-2 text-sm font-medium bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
                  >
                    {isRevising ? (
                      <div className="w-4 h-4 border-2 border-white/30 rounded-full animate-spin border-t-white" />
                    ) : (
                      'Revise'
                    )}
                  </button>
                </div>
                <p className="text-xs text-purple-500 dark:text-purple-400 mt-1.5">
                  Say what to fix and we rewrite this letter.
                </p>
              </div>
            )}
          </div>
        </>
      )}

      {/* Phone tips inline (phone only) */}
      {contactMethod === 'phone' && (
        <div className="mb-4 p-3 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-700 rounded-xl">
          <p className="text-xs font-medium text-purple-700 dark:text-purple-300 mb-2">Phone Call Tips</p>
          <ul className="text-xs text-purple-700 dark:text-purple-300 space-y-1">
            {PHONE_TIPS.map((tip, i) => (
              <li key={i} className="flex gap-2">
                <span className="flex-shrink-0">&bull;</span>
                {tip}
              </li>
            ))}
          </ul>
        </div>
      )}


      {/* Navigation between officials */}
      {selectedReps.length > 1 && (
        <div className="flex items-center justify-between mb-4 pt-4 border-t border-rule dark:border-gray-700">
          <button
            onClick={() => setReviewIndex(Math.max(0, reviewIndex - 1))}
            disabled={reviewIndex === 0}
            className="text-sm font-medium text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 disabled:text-gray-300 dark:disabled:text-gray-600 disabled:cursor-not-allowed"
          >
            Previous
          </button>
          <span className="text-sm text-gray-500 dark:text-gray-400">
            {reviewIndex + 1} of {selectedReps.length}
          </span>
          <button
            onClick={() => setReviewIndex(Math.min(selectedReps.length - 1, reviewIndex + 1))}
            disabled={reviewIndex === selectedReps.length - 1}
            className="text-sm font-medium text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 disabled:text-gray-300 dark:disabled:text-gray-600 disabled:cursor-not-allowed"
          >
            Next
          </button>
        </div>
      )}

      <div className="flex gap-3">
        <Button variant="secondary" onClick={onBack} className="flex-1">
          Back to Your Details
        </Button>
        {selectedReps.length > 1 && reviewIndex < selectedReps.length - 1 ? (
          <Button onClick={() => setReviewIndex(reviewIndex + 1)} className="flex-1">
            Next letter: {selectedReps[reviewIndex + 1]?.lastName || selectedReps[reviewIndex + 1]?.name.split(' ').pop()}
          </Button>
        ) : (
          <Button onClick={handleContinue} className="flex-1">
            {contactMethod === 'phone' ? 'Next: Make the Calls' : 'Next: Choose What to Send'}
          </Button>
        )}
      </div>
      <TurnstileWidget />
    </div>
  );
}
