'use client';

import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react';
import { useTurnstile } from '@/components/ui/Turnstile';
import { tryParseInterviewResult, type InterviewResult } from '@/lib/interview-handoff';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export type { InterviewResult };
export { tryParseInterviewResult };

type ChatMode = 'general' | 'interview';

interface ChatContextValue {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  messages: Message[];
  isLoading: boolean;
  error: string | null;
  /** Resolves false when nothing came back, so the caller can put the
   *  person's text back in the box instead of losing it. */
  sendMessage: (content: string) => Promise<boolean>;
  clearChat: () => void;
  mode: ChatMode;
  setMode: (mode: ChatMode) => void;
  interviewResult: InterviewResult | null;
  clearInterviewResult: () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function useChatContext() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChatContext must be used within ChatProvider');
  return ctx;
}

const RATE_LIMIT_MAX = 15;
const RATE_LIMIT_WINDOW = 5 * 60 * 1000; // 5 minutes

export function ChatProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setModeState] = useState<ChatMode>('general');
  const [interviewResult, setInterviewResult] = useState<InterviewResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timestampsRef = useRef<number[]>([]);
  const { getToken, TurnstileWidget } = useTurnstile();

  const setMode = useCallback((newMode: ChatMode) => {
    // Clear messages when switching modes
    if (abortRef.current) abortRef.current.abort();
    setMessages([]);
    setError(null);
    setIsLoading(false);
    setInterviewResult(null);
    setModeState(newMode);
  }, []);

  const clearInterviewResult = useCallback(() => {
    setInterviewResult(null);
  }, []);

  const sendMessage = useCallback(async (content: string) => {
    const trimmed = content.trim();
    if (!trimmed || isLoading) return false;

    // Client-side rate limiting
    const now = Date.now();
    timestampsRef.current = timestampsRef.current.filter(
      (t) => now - t < RATE_LIMIT_WINDOW
    );
    if (timestampsRef.current.length >= RATE_LIMIT_MAX) {
      setError('You\'re sending messages too fast. Please wait a few minutes.');
      return false;
    }
    timestampsRef.current.push(now);

    setError(null);
    const userMsg: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: trimmed,
    };
    const assistantMsg: Message = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setIsLoading(true);

    // Build message history for the API (without IDs)
    const apiMessages = [...messages, userMsg].map(({ role, content: c }) => ({
      role,
      content: c,
    }));

    const endpoint = mode === 'interview' ? '/api/chat/interview' : '/api/chat';

    // Whether any of the reply arrived, which decides what a failure undoes.
    let gotReply = false;
    try {
      const turnstileToken = await getToken();
      abortRef.current = new AbortController();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: apiMessages, turnstileToken: turnstileToken || undefined }),
        signal: abortRef.current.signal,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Error ${res.status}`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error('No response stream');

      const decoder = new TextDecoder();
      let fullContent = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        fullContent += chunk;
        if (chunk) gotReply = true;
        setMessages((prev) => {
          const updated = [...prev];
          const last = updated[updated.length - 1];
          if (last.role === 'assistant') {
            updated[updated.length - 1] = { ...last, content: last.content + chunk };
          }
          return updated;
        });
      }

      // In interview mode, check if the assistant produced a structured result
      if (mode === 'interview') {
        const result = tryParseInterviewResult(fullContent);
        if (result) {
          setInterviewResult(result);
        }
      }
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return true;
      setError(err instanceof Error ? err.message : 'Something went wrong');
      // A reply that broke off partway keeps what arrived. If nothing came
      // back, undo the send (the empty reply and the person's own message) and
      // hand the text back so it can be retried as typed.
      if (gotReply) return true;
      setMessages((prev) => {
        let out = prev;
        const last = out[out.length - 1];
        if (last?.role === 'assistant' && !last.content) out = out.slice(0, -1);
        if (out[out.length - 1]?.id === userMsg.id) out = out.slice(0, -1);
        return out;
      });
      return false;
    } finally {
      setIsLoading(false);
      abortRef.current = null;
    }
  }, [isLoading, messages, getToken, mode]);

  const clearChat = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    setMessages([]);
    setError(null);
    setIsLoading(false);
    setInterviewResult(null);
  }, []);

  return (
    <ChatContext.Provider
      value={{
        isOpen,
        setIsOpen,
        messages,
        isLoading,
        error,
        sendMessage,
        clearChat,
        mode,
        setMode,
        interviewResult,
        clearInterviewResult,
      }}
    >
      {children}
      <TurnstileWidget />
    </ChatContext.Provider>
  );
}
