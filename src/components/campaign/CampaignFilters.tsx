'use client';

import { useState } from 'react';
import Link from 'next/link';
import { topicFor, topicsPresentIn } from '@/lib/policy-topics';

interface Campaign {
  id: string;
  slug: string;
  headline: string;
  description: string;
  issue_area: string;
  action_count: number;
  created_at: string;
  is_bill_specific?: boolean;
  bill_type?: string | null;
  bill_number?: string | null;
  target_level?: 'federal' | 'state' | 'both' | 'local' | null;
  bill_state?: string | null;
  bill_ref?: string | null;
}

const BILL_TYPE_LABELS: Record<string, string> = {
  hr: 'H.R.', s: 'S.', hres: 'H.Res.', sres: 'S.Res.',
  hjres: 'H.J.Res.', sjres: 'S.J.Res.', hconres: 'H.Con.Res.', sconres: 'S.Con.Res.',
};

const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  DC: 'District of Columbia',
};

function levelTag(c: Campaign): string | null {
  if (c.target_level === 'federal') return 'Federal';
  if (c.target_level === 'state') return c.bill_state ?? 'State';
  if (c.target_level === 'both') return 'Fed + State';
  return null;
}

function billRef(c: Campaign): string | null {
  // Federal bill-specific: rendered from the Congress.gov linkage fields.
  if (c.is_bill_specific && c.bill_type && c.bill_number) {
    return `${BILL_TYPE_LABELS[c.bill_type.toLowerCase()] ?? c.bill_type.toUpperCase()} ${c.bill_number}`;
  }
  // State (or other non-Congress.gov) bills: rendered from the stored ref.
  // Some refs carry a parenthetical ("S. 1318 (House substitute)") that does
  // not belong on a chip, so the chip shows the bill and the page shows the
  // rest.
  if (c.bill_ref) {
    const ref = c.bill_ref.replace(/\s*\([^)]*\)\s*$/, '').trim() || c.bill_ref;
    return c.bill_state ? `${c.bill_state} ${ref}` : ref;
  }
  return null;
}

export function CampaignFilters({ campaigns }: { campaigns: Campaign[] }) {
  // A topic slug, not a raw issue_area. The two are not the same thing:
  // issue_area is whatever the campaign's creator typed.
  const [activeIssue, setActiveIssue] = useState<string | null>(null);
  const [kind, setKind] = useState<'all' | 'legislation' | 'policy'>('all');
  const [level, setLevel] = useState<'all' | 'federal' | 'state'>('all');
  const [stateFilter, setStateFilter] = useState<string | null>(null);
  const [sort, setSort] = useState<'recent' | 'popular'>('recent');

  // Topics, not raw labels. Building the list from the distinct issue_area
  // values gave 30 options for 79 weigh-ins, with healthcare and Health as
  // separate choices and technology split three ways, so picking one hid
  // most of the thing you asked for.
  const issueTopics = topicsPresentIn(campaigns.map((c) => c.issue_area));

  // States that actually have campaigns, for the state dropdown.
  const statesWithCampaigns = Array.from(
    new Set(campaigns.map((c) => c.bill_state).filter((s): s is string => !!s))
  ).sort();

  // Filter: topic + kind + level. Legislation = weigh-ins on a specific bill
  // (Congress or a statehouse); Policy = issue-level questions. Level uses
  // target_level, with 'both' counting at either level; a specific state
  // matches on bill_state.
  const isBill = (c: Campaign) => !!c.is_bill_specific || !!c.bill_ref;
  const filtered = campaigns.filter((c) => {
    if (activeIssue && topicFor(c.issue_area).slug !== activeIssue) return false;
    if (kind === 'legislation' && !isBill(c)) return false;
    if (kind === 'policy' && isBill(c)) return false;
    if (level === 'federal' && !(c.target_level === 'federal' || c.target_level === 'both')) return false;
    if (level === 'state') {
      if (!(c.target_level === 'state' || c.target_level === 'both')) return false;
      if (stateFilter && c.bill_state !== stateFilter) return false;
    }
    return true;
  });

  // Sort
  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'popular') return (b.action_count ?? 0) - (a.action_count ?? 0);
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  return (
    <div>
      {/* Filter bar */}
      <div className="flex flex-row items-center gap-3 mb-6 flex-wrap">
        <div className="flex-1 min-w-[180px]">
          <label htmlFor="topic-filter" className="sr-only">Filter by topic</label>
          <select
            id="topic-filter"
            value={activeIssue ?? ''}
            onChange={(e) => setActiveIssue(e.target.value || null)}
            className="w-full sm:w-auto sm:min-w-[240px] px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-600"
          >
            <option value="">All topics</option>
            {issueTopics.map((t) => (
              <option key={t.slug} value={t.slug}>{t.label}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Filter by level">
          {([['all', 'All'], ['federal', 'Congress'], ['state', 'My state']] as const).map(([val, label]) => (
            <button
              key={val}
              onClick={() => {
                setLevel(val);
                if (val !== 'state') setStateFilter(null);
              }}
              className={`px-3 py-1.5 text-sm font-medium rounded-full transition-colors ${
                level === val
                  ? 'bg-purple-600 text-white'
                  : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {level === 'state' && (
          <div className="shrink-0">
            <label htmlFor="state-filter" className="sr-only">Filter by state</label>
            <select
              id="state-filter"
              value={stateFilter ?? ''}
              onChange={(e) => setStateFilter(e.target.value || null)}
              className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-600"
            >
              <option value="">All states</option>
              {statesWithCampaigns.map((s) => (
                <option key={s} value={s}>{STATE_NAMES[s] ?? s}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Filter by kind">
          {([['all', 'All'], ['legislation', 'A specific bill'], ['policy', 'A general question']] as const).map(([val, label]) => (
            <button
              key={val}
              onClick={() => setKind(val)}
              className={`px-3 py-1.5 text-sm font-medium rounded-full transition-colors ${
                kind === val
                  ? 'bg-purple-600 text-white'
                  : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 text-sm shrink-0">
          <span className="text-gray-400 dark:text-gray-500 mr-1">Sort:</span>
          <button
            onClick={() => setSort('recent')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              sort === 'recent' ? 'bg-gray-200 dark:bg-gray-700 font-medium text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700'
            }`}
          >
            Recent
          </button>
          <button
            onClick={() => setSort('popular')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              sort === 'popular' ? 'bg-gray-200 dark:bg-gray-700 font-medium text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700'
            }`}
          >
            Popular
          </button>
        </div>
      </div>

      {/* Results count */}
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
        {sorted.length} issue{sorted.length !== 1 ? 's' : ''}
        {activeIssue ? ` in ${issueTopics.find((t) => t.slug === activeIssue)?.label ?? activeIssue}` : ''}
      </p>

      {/* Grid */}
      {sorted.length === 0 ? (
        <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-8 text-center">
          <p className="text-gray-600 dark:text-gray-400">No issues match these filters.</p>
          <button
            onClick={() => { setActiveIssue(null); setKind('all'); setLevel('all'); setStateFilter(null); }}
            className="mt-3 text-sm text-purple-600 dark:text-purple-400 hover:underline"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sorted.map((campaign) => (
            <Link
              key={campaign.id}
              href={`/campaign/${campaign.slug}`}
              className="block bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5 hover:shadow-md hover:border-purple-300 dark:hover:border-purple-700 transition-all"
            >
              {/* The chips wrap instead of competing for one row. Squeezed
                  onto a single line they truncated to nonsense: a civil
                  rights card read "ci", and a long bill reference spilled
                  outside its own pill. */}
              <div className="flex items-start justify-between mb-3 gap-2">
                <span className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300 max-w-[11rem] truncate">
                    {topicFor(campaign.issue_area).label}
                  </span>
                  {levelTag(campaign) && (
                    <span className="px-2 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 shrink-0">
                      {levelTag(campaign)}
                    </span>
                  )}
                  {billRef(campaign) && (
                    <span className="px-2 py-1 text-xs font-semibold rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 max-w-[11rem] truncate">
                      {billRef(campaign)}
                    </span>
                  )}
                </span>
                {/* A bold zero on card after card is worse than no number.
                    Only six of the eighty-one issues have been weighed in on,
                    so most of these said 0 and said it loudly. */}
                {(campaign.action_count ?? 0) > 0 && (
                  <div className="shrink-0 flex items-center gap-1 text-gray-500 dark:text-gray-400">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    <span className="text-sm font-bold">{campaign.action_count}</span>
                    <span className="sr-only">people have written</span>
                  </div>
                )}
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1 line-clamp-2">
                {campaign.headline}
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3">
                {campaign.description}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
