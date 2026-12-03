'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';
import { hideHandoff } from '@/lib/interview-handoff';

interface ChatMessageProps {
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
}

const LINK_CLASS = 'underline font-medium text-purple-600 dark:text-purple-400 hover:text-purple-800 dark:hover:text-purple-300';

/**
 * Parse markdown-style links into links, and **bold** into bold. A site path
 * ([text](/path)) becomes a Next.js Link; an https address opens in a new
 * tab. Anything else in the brackets-and-parentheses shape (http, javascript,
 * mailto) is shown as its text only.
 */
function renderContent(content: string) {
  const parts = content.split(/(\[[^\]\n]+?\]\([^)\s]+?\)|\*\*.+?\*\*)/g);

  return parts.map((part, i) => {
    const linkMatch = part.match(/^\[([^\]\n]+?)\]\(([^)\s]+?)\)$/);
    if (linkMatch) {
      const [, text, href] = linkMatch;
      if (href.startsWith('/') && !href.startsWith('//')) {
        return (
          <Link key={i} href={href} className={LINK_CLASS}>
            {text}
          </Link>
        );
      }
      if (/^https:\/\//i.test(href)) {
        return (
          <a key={i} href={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            {text}
          </a>
        );
      }
      return <span key={i}>{text}</span>;
    }

    // Match **bold**
    const boldMatch = part.match(/^\*\*(.+?)\*\*$/);
    if (boldMatch) {
      return <strong key={i}>{boldMatch[1]}</strong>;
    }

    return <span key={i}>{part}</span>;
  });
}

export function ChatMessage({ role, content, isStreaming }: ChatMessageProps) {
  const isUser = role === 'user';

  // The interview's hand-off is never shown, finished or still arriving,
  // fenced or not. The banner below the chat is what the person acts on.
  const displayContent = isUser ? content : hideHandoff(content);

  // If the entire message was just JSON, don't render an empty bubble
  if (!isUser && !displayContent && !isStreaming) return null;

  return (
    <div className={cn('flex mb-3', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap',
          isUser
            ? 'bg-purple-600 text-white rounded-br-md'
            : 'bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-gray-100 rounded-bl-md'
        )}
      >
        {renderContent(displayContent)}
        {isStreaming && !content && (
          <span className="inline-block w-2 h-4 bg-gray-400 dark:bg-gray-500 animate-pulse rounded-sm" />
        )}
        {isStreaming && content && (
          <span className="inline-block w-1.5 h-4 ml-0.5 bg-gray-400 dark:bg-gray-500 animate-pulse rounded-sm align-text-bottom" />
        )}
      </div>
    </div>
  );
}
