'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { ConfirmationView } from '@/lib/send-confirmation';
import { confirmCopy, outcomeLine } from '@/lib/copy/confirm-send';

export function ConfirmSendPanel({ token, initial }: { token: string; initial: ConfirmationView }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const c = confirmCopy(view.lang);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch('/api/confirm-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const next = (await res.json()) as ConfirmationView;
      if (next?.state) setView(next);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const names = view.letters.map((l) => l.officialName).filter(Boolean) as string[];

  if (view.state === 'not_found' || view.state === 'expired') {
    return (
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">
          {view.state === 'expired' ? c.expiredTitle : c.notFoundTitle}
        </h1>
        <p className="text-gray-600 dark:text-gray-400 mb-6">{view.state === 'expired' ? c.expiredBody : c.notFoundBody}</p>
        <Link href="/contact" className="text-purple-700 dark:text-purple-400 font-medium underline">{c.writeAgain}</Link>
      </div>
    );
  }

  if (view.state === 'confirmed') {
    return (
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">{c.confirmedTitle}</h1>
        <ul className="space-y-2 mb-6">
          {view.letters.map((l, i) => (
            <li key={i} className="text-gray-700 dark:text-gray-300">
              {l.officialName ? <span className="font-medium">{l.officialName}. </span> : null}
              {outcomeLine(l.outcome, view.lang)}
            </li>
          ))}
        </ul>
        <p className="text-sm text-gray-600 dark:text-gray-400">{c.signInNote}</p>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">{c.readyTitle}</h1>
      <p className="text-gray-600 dark:text-gray-400 mb-2">{c.readyBody}</p>
      {names.length > 0 && (
        <ul className="list-disc pl-5 mb-6 text-gray-700 dark:text-gray-300">
          {names.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      <button
        type="button"
        onClick={confirm}
        disabled={busy}
        className="px-5 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors"
      >
        {busy ? c.sending : c.button}
      </button>
      {failed && <p className="mt-4 text-sm text-red-700 dark:text-red-400">{c.failed}</p>}
    </div>
  );
}
