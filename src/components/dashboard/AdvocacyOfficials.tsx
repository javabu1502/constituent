'use client';

import { Fragment, useMemo, useState } from 'react';
import Link from 'next/link';
import { US_STATES } from '@/lib/constants';
import { WHIP_LABELS, WHIP_POSITIONS, WHIP_STYLES } from '@/lib/whip';
import type { OfficialRow } from '@/lib/advocacy-overview';

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

const CHAMBERS = [
  ['us-senate', 'U.S. Senate'],
  ['us-house', 'U.S. House'],
  ['state-senate', 'State Senate'],
  ['state-house', 'State House or Assembly'],
] as const;

/** Which of the four chambers a row belongs to, from the two spellings the data uses. */
export function chamberOf(r: Pick<OfficialRow, 'chamber' | 'level' | 'id'>): (typeof CHAMBERS)[number][0] | null {
  const state = r.level === 'state' || r.id.startsWith('ocd-person/') || r.chamber === 'upper' || r.chamber === 'lower';
  if (r.chamber === 'upper' || (state && r.chamber === 'senate')) return 'state-senate';
  if (r.chamber === 'lower' || (state && r.chamber === 'house')) return 'state-house';
  if (r.chamber === 'senate') return 'us-senate';
  if (r.chamber === 'house') return 'us-house';
  return null;
}

/** D, R or I from "Democratic", "D", "Republican" and the like. */
export function partyLetter(party: string | null): string | null {
  const p = (party ?? '').trim().charAt(0).toUpperCase();
  return p === 'D' || p === 'R' || p === 'I' ? p : null;
}
const PARTY_NAMES: Record<string, string> = { D: 'Democrat', R: 'Republican', I: 'Independent' };

const seat = (r: OfficialRow) => {
  const chamber = CHAMBERS.find(([k]) => k === chamberOf(r))?.[1] ?? null;
  const party = partyLetter(r.party);
  return [party ? PARTY_NAMES[party] : r.party, chamber, r.state].filter(Boolean).join(' · ');
};

const PAGE = 100;

/**
 * The officials table on the Advocacy page. Filters by name, state, chamber,
 * party and position; a row opens to show that official on each campaign.
 */
export function AdvocacyOfficials({ rows, recordHref }: { rows: OfficialRow[]; recordHref: string }) {
  const [q, setQ] = useState('');
  const [state, setState] = useState('');
  const [chamber, setChamber] = useState('');
  const [party, setParty] = useState('');
  const [position, setPosition] = useState('');
  const [everyone, setEveryone] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);

  const hasRoster = rows.some((r) => !r.active);
  const states = useMemo(() => {
    const codes = [...new Set(rows.map((r) => r.state).filter(Boolean) as string[])].sort();
    return codes.map((code) => ({ code, name: US_STATES.find((s) => s.code === code)?.name ?? code }));
  }, [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (!everyone && !r.active) return false;
      if (needle && !r.name.toLowerCase().includes(needle)) return false;
      if (state && r.state !== state) return false;
      if (chamber && chamberOf(r) !== chamber) return false;
      if (party && partyLetter(r.party) !== party) return false;
      if (position === 'none') return r.position === null;
      if (position && r.position !== position) return false;
      return true;
    });
  }, [rows, q, state, chamber, party, position, everyone]);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Any change to a filter starts the list from the top again.
  const filter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setLimit(PAGE); };

  const field = 'rounded-lg border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white';
  const total = rows.filter((r) => everyone || r.active).length;

  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 mb-3">
        <input
          value={q}
          onChange={(e) => filter(setQ)(e.target.value)}
          placeholder="Find an official by name"
          aria-label="Find an official by name"
          className={`${field} col-span-2 lg:col-span-1`}
        />
        <select value={state} onChange={(e) => filter(setState)(e.target.value)} aria-label="State" className={field}>
          <option value="">Any state</option>
          {states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
        <select value={chamber} onChange={(e) => filter(setChamber)(e.target.value)} aria-label="Chamber" className={field}>
          <option value="">Any chamber</option>
          {CHAMBERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select value={party} onChange={(e) => filter(setParty)(e.target.value)} aria-label="Party" className={field}>
          <option value="">Any party</option>
          <option value="D">Democrats</option>
          <option value="R">Republicans</option>
          <option value="I">Independents</option>
        </select>
        <select value={position} onChange={(e) => filter(setPosition)(e.target.value)} aria-label="Position" className={field}>
          <option value="">Any position</option>
          {WHIP_POSITIONS.map((p) => <option key={p} value={p}>{WHIP_LABELS[p]}</option>)}
          <option value="none">Not counted yet</option>
        </select>
      </div>
      {hasRoster && (
        <label className="flex items-center gap-2 mb-3 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
          <input type="checkbox" checked={everyone} onChange={(e) => filter(setEveryone)(e.target.checked)} />
          Include legislators nobody has written, counted or met yet
        </label>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-2" role="status">
        Showing {Math.min(limit, shown.length).toLocaleString()} of {shown.length.toLocaleString()}
        {shown.length !== total ? ` that match, out of ${total.toLocaleString()} officials` : ' officials'}.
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
            {shown.slice(0, limit).map((r) => {
              const isOpen = open.has(r.id);
              const href = `${recordHref}?id=${encodeURIComponent(r.id)}`;
              return (
                <Fragment key={r.id}>
                  <tr>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggle(r.id)}
                        aria-expanded={isOpen}
                        className="flex items-start gap-2 text-left"
                      >
                        <span aria-hidden="true" className={`mt-0.5 text-gray-400 transition-transform ${isOpen ? 'rotate-90' : ''}`}>&#9656;</span>
                        <span>
                          <span className="font-medium text-gray-900 dark:text-white hover:underline">{r.name}</span>
                          {seat(r) && <span className="block text-xs text-gray-500 dark:text-gray-400">{seat(r)}</span>}
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-2.5">
                      {r.position ? (
                        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${WHIP_STYLES[r.position]}`}>
                          {WHIP_LABELS[r.position]}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-400 dark:text-gray-500 whitespace-nowrap">Not counted yet</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-gray-900 dark:text-white">{r.letters.toLocaleString()}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-gray-700 dark:text-gray-300">{r.people.toLocaleString()}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-gray-700 dark:text-gray-300">{r.meetings.toLocaleString()}</td>
                    <td className="px-4 py-2.5 text-right text-gray-600 dark:text-gray-400 whitespace-nowrap">{fmt(r.lastContact)}</td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-gray-50 dark:bg-gray-900/40">
                      <td colSpan={6} className="px-4 py-3 pl-10">
                        {r.campaigns.length === 0 ? (
                          <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">Nothing recorded for this official yet.</p>
                        ) : (
                          <ul className="space-y-1.5 mb-2">
                            {r.campaigns.map((c) => (
                              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                                <Link href={`/campaign/${c.slug}/analytics`} className="text-gray-900 dark:text-white hover:underline">{c.title}</Link>
                                {c.position && (
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${WHIP_STYLES[c.position]}`}>{WHIP_LABELS[c.position]}</span>
                                )}
                                <span className="text-xs text-gray-500 dark:text-gray-400">
                                  {c.letters.toLocaleString()} {c.letters === 1 ? 'letter' : 'letters'}
                                  {c.meetings > 0 ? ` · ${c.meetings} ${c.meetings === 1 ? 'meeting' : 'meetings'}` : ''}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <Link href={href} className="text-sm font-medium text-purple-700 dark:text-purple-300 hover:underline">
                          Open full record
                        </Link>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {shown.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">No officials match.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {shown.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + PAGE)}
          className="mt-3 px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
        >
          Show {Math.min(PAGE, shown.length - limit)} more
        </button>
      )}
    </div>
  );
}
