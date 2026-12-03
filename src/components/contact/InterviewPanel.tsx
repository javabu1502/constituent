'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { MicButton } from '@/components/chat/MicButton';
import { useTurnstile } from '@/components/ui/Turnstile';
import { tryParseInterviewResult, interviewDisplayText, looksSpanish, type InterviewResult } from '@/lib/interview-handoff';
import { chooseRecipientLevels, type GovLevel } from '@/lib/issue-jurisdiction';
import { INTERVIEW_GREETING } from '@/lib/interview-system-prompt';
import type { ContactAction } from './ContactFlow';

/**
 * The website's default way to say what you want: a short guided interview
 * (like the storytelling and campaign guides) instead of topic chips and
 * text boxes. The guide draws out the issue, the ask, the person's own
 * reasons, then hands back a structured result that fills the flow. It does
 * NOT decide which level of government receives the message: it used to ask
 * the person, which assumed they knew, and its answer overrode the
 * hand-audited rules in issue-jurisdiction.ts (Jared, 2026-12-02: "we should
 * be making the determination not them"). (Jared, 2026-10-13: "All of these
 * shouldn't exist and should instead be an AI interview similar to what
 * happens with the stories.")
 *
 * The CAPTCHA widget is mounted here, in this same view, because every send
 * waits on it.
 */

type Msg = { role: 'user' | 'assistant'; content: string };

// The panel's own strings in the two languages the guide answers in. The
// language follows what the person writes.
const COPY = {
  en: {
    cardTitle: 'Your message will say',
    issue: 'The issue:',
    ask: 'What you want:',
    why: 'Why it matters to you:',
    who: 'Who gets it:',
    from: 'Who the message is from',
    next: 'Looks good. Next: your address',
    change: 'Change something',
    changePrompt: 'Tell me what to change.',
    placeholder: 'Share as much or as little as you like…',
    replyLabel: 'Your reply',
    ratherNot: 'Rather not say',
    ratherNotInput: 'I’d rather not say.',
    send: 'Send',
    connectError: 'We could not connect just now. Please try again.',
    needIssue: 'Tell me which issue you want to write about and what you want done about it.',
    and: 'and',
    levels: { federal: 'your members of Congress', state: 'your state legislators', local: 'your local officials' },
  },
  es: {
    cardTitle: 'Su mensaje dirá',
    issue: 'El tema:',
    ask: 'Lo que pide:',
    why: 'Por qué le importa:',
    who: 'Quién lo recibe:',
    from: 'Quién envía el mensaje',
    next: 'Se ve bien. Siguiente: su dirección',
    change: 'Cambiar algo',
    changePrompt: 'Dígame qué quiere cambiar.',
    placeholder: 'Comparta tanto o tan poco como quiera…',
    replyLabel: 'Su respuesta',
    ratherNot: 'Prefiero no decirlo',
    ratherNotInput: 'Prefiero no decirlo.',
    send: 'Enviar',
    connectError: 'No pudimos conectarnos en este momento. Inténtelo de nuevo.',
    needIssue: 'Dígame sobre qué tema quiere escribir y qué quiere que se haga.',
    and: 'y',
    levels: { federal: 'sus miembros del Congreso', state: 'sus legisladores estatales', local: 'sus funcionarios locales' },
  },
} as const;

type PanelCopy = (typeof COPY)[keyof typeof COPY];

/** Who the rules say can act on this, in the words the summary card uses. */
function recipientLabel(r: InterviewResult, t: PanelCopy): string {
  const levels = chooseRecipientLevels({
    issue: r.issue,
    issueCategory: r.issueCategory,
    ask: r.ask,
    personalWhy: r.personalWhy,
  });
  const names = levels.map((l: GovLevel) => t.levels[l]);
  if (names.length === 0) return t.levels.federal;
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} ${t.and} ${names[names.length - 1]}`;
}

export function InterviewPanel({
  dispatch,
  onContinue,
  identityFields,
}: {
  dispatch: React.Dispatch<ContactAction>;
  onContinue: () => void;
  /** Name, title, and email inputs; shown once the interview has a result. */
  identityFields?: React.ReactNode;
}) {
  const { getToken, TurnstileWidget } = useTurnstile();
  const [messages, setMessages] = useState<Msg[]>([{ role: 'assistant', content: INTERVIEW_GREETING }]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InterviewResult | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, streaming]);

  // The language follows the person: Spanish once they have written in it.
  const t = COPY[looksSpanish(messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ')) ? 'es' : 'en'];

  const applyResult = (r: InterviewResult, transcript: Msg[]) => {
    dispatch({ type: 'SET_ISSUE', payload: { issue: r.issue, category: r.issueCategory || '' } });
    dispatch({ type: 'SET_ASK', payload: r.ask });
    dispatch({ type: 'SET_PERSONAL_WHY', payload: r.personalWhy || '' });
    // A suggestion only: it never replaces a tone the person picked.
    if (r.suggestedTone) dispatch({ type: 'SUGGEST_TONE', payload: r.suggestedTone });
    // The conversation itself goes to drafting, so the letter is written
    // from what the person said and not from a paraphrase of it. Sent after
    // the three fields above, because editing any of them by hand clears it.
    dispatch({
      type: 'SET_INTERVIEW',
      payload: transcript
        .map((m) => ({ role: m.role, content: m.role === 'assistant' ? interviewDisplayText(m.content) : m.content.trim() }))
        .filter((m) => m.content),
    });
    setResult(r);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setError(null);
    setInput('');
    const next: Msg[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setStreaming(true);
    // Did any of the reply arrive? If not, the send is undone on failure
    // and the typed text goes back in the box.
    let gotReply = false;
    try {
      const turnstileToken = await getToken().catch(() => '');
      const res = await fetch('/api/chat/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next.slice(-30), turnstileToken: turnstileToken || undefined }),
      });
      if (!res.ok || !res.body) {
        const detail = (await res.text().catch(() => '')).trim();
        // Only a full sentence from the server is fit to show.
        throw new Error(/[.!?]$/.test(detail) && detail.length < 200 ? detail : t.connectError);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = '';
      setMessages((prev) => [...prev, { role: 'assistant', content: '' }]);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        if (acc.trim()) gotReply = true;
        const shown = acc;
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: 'assistant', content: shown };
          return copy;
        });
      }
      const parsed = tryParseInterviewResult(acc);
      if (parsed) {
        applyResult(parsed, [...next, { role: 'assistant', content: acc }]);
      } else if (!interviewDisplayText(acc)) {
        // A hand-off with no issue or no ask in it. Nothing to confirm, and
        // nothing visible either, so say what is needed.
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: 'assistant', content: t.needIssue };
          return copy;
        });
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t.connectError);
      setMessages((prev) => {
        let out = prev[prev.length - 1]?.role === 'assistant' && !interviewDisplayText(prev[prev.length - 1].content) ? prev.slice(0, -1) : prev;
        if (!gotReply && out[out.length - 1]?.role === 'user' && out[out.length - 1]?.content === text) out = out.slice(0, -1);
        return out;
      });
      if (!gotReply) setInput((current) => current || text);
    } finally {
      setStreaming(false);
    }
  };

  return (
    <div className="space-y-4">
      <div ref={scrollRef} aria-live="polite" aria-busy={streaming} className="max-h-[24rem] overflow-y-auto space-y-3 pr-1">
        {messages.map((m, i) => {
          const text = m.role === 'assistant' ? interviewDisplayText(m.content) : m.content;
          if (!text && !streaming) return null;
          return (
            <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-sm whitespace-pre-line ${
                  m.role === 'user'
                    ? 'bg-purple-600 text-white rounded-br-sm'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100 rounded-bl-sm'
                }`}
              >
                {text || (streaming ? '…' : '')}
              </div>
            </div>
          );
        })}
      </div>

      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {result && (
        <div className="p-4 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-700 rounded-xl space-y-2">
          <p className="text-sm font-semibold text-gray-900 dark:text-white">{t.cardTitle}</p>
          <p className="text-sm text-gray-700 dark:text-gray-300"><span className="font-medium">{t.issue}</span> {result.issue}</p>
          <p className="text-sm text-gray-700 dark:text-gray-300"><span className="font-medium">{t.ask}</span> {result.ask}</p>
          {result.personalWhy && (
            <p className="text-sm text-gray-700 dark:text-gray-300"><span className="font-medium">{t.why}</span> {result.personalWhy}</p>
          )}
          <p className="text-sm text-gray-700 dark:text-gray-300"><span className="font-medium">{t.who}</span> {recipientLabel(result, t)}</p>
          {identityFields && (
            <div className="pt-3 mt-1 border-t border-purple-200 dark:border-purple-700">
              <p className="text-sm font-semibold text-gray-900 dark:text-white mb-3">{t.from}</p>
              {identityFields}
            </div>
          )}
          <div className="flex gap-2 pt-1">
            <Button onClick={onContinue} className="flex-1">{t.next}</Button>
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setMessages((prev) => [...prev, { role: 'assistant', content: t.changePrompt }]);
              }}
              className="px-4 py-2 border border-gray-300 dark:border-gray-600 text-sm text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              {t.change}
            </button>
          </div>
        </div>
      )}

      {!result && (
        <div className="space-y-2">
          <textarea
            aria-label={t.replyLabel}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={t.placeholder}
            rows={2}
            maxLength={4000}
            disabled={streaming}
            className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 resize-none bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 text-sm"
          />
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={() => setInput(t.ratherNotInput)} disabled={streaming} className="text-xs text-gray-500 dark:text-gray-400 underline whitespace-nowrap">{t.ratherNot}</button>
            <div className="flex items-center gap-2">
              <MicButton text={input} setText={setInput} disabled={streaming} />
              <Button onClick={() => void send()} isLoading={streaming}>{t.send}</Button>
            </div>
          </div>
        </div>
      )}
      <TurnstileWidget />
    </div>
  );
}
