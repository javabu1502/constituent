'use client';

import { useId, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isValidYmd, periodQuery, presetOf, presetPeriod, type PeriodPreset, type ReportPeriod } from '@/lib/report-period';

const inputClass =
  'px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-600';

/**
 * Chooses the period a report covers. The choice lives in the address
 * (`?from=YYYY-MM-DD&to=YYYY-MM-DD`), so the page can be bookmarked and shared.
 * `today` is the Pacific calendar day the server used, so a preset means the
 * same dates here as in the report.
 */
export function ReportPeriodControl({ period, today }: { period: ReportPeriod; today: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const id = useId();
  const [custom, setCustom] = useState(presetOf(period, today) === 'custom');
  const [from, setFrom] = useState(period.from ?? '');
  const [to, setTo] = useState(period.to ?? '');
  const [error, setError] = useState('');
  const selected: PeriodPreset = custom ? 'custom' : presetOf(period, today);

  const go = (p: ReportPeriod) => router.replace(`${pathname}${periodQuery(p)}`);

  const onSelect = (value: string) => {
    setError('');
    if (value === 'custom') { setCustom(true); return; }
    setCustom(false);
    go(presetPeriod(value as Exclude<PeriodPreset, 'custom'>, today));
  };

  const onDates = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    if (!nextFrom || !nextTo) { setError(''); return; }
    if (!isValidYmd(nextFrom) || !isValidYmd(nextTo)) { setError('Enter dates between 2000 and 2100.'); return; }
    if (nextFrom > nextTo) { setError('The first date must come before the last date.'); return; }
    setError('');
    go({ from: nextFrom, to: nextTo });
  };

  return (
    <div className="no-print print:hidden mb-6" role="group" aria-labelledby={`${id}-label`}>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label id={`${id}-label`} htmlFor={`${id}-select`} className="block text-xs text-gray-500 dark:text-gray-400 mb-1">
            Period
          </label>
          <select id={`${id}-select`} value={selected} onChange={(e) => onSelect(e.target.value)} className={inputClass}>
            <option value="all">All time</option>
            <option value="last30">Last 30 days</option>
            <option value="last90">Last 90 days</option>
            <option value="year">This year</option>
            <option value="custom">Custom dates</option>
          </select>
        </div>
        {selected === 'custom' && (
          <>
            <div>
              <label htmlFor={`${id}-from`} className="block text-xs text-gray-500 dark:text-gray-400 mb-1">First day</label>
              <input id={`${id}-from`} type="date" value={from} min="2000-01-01" max="2100-12-31" onChange={(e) => onDates(e.target.value, to)} className={inputClass} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={error ? true : undefined} />
            </div>
            <div>
              <label htmlFor={`${id}-to`} className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Last day</label>
              <input id={`${id}-to`} type="date" value={to} min="2000-01-01" max="2100-12-31" onChange={(e) => onDates(from, e.target.value)} className={inputClass} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={error ? true : undefined} />
            </div>
          </>
        )}
      </div>
      {error && <p id={`${id}-error`} role="alert" className="text-xs text-red-600 dark:text-red-400 mt-1">{error}</p>}
    </div>
  );
}
