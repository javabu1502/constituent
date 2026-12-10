'use client';

import { useState } from 'react';
import { useTurnstile } from '@/components/ui/Turnstile';
import { socialToolkitCopy, SOCIAL_RESEARCH_URL } from '@/lib/copy/social-toolkit';
import { POST_MAX_CHARS, REASON_MAX_CHARS, type SocialKind } from '@/lib/social-draft';

interface SocialToolkitProps {
  slug: string;
  /** The campaign page, shared with the post. */
  url: string;
  /** What the supporter already said in the guide, if anything. */
  initialReason?: string;
  lang?: 'en' | 'es';
}

/**
 * After a supporter acts: a post or a video script in their own words, which
 * they edit and post themselves. Nothing here posts on anyone's behalf.
 */
export function SocialToolkit({ slug, url, initialReason = '', lang = 'en' }: SocialToolkitProps) {
  const c = socialToolkitCopy(lang);
  const { getToken, TurnstileWidget } = useTurnstile();
  const [reason, setReason] = useState(initialReason.slice(0, REASON_MAX_CHARS));
  const [kind, setKind] = useState<SocialKind | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<SocialKind | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const linkFor = (source: string) => `${url}${url.includes('?') ? '&' : '?'}utm_source=${source}`;

  const write = async (k: SocialKind) => {
    setBusy(k);
    setError('');
    try {
      const turnstileToken = await getToken().catch(() => '');
      const res = await fetch(`/api/campaigns/${slug}/social-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'draft', kind: k, reason: reason.trim(), lang, turnstileToken: turnstileToken || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.text) {
        setError(typeof data.error === 'string' && res.status !== 502 ? data.error : c.error);
        return;
      }
      setKind(k);
      setText(data.text);
      setCopied(false);
    } catch {
      setError(c.error);
    } finally {
      setBusy(null);
    }
  };

  // Counted once per press; a failure here never gets in the person's way.
  const countShare = () => {
    void fetch(`/api/campaigns/${slug}/social-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'shared' }),
      keepalive: true,
    }).catch(() => {});
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(kind === 'post' ? `${text.trim()} ${linkFor('copy')}` : text.trim());
      setCopied(true);
      countShare();
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked: the text is on screen to select by hand.
    }
  };

  const buttonClass =
    'flex items-center justify-center gap-1.5 py-2.5 px-3 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-sm font-medium transition-colors';
  const primaryClass =
    'flex-1 py-2.5 px-3 bg-purple-600 hover:bg-purple-700 disabled:bg-purple-300 dark:disabled:bg-purple-900 text-white rounded-lg text-sm font-medium transition-colors';
  const post = text.trim();
  const over = kind === 'post' && post.length > POST_MAX_CHARS;

  return (
    <section className="text-left rounded-xl border border-rule dark:border-gray-700 p-4" aria-labelledby="social-toolkit-title">
      <h3 id="social-toolkit-title" className="text-base font-semibold text-gray-900 dark:text-gray-100">{c.title}</h3>
      <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">{c.intro}</p>

      <details className="mt-2 text-sm text-gray-600 dark:text-gray-300">
        <summary className="cursor-pointer text-purple-600 dark:text-purple-400">{c.whyTitle}</summary>
        <p className="mt-1">{c.whyBody}</p>
        <a href={SOCIAL_RESEARCH_URL} target="_blank" rel="noopener noreferrer" className="mt-1 block text-xs text-gray-500 dark:text-gray-400 underline">
          {c.whySource}
        </a>
      </details>

      <label htmlFor="social-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mt-4 mb-1">{c.reasonLabel}</label>
      <textarea
        id="social-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={REASON_MAX_CHARS}
        rows={3}
        className="w-full px-3 py-2 border border-rule dark:border-gray-700 rounded-lg bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-gray-100"
      />
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{c.reasonHelp}</p>

      <div className="flex flex-col sm:flex-row gap-2 mt-3">
        <button type="button" onClick={() => write('post')} disabled={busy !== null} className={primaryClass}>
          {busy === 'post' ? c.writing : c.writePost}
        </button>
        <button type="button" onClick={() => write('script')} disabled={busy !== null} className={primaryClass}>
          {busy === 'script' ? c.writing : c.writeScript}
        </button>
      </div>
      <TurnstileWidget />
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400 mt-2">{error}</p>}

      {kind && (
        <div className="mt-4">
          <label htmlFor="social-draft" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {kind === 'post' ? c.postLabel : c.scriptLabel}
          </label>
          <textarea
            id="social-draft"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={kind === 'post' ? 4 : 10}
            className="w-full px-3 py-2 border border-rule dark:border-gray-700 rounded-lg bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-gray-100"
          />
          {kind === 'post' ? (
            <p className={`text-xs mt-1 ${over ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400'}`}>
              {c.chars(post.length, POST_MAX_CHARS)}. {over ? c.overLimit : c.linkNote}
            </p>
          ) : (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{c.scriptHelp}</p>
          )}

          <div className={`grid gap-2 mt-3 ${kind === 'post' ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {kind === 'post' && (
              <>
                <a
                  href={`https://x.com/intent/tweet?text=${encodeURIComponent(post)}&url=${encodeURIComponent(linkFor('x'))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={countShare}
                  className={buttonClass}
                >
                  {c.openX}
                </a>
                <a
                  href={`https://bsky.app/intent/compose?text=${encodeURIComponent(`${post} ${linkFor('bluesky')}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={countShare}
                  className={buttonClass}
                >
                  {c.openBluesky}
                </a>
                <a
                  href={`https://www.threads.net/intent/post?text=${encodeURIComponent(`${post} ${linkFor('threads')}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={countShare}
                  className={buttonClass}
                >
                  {c.openThreads}
                </a>
              </>
            )}
            <button type="button" onClick={copy} className={buttonClass}>
              {copied ? c.copied : kind === 'post' ? c.copyWithLink : c.copy}
            </button>
          </div>
          <button
            type="button"
            onClick={() => write(kind)}
            disabled={busy !== null}
            className="mt-3 text-sm text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-50"
          >
            {busy ? c.writing : c.tryAgain}
          </button>
        </div>
      )}
    </section>
  );
}
