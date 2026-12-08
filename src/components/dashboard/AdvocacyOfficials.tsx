'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { WHIP_LABELS, WHIP_POSITIONS, WHIP_STYLES } from '@/lib/whip';
import type { OfficialRow } from '@/lib/advocacy-overview';

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

const seat = (r: OfficialRow) => {
  const chamber =
    r.chamber === 'lower' ? 'State House or Assembly'
    : r.chamber === 'upper' ? 'State Senate'
    : r.chamber === 'senate' ? 'U.S. Senate'
    : r.chamber === 'house' ? 'U.S. House'
    : null;
  return [r.party, chamber].filter(Boolean).join(' · ');
};

/** The officials table on the Advocacy page, with a name filter and a position filter. */
export function AdvocacyOfficials({ rows, recordHref }: { rows: OfficialRow[]; recordHref: string }) {
  const [q, setQ] = useState('');
  const [position, setPosition] = useState('');
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (needle && !r.name.toLowerCase().includes(needle)) return false;
      if (position === 'none') return r.position === null;
      if (position && r.position !== position) return false;
      return true;
    });
  }, [rows, q, position]);

  const field = 'rounded-lg border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white';

  return (
    <div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find an official by name"
          aria-label="Find an official by name"
          className={`${field} flex-1`}
        />
        <select value={position} onChange={(e) => setPosition(e.target.value)} aria-label="Position" className={field}>
          <option value="">Any position</option>
          {WHIP_POSITIONS.map((p) => <option key={p} value={p}>{WHIP_LABELS[p]}</option>)}
          <option value="none">Not counted yet</option>
        </select>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
        Showing {shown.length.toLocaleString()} of {rows.length.toLocaleString()} officials.
      </p>
      <div className="overflow-x-auto rounded-xl border border-rule dark:border-gray-700 bg-surface dark:bg-gray-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400 border-b border-rule dark:border-gray-700">
              <th className="px-4 py-2.5 font-semibold">Official</th>
              <th className="px-4 py-2.5 font-semibold">Position</th>
              <th className="px-4 py-2.5 font-semibold text-right">Letters</th>
              <th className="px-4 py-2.5 font-semibold text-right">People</th>
              <th className="px-4 py-2.5 font-semibold text-right">Meetings</th>
              <th className="px-4 py-2.5 font-semibold text-right whitespace-nowrap">Last contact</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5">
                  <Link href={`${recordHref}?id=${encodeURIComponent(r.id)}`} className="font-medium text-gray-900 dark:text-white hover:underline">
                    {r.name}
                  </Link>
                  {seat(r) && <p className="text-xs text-gray-500 dark:text-gray-400">{seat(r)}</p>}
                </td>
                <td className="px-4 py-2.5">
                  {r.position ? (
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${WHIP_STYLES[r.position]}`}>
                      {WHIP_LABELS[r.position]}
                    </span>
                  ) : (
                    <span className="text-xs text-gray-400 dark:text-gray-500">Not counted yet</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-gray-900 dark:text-white">{r.letters.toLocaleString()}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-gray-700 dark:text-gray-300">{r.people.toLocaleString()}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-gray-700 dark:text-gray-300">{r.meetings.toLocaleString()}</td>
                <td className="px-4 py-2.5 text-right text-gray-600 dark:text-gray-400 whitespace-nowrap">{fmt(r.lastContact)}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No officials match.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
