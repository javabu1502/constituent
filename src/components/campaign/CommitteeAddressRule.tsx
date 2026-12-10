'use client';

import { useState } from 'react';
import { COMMITTEE_ADDRESS_RULES, type RecipientsMode } from '@/lib/committee-recipients';

/** The address rule of a committee action, changeable by its organization. */
export function CommitteeAddressRule({
  slug,
  initial,
  readOnly = false,
}: {
  slug: string;
  initial: RecipientsMode;
  readOnly?: boolean;
}) {
  const [mode, setMode] = useState<RecipientsMode>(initial);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  if (readOnly) {
    return <p className="text-sm text-gray-600 dark:text-gray-400">{COMMITTEE_ADDRESS_RULES.find(([v]) => v === mode)?.[1]}.</p>;
  }

  const choose = async (next: RecipientsMode) => {
    const before = mode;
    setMode(next);
    setState('saving');
    try {
      const res = await fetch(`/api/campaigns/${slug}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipients_mode: next }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setState('saved');
    } catch {
      setMode(before);
      setState('failed');
    }
  };

  return (
    <fieldset>
      <legend className="sr-only">When the committee address gets a letter</legend>
      {COMMITTEE_ADDRESS_RULES.map(([value, label]) => (
        <label key={value} className="flex items-start gap-2 py-1 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
          <input
            type="radio"
            name={`recipients-mode-${slug}`}
            value={value}
            checked={mode === value}
            disabled={state === 'saving'}
            onChange={() => void choose(value)}
            className="mt-0.5"
          />
          <span>{label}</span>
        </label>
      ))}
      {state === 'saved' && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Saved.</p>}
      {state === 'failed' && <p className="text-xs text-red-600 dark:text-red-400 mt-1">This could not be saved. Try again.</p>}
    </fieldset>
  );
}
