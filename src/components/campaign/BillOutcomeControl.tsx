'use client';

import { useState } from 'react';

export const OUTCOMES: { value: string; label: string }[] = [
  { value: '', label: 'Not decided yet' },
  { value: 'passed', label: 'Passed' },
  { value: 'failed', label: 'Failed' },
  { value: 'died_committee', label: 'Died in committee' },
  { value: 'vetoed', label: 'Vetoed' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

/**
 * How one bill ended, for an action that is about a bill of its own. The
 * campaign's own bill keeps its control in the partners panel; this is the
 * same record for the bill an action holds.
 */
export function BillOutcomeControl({
  slug,
  initialOutcome,
  isDemo = false,
  label = 'Bill outcome:',
}: {
  slug: string;
  initialOutcome: string | null;
  isDemo?: boolean;
  label?: string;
}) {
  const [outcome, setOutcome] = useState(initialOutcome ?? '');
  const [failed, setFailed] = useState(false);

  const save = async (value: string) => {
    const before = outcome;
    setOutcome(value);
    setFailed(false);
    try {
      const res = await fetch(`/api/campaigns/${slug}/outcome`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome: value || null }),
      });
      if (!res.ok) throw new Error('save failed');
    } catch {
      setOutcome(before);
      setFailed(true);
    }
  };

  return (
    <label className="flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
      {label}
      {isDemo ? (
        <span className="text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-600 px-2 py-1 text-gray-900 dark:text-white">
          {OUTCOMES.find((o) => o.value === outcome)?.label ?? 'Not decided yet'}
        </span>
      ) : (
        <select
          value={outcome}
          onChange={(e) => void save(e.target.value)}
          className="text-xs rounded-lg border border-gray-300 dark:border-gray-600 px-2 py-1 bg-surface dark:bg-gray-900 text-gray-900 dark:text-white"
        >
          {OUTCOMES.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      )}
      {failed && <span className="text-red-600 dark:text-red-400">Could not save. Try again.</span>}
    </label>
  );
}
