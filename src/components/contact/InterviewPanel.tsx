'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { MicButton } from '@/components/chat/MicButton';
import { useTurnstile } from '@/components/ui/Turnstile';
import { tryParseInterviewResult, interviewDisplayText, type InterviewResult } from '@/lib/interview-handoff';
import { guideLanguage } from '@/lib/guide-engine';
import { interviewHandoffActions } from '@/lib/contact-handoff';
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
    placeholder: 'Share as much or as little as you like…',
    replyLabel: 'Your reply',
    ratherNot: 'Rather not say',
    ratherNotInput: 'I’d rather not say.',
    send: 'Reply',
    connectError: 'We could not connect just now. Please try again.',
    needIssue: 'Tell me which issue you want to write about and what you want done about it.',
  },
  es: {
    placeholder: 'Comparta tanto o tan poco como quiera…',
    replyLabel: 'Su respuesta',
    ratherNot: 'Prefiero no decirlo',
    ratherNotInput: 'Prefiero no decirlo.',
    send: 'Responder',
    connectError: 'No pudimos conectarnos en este momento. Inténtelo de nuevo.',
    needIssue: 'Dígame sobre qué tema quiere escribir y qué quiere que se haga.',
  },
} as const;

export function InterviewPanel({
  dispatch,
  previous,
  onLanguage,
}: {
  dispatch: React.Dispatch<ContactAction>;
  /** The conversation so far, when the person comes back to the chat. */
  previous?: Msg[] | null;
  /** Called with the language the person is writing in. */
  onLanguage?: (lang: 'en' | 'es') => void;
}) {
  const { getToken, TurnstileWidget } = useTurnstile();
  const [messages, setMessages] = useState<Msg[]>(previous && previous.length > 1 ? previous : [{ role: 'assistant', content: INTERVIEW_GREETING }]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, streaming]);

  // The language follows the person's latest message that shows one, the same rule the server uses for its replies.
  const lang = guideLanguage(messages.filter((m) => m.role === 'user').map((m) => m.content), 'en');
  const t = COPY[lang];
  useEffect(() => {
    onLanguage?.(lang);
  }, [lang, onLanguage]);

  const applyResult = (r: InterviewResult, transcript: Msg[]) => {
    for (const action of interviewHandoffActions(r, transcript, interviewDisplayText)) dispatch(action);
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
      // Nothing new to say (the person keeps sending "just write it" with no topic): no new message, no empty bubble. The `finally` below ends the spinner and re-enables the box, and the last line stays visible.
      if (res.status === 204) return;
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
        // A hand-off with no issue or no ask in it: nothing visible, so say
        // what is needed.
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
      <TurnstileWidget />
    </div>
  );
}
