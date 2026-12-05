'use client';

import { deliveryStatusLabel, deliveryStatusInfo, deliveryOutcomeBarClass, deliveryMethodLabel } from '@/lib/delivery-status';
import { CampaignNotLaunched } from '@/components/campaign/CampaignNotLaunched';
import { useMemo, useState, type ReactNode } from 'react';
import { STORY_USAGE_OPTIONS } from '@/lib/story-usage';
import { US_STATES } from '@/lib/constants';
import { CollapsibleSection } from '@/components/ui/CollapsibleSection';
import { StoryUseLog, type StoryUse } from './StoryUseLog';

interface OfficialContacted {
  name: string;
  party: string | null;
  level: string | null;
  chamber: string | null;
  count: number;
}

interface RecentAction {
  name: string;
  city: string | null;
  state: string | null;
  messages_sent: number;
  created_at: string;
}

interface AdvocacyAnalytics {
  kind: 'advocacy';
  total_actions: number;
  total_messages: number;
  states_represented: string[];
  daily_counts: Record<string, number>;
  this_week: number;
  prev_week: number;
  delivery_breakdown: Record<string, number>;
  status_breakdown: Record<string, number>;
  party_split: Record<string, number>;
  top_states: Array<{ state: string; count: number }>;
  top_cities: Array<{ city: string; state: string | null; count: number }>;
  /** Every official with at least one letter. `officials_contacted` is the longest-first list shown. */
  officials_total: number;
  /** What is not a letter, for the line under the status bars. */
  letters_note: { calls: number; copied_or_form: number; failed: number };
  officials_contacted: OfficialContacted[];
  recent_actions: RecentAction[];
  cities_count: number;
  avg_messages_per_action: number;
  stance_split?: { support: number; oppose: number };
  campaign_slug?: string;
  messages?: Array<{
    created_at: string;
    name: string | null;
    city: string | null;
    state: string | null;
    official: string | null;
    party: string | null;
    method: string | null;
    status: string | null;
    /** Message id, used to ask for the letter. */
    id?: string;
    /** The sender chose to share this letter with the organization. */
    shared?: boolean;
    /** English rendering when the story was written in Spanish. */
    body_en?: string | null;
    language?: string;
  }>;
}

interface StoryListItem {
  id: string;
  created_at: string;
  attribution_level: 'named' | 'first_name_only' | 'anonymous';
  display_name: string; // "Anonymous" for anonymous rows
  city: string | null;
  state: string | null;
  email: string | null;
  title: string | null;
  body: string;
  /** English rendering when the story was written in Spanish. */
  body_en?: string | null;
  /** For the organization, written with the storyteller and edited by them. */
  summary?: string | null;
  pull_quote?: string | null;
  language?: string;
  granted_uses: string[]; // human-readable labels
  granted_use_values: string[]; // raw values, for filtering
  officials: string[]; // names of officials representing this storyteller
  revoked: boolean;
  edited_at: string | null;
  uses: StoryUse[];
}

interface StoryOfficial {
  name: string;
  title: string | null;
  party: string | null;
  state: string | null;
  level: string; // 'federal' | 'state' | 'local'
  story_count: number;
  inferred: boolean; // true = senators inferred from state, not matched from address
}

interface StoryAnalytics {
  kind: 'storytelling';
  total_stories: number;
  subjects: Array<{ title: string; created_at: string }>;
  stories: StoryListItem[];
  officials: StoryOfficial[];
  campaign_slug: string;
}

interface CampaignAnalyticsProps {
  analytics: AdvocacyAnalytics | StoryAnalytics;
  campaignName: string;
  /** AI-themed insights panel, injected by the analytics page (owner-only). */
  insightsPanel?: ReactNode;
  /** Parent campaigns render the whip board, which already lists every
   * legislator with message counts — hide the redundant officials panel. */
  hideOfficialsPanel?: boolean;
  /** Public read-only demo: CSV exports are owner-only, so hide their buttons. */
  isDemo?: boolean;
}

function attributionBadge(level: StoryListItem['attribution_level']): string {
  if (level === 'anonymous') return 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300';
  if (level === 'first_name_only') return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300';
  return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300';
}

function partyBadgeClass(party: string | null): string {
  const p = (party || '').toLowerCase();
  if (p.startsWith('d')) return 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300';
  if (p.startsWith('r')) return 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300';
  return 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300';
}

/** Normalize "NV" / "Nevada" (any case) to a display code like "NV". */
function stateCode(raw: string | null): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  const match = US_STATES.find((s) => s.name.toLowerCase() === t.toLowerCase());
  return match?.code ?? t;
}

const PRESS_USE = 'shared_with_media';
const CONTACT_USE = 'contact_me_followup';

/** Shared 30-day bar chart — used by both campaign types and the public /trends page. */
export function DailyBarChart({ counts, unit, days = 30 }: { counts: Record<string, number>; unit: string; days?: number }) {
  const today = new Date();
  const dates: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    dates.push(d.toISOString().split('T')[0]);
  }
  const values = dates.map((date) => counts[date] || 0);
  const max = Math.max(...values, 1);
  const total = values.reduce((a, b) => a + b, 0);

  return (
    <div>
      <div className="flex items-end gap-[2px] h-40">
        {dates.map((date, i) => {
          const count = values[i];
          const heightPct = (count / max) * 100;
          const formattedDate = new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          });
          return (
            <div key={date} className="flex-1 flex flex-col items-center justify-end h-full group relative">
              <div
                className="w-full bg-purple-500 dark:bg-purple-400 rounded-t-sm transition-all hover:bg-purple-600 dark:hover:bg-purple-300"
                style={{
                  height: count > 0 ? `${Math.max(heightPct, 4)}%` : '0%',
                  minHeight: count > 0 ? '2px' : '0px',
                }}
              />
              <div className="absolute bottom-full mb-2 hidden group-hover:block z-10">
                <div className="bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 text-xs rounded-lg px-2 py-1 whitespace-nowrap shadow-lg">
                  {formattedDate}: {count} {unit}{count !== 1 ? 's' : ''}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-between mt-2 text-xs text-gray-400 dark:text-gray-500">
        <span>
          {new Date(dates[0] + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
        </span>
        <span className="text-gray-500 dark:text-gray-400">{total} in the last 30 days</span>
        <span>
          {new Date(dates[dates.length - 1] + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
        </span>
      </div>
    </div>
  );
}

function photoRequestMailto(story: StoryListItem, campaignName: string): string {
  const firstName = story.display_name.split(/\s+/)[0] || 'there';
  const subject = `A photo to go with your story: ${campaignName}`;
  const body =
    `Hi ${firstName},\n\n` +
    `Thank you again for sharing your story with the "${campaignName}" campaign. ` +
    `Stories with a photo get more attention from decision-makers and the press.\n\n` +
    `If you're comfortable, could you reply with a photo of yourself (or one that fits your story)? ` +
    `We'll only use it the ways you've already approved, and you can say no or change your mind at any time.\n\n` +
    `Thank you.`;
  return `mailto:${story.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function StorytellingAnalytics({ analytics, campaignName, insightsPanel, isDemo = false }: { analytics: StoryAnalytics; campaignName: string; insightsPanel?: ReactNode; isDemo?: boolean }) {
  const [q, setQ] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [attributionFilter, setAttributionFilter] = useState('');
  const [useFilter, setUseFilter] = useState('');
  const [officialFilter, setOfficialFilter] = useState('');
  // "Reachable" stat expands into the actual contact list, so getting an
  // email address never requires the CSV export.
  const [showReachable, setShowReachable] = useState(false);
  const [copiedEmails, setCopiedEmails] = useState(false);

  const active = useMemo(() => analytics.stories.filter((s) => !s.revoked), [analytics.stories]);

  // Filter options derived from the data itself.
  const stateOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of active) {
      const code = stateCode(s.state);
      if (code) set.add(code);
    }
    return Array.from(set).sort();
  }, [active]);

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of active) {
      if (s.city?.trim()) set.add(s.city.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [active]);

  const usedUseValues = useMemo(() => {
    const set = new Set<string>();
    for (const s of active) for (const u of s.granted_use_values) set.add(u);
    return set;
  }, [active]);

  const anyFilter = !!(q.trim() || stateFilter || cityFilter || attributionFilter || useFilter || officialFilter);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return analytics.stories.filter((s) => {
      // Revoked stories carry no content/identity; keep them visible (as flags)
      // only when no filters are active.
      if (s.revoked) return !anyFilter;
      if (stateFilter && stateCode(s.state) !== stateFilter) return false;
      if (cityFilter && (s.city?.trim().toLowerCase() ?? '') !== cityFilter.toLowerCase()) return false;
      if (attributionFilter && s.attribution_level !== attributionFilter) return false;
      if (useFilter && !s.granted_use_values.includes(useFilter)) return false;
      if (officialFilter && !s.officials.includes(officialFilter)) return false;
      if (needle) {
        const haystack = [s.display_name, s.title ?? '', s.body, s.body_en ?? '', s.summary ?? '', s.pull_quote ?? '', s.city ?? '', s.state ?? '', s.email ?? '', ...s.officials]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [analytics.stories, q, stateFilter, cityFilter, attributionFilter, useFilter, officialFilter, anyFilter]);

  const clearFilters = () => {
    setQ('');
    setStateFilter('');
    setCityFilter('');
    setAttributionFilter('');
    setUseFilter('');
    setOfficialFilter('');
  };

  // Reach + consent stats.
  const pressReady = active.filter((s) => s.granted_use_values.includes(PRESS_USE)).length;
  const contactable = active.filter((s) => !!s.email).length;

  // Use over time (stories per day).
  const dailyCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of active) {
      const date = new Date(s.created_at).toISOString().split('T')[0];
      counts[date] = (counts[date] || 0) + 1;
    }
    return counts;
  }, [active]);

  // Filter-aware CSV export.
  const exportHref = useMemo(() => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (stateFilter) params.set('state', stateFilter);
    if (cityFilter) params.set('city', cityFilter);
    if (attributionFilter) params.set('attribution', attributionFilter);
    if (useFilter) params.set('use', useFilter);
    if (officialFilter) params.set('official', officialFilter);
    const qs = params.toString();
    return `/api/campaigns/${analytics.campaign_slug}/stories/export${qs ? `?${qs}` : ''}`;
  }, [analytics.campaign_slug, q, stateFilter, cityFilter, attributionFilter, useFilter, officialFilter]);

  const selectClass =
    'px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-600';

  // Same reasoning as the advocacy side: a page of zeros answers nothing.
  // The check sits after the hooks above so their order never changes.
  if (analytics.total_stories === 0) {
    return <CampaignNotLaunched slug={analytics.campaign_slug} isStory />;
  }

  return (
    <div className="space-y-6">
      {/* Use / impact / reach at a glance */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <p className="text-sm text-gray-500 dark:text-gray-400">Stories shared</p>
          <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{analytics.total_stories.toLocaleString()}</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Including anonymous</p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <p className="text-sm text-gray-500 dark:text-gray-400">States stories came from</p>
          <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{stateOptions.length}</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {cityOptions.length} cit{cityOptions.length === 1 ? 'y' : 'ies'}
          </p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <p className="text-sm text-gray-500 dark:text-gray-400">Can be shared with the press</p>
          <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{pressReady}</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">The storyteller allowed this</p>
        </div>
        <button
          type="button"
          onClick={() => { if (!isDemo) setShowReachable((v) => !v); }}
          disabled={contactable === 0}
          className={`bg-surface dark:bg-gray-800 rounded-xl border p-5 text-left transition-colors ${
            showReachable
              ? 'border-purple-500'
              : 'border-rule dark:border-gray-700'
          } ${contactable > 0 ? 'hover:border-purple-400 dark:hover:border-purple-500 cursor-pointer' : ''}`}
        >
          <p className="text-sm text-gray-500 dark:text-gray-400">Agreed to be contacted</p>
          <p className="text-3xl font-bold text-gray-900 dark:text-white mt-1">{contactable}</p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {/* The demo is readable by anyone with no sign-in, so it never
                offers contact details, even seeded ones. */}
            {isDemo
              ? 'Agreed to follow-up contact'
              : contactable > 0
                ? (showReachable ? 'Hide their email addresses' : 'Show their email addresses')
                : 'Agreed to follow-up contact'}
          </p>
        </button>
      </div>

      {/* The reachable list: who agreed to follow-up, with one-click emails.
          Never on the demo, which has no sign-in in front of it. */}
      {showReachable && contactable > 0 && !isDemo && (
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">Storytellers who agreed to be contacted</h3>
            <button
              type="button"
              onClick={async () => {
                const emails = active.filter((s) => !!s.email).map((s) => s.email as string);
                try {
                  await navigator.clipboard.writeText([...new Set(emails)].join(', '));
                  setCopiedEmails(true);
                  setTimeout(() => setCopiedEmails(false), 2000);
                } catch {
                  // clipboard unavailable; the addresses are visible below
                }
              }}
              className="px-3 py-1.5 text-sm font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg transition-colors"
            >
              {copiedEmails ? 'Copied' : 'Copy all emails'}
            </button>
          </div>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {active.filter((s) => !!s.email).map((s) => (
              <li key={s.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-gray-900 dark:text-white">
                  {s.display_name}
                  {(s.city || s.state) && (
                    <span className="text-xs text-gray-500 dark:text-gray-400"> · {[s.city, s.state].filter(Boolean).join(', ')}</span>
                  )}
                </span>
                <a href={`mailto:${s.email}`} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
                  {s.email}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* The middle sections collapse so the stories are one scroll away —
          reading stories is the page's main job. */}
      {insightsPanel && (
        <CollapsibleSection title="Summary of what people wrote" defaultOpen={false}>
          {insightsPanel}
        </CollapsibleSection>
      )}

      <CollapsibleSection title="Stories Over Time" defaultOpen={false}>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <DailyBarChart counts={dailyCounts} unit="story" />
        </div>
      </CollapsibleSection>

      {analytics.officials.length > 0 && (
        <CollapsibleSection title="Stories by official" badge={`${analytics.officials.length}`} defaultOpen={false}>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            The officials who represent your storytellers, with the number of stories from people they represent. Where we only know a storyteller&rsquo;s state, we list that state&rsquo;s two U.S. Senators.
          </p>
          {(['federal', 'state', 'local'] as const).map((lvl) => {
            const group = analytics.officials.filter((o) => o.level === lvl).slice(0, 20);
            if (group.length === 0) return null;
            return (
              <div key={lvl} className="mb-4 last:mb-0">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
                  {lvl === 'federal' ? 'Federal' : lvl === 'state' ? 'State' : 'Local'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {group.map((o) => {
                    const selected = officialFilter === o.name;
                    return (
                      <button
                        key={`${o.name}|${o.state ?? ''}`}
                        onClick={() => setOfficialFilter(selected ? '' : o.name)}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left transition-colors ${
                          selected
                            ? 'border-purple-600 bg-purple-50 dark:bg-purple-900/30 dark:border-purple-400'
                            : 'border-rule dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/50'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-gray-900 dark:text-white truncate">{o.name}</span>
                          <span className="block text-xs text-gray-500 dark:text-gray-400 truncate">
                            {[o.title, stateCode(o.state)].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {o.party && (
                            <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded-full ${partyBadgeClass(o.party)}`}>
                              {o.party.charAt(0).toUpperCase()}
                            </span>
                          )}
                          {o.inferred && (
                            <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                              state match
                            </span>
                          )}
                          <span className="text-sm font-bold text-purple-600 dark:text-purple-400">{o.story_count}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        </CollapsibleSection>
      )}

      {/* Story browser */}
      <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
        <div className="flex items-start justify-between gap-3 mb-1">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">Stories</h3>
          {analytics.stories.length > 0 && !isDemo && (
            <a
              href={exportHref}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors shrink-0"
            >
              Download these stories (CSV){anyFilter ? ' (filtered)' : ''}
            </a>
          )}
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
          Stories storytellers shared with your campaign. Anonymous stories show no name or contact details.
          A storyteller can change or withdraw their story at any time. A changed story is marked &quot;edited&quot;. A withdrawn story is hidden here and left out of the download.
        </p>

        {analytics.stories.length > 0 && (
          <div className="mb-4 space-y-2">
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search stories, names, places…"
                className={`${selectClass} flex-1 min-w-[200px]`}
              />
              <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className={selectClass} aria-label="Filter by state">
                <option value="">All states</option>
                {stateOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className={selectClass} aria-label="Filter by city">
                <option value="">All cities</option>
                {cityOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select value={attributionFilter} onChange={(e) => setAttributionFilter(e.target.value)} className={selectClass} aria-label="Filter by attribution">
                <option value="">Any name choice</option>
                <option value="named">Named</option>
                <option value="first_name_only">First name only</option>
                <option value="anonymous">Anonymous</option>
              </select>
              <select value={useFilter} onChange={(e) => setUseFilter(e.target.value)} className={selectClass} aria-label="Filter by permitted use">
                <option value="">Any permission</option>
                {STORY_USAGE_OPTIONS.filter((o) => usedUseValues.has(o.value)).map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                onClick={() => setUseFilter(useFilter === PRESS_USE ? '' : PRESS_USE)}
                className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                  useFilter === PRESS_USE
                    ? 'bg-purple-600 text-white'
                    : 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 hover:bg-purple-200 dark:hover:bg-purple-900/50'
                }`}
              >
                Can be shared with the press
              </button>
              <button
                onClick={() => setUseFilter(useFilter === CONTACT_USE ? '' : CONTACT_USE)}
                className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                  useFilter === CONTACT_USE
                    ? 'bg-purple-600 text-white'
                    : 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 hover:bg-purple-200 dark:hover:bg-purple-900/50'
                }`}
              >
                Agreed to be contacted
              </button>
              <span className="text-gray-500 dark:text-gray-400 ml-auto">
                {filtered.length} of {analytics.stories.length} stor{analytics.stories.length === 1 ? 'y' : 'ies'}
                {officialFilter ? ` · constituents of ${officialFilter}` : ''}
              </span>
              {anyFilter && (
                <button onClick={clearFilters} className="text-purple-600 dark:text-purple-400 hover:underline font-medium">
                  Clear filters
                </button>
              )}
            </div>
          </div>
        )}

        {analytics.stories.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No stories yet.</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No stories match these filters.{' '}
            <button onClick={clearFilters} className="text-purple-600 dark:text-purple-400 hover:underline">Clear filters</button>
          </p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {filtered.map((s) => (
              <li key={s.id} className={`py-3 ${s.revoked ? 'opacity-70' : ''}`}>
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className="text-sm font-medium text-gray-900 dark:text-white">{s.display_name}</span>
                  <span className={`px-2 py-0.5 text-[10px] font-medium rounded-full ${attributionBadge(s.attribution_level)}`}>
                    {s.attribution_level.replace('_', ' ')}
                  </span>
                  {s.revoked && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300">
                      revoked
                    </span>
                  )}
                  {!s.revoked && s.edited_at && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                      edited {new Date(s.edited_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                  )}
                  <span className="text-xs text-gray-400 dark:text-gray-500 ml-auto">
                    {new Date(s.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>
                {s.revoked ? (
                  <p className="text-xs text-red-600 dark:text-red-400 italic">
                    The storyteller withdrew this story. Do not use it.
                  </p>
                ) : (
                  <>
                    {/* Contact + location, shown only when the storyteller shared them */}
                    {(s.city || s.state || s.email) && (
                      <div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-xs text-gray-500 dark:text-gray-400 mb-1">
                        {(s.city || s.state) && <span>{[s.city, s.state].filter(Boolean).join(', ')}</span>}
                        {s.email && <span><a href={`mailto:${s.email}`} className="text-purple-600 dark:text-purple-400 hover:underline">{s.email}</a></span>}
                      </div>
                    )}
                    {s.officials.length > 0 && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                        Represented by:{' '}
                        {s.officials.map((name, i) => (
                          <button
                            key={name}
                            onClick={() => setOfficialFilter(officialFilter === name ? '' : name)}
                            className="text-purple-600 dark:text-purple-400 hover:underline"
                          >
                            {name}{i < s.officials.length - 1 ? ', ' : ''}
                          </button>
                        ))}
                      </p>
                    )}
                    {s.title && <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{s.title}</p>}
                    {s.summary && <p className="text-sm text-gray-700 dark:text-gray-200 mt-0.5"><span className="font-medium">Summary:</span> {s.summary}</p>}
                    {s.pull_quote && <p className="text-sm text-gray-700 dark:text-gray-200 mt-0.5"><span className="font-medium">Quote:</span> &ldquo;{s.pull_quote}&rdquo;</p>}
                    {s.body_en ? (
                      <>
                        <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5 whitespace-pre-line">{s.body_en}</p>
                        <details className="mt-1.5">
                          <summary className="text-xs text-purple-600 dark:text-purple-400 cursor-pointer select-none">
                            Written in Spanish. Read the original
                          </summary>
                          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line border-l-2 border-purple-300 dark:border-purple-700 pl-3">{s.body}</p>
                        </details>
                      </>
                    ) : (
                      <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5 whitespace-pre-line">{s.body}</p>
                    )}
                    {s.granted_uses.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {s.granted_uses.map((u) => (
                          <span key={u} className="px-2 py-0.5 text-[10px] rounded-full bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                            {u}
                          </span>
                        ))}
                      </div>
                    )}
                    <StoryUseLog
                      storyId={s.id}
                      grantedUseValues={s.granted_use_values}
                      hasEmail={Boolean(s.email)}
                      initialUses={s.uses}
                      disabled={isDemo}
                    />
                    {/* Photo request — only for storytellers who agreed to follow-up contact */}
                    {s.email && s.granted_use_values.includes(CONTACT_USE) && (
                      <div className="mt-2">
                        <a
                          href={photoRequestMailto(s, campaignName)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                        >
                          Request a photo
                        </a>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Browse + search the individual messages, and export them (filtered) to CSV.
 * The "dig deeper" companion to the aggregate charts. */
/**
 * Advocate overview — click a name in the message browser to see one
 * person's whole record: every official they wrote, when, and a ready-made
 * shout-out. Recognition is the retention engine for advocacy orgs, so this
 * makes thanking an advocate a ten-second act.
 */
function AdvocateOverview({
  advocate,
  messages,
  onClose,
}: {
  advocate: { name: string; city: string | null };
  messages: NonNullable<AdvocacyAnalytics['messages']>;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const theirs = messages
    .filter((m) => m.name === advocate.name && (m.city ?? null) === advocate.city)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const officials = [...new Set(theirs.map((m) => m.official).filter(Boolean))] as string[];
  const first = theirs[0]?.created_at ? new Date(theirs[0].created_at) : null;
  const last = theirs[theirs.length - 1]?.created_at ? new Date(theirs[theirs.length - 1].created_at) : null;
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const firstName = advocate.name.split(' ')[0];

  const shoutOut = `Thank you to ${firstName}${advocate.city ? ` from ${advocate.city}` : ''}, who has sent ${theirs.length} letter${theirs.length !== 1 ? 's' : ''} to ${officials.length} lawmaker${officials.length !== 1 ? 's' : ''} in this campaign.`;

  return (
    <div className="mb-4 p-4 rounded-xl border-2 border-purple-200 dark:border-purple-800 bg-purple-50/50 dark:bg-purple-900/10">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
            {advocate.name}
            {advocate.city && <span className="font-normal text-gray-500 dark:text-gray-400"> · {advocate.city}</span>}
          </h4>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {theirs.length} letter{theirs.length !== 1 ? 's' : ''} to {officials.length} official{officials.length !== 1 ? 's' : ''}
            {first && last && ` · active ${fmt(first)}${+first !== +last ? ` – ${fmt(last)}` : ''}`}
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-gray-500 dark:text-gray-400 hover:underline shrink-0">
          Close
        </button>
      </div>
      <ul className="space-y-1 mb-3">
        {theirs.map((m, i) => (
          <li key={i} className="text-xs text-gray-600 dark:text-gray-400">
            <span className="text-gray-400 dark:text-gray-500 mr-1.5">{m.created_at ? fmt(new Date(m.created_at)) : ''}</span>
            wrote {m.official || 'an official'}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(shoutOut);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
        className="text-xs font-medium px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white transition-colors"
      >
        {copied ? 'Copied' : 'Copy a thank-you note'}
      </button>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">Ask the person before you post their name.</p>
    </div>
  );
}

function ReadLetter({ slug, messageId }: { slug: string; messageId: string }) {
  const [state, setState] = useState<'closed' | 'loading' | 'open' | 'failed'>('closed');
  const [text, setText] = useState('');
  const open = async () => {
    if (text) { setState('open'); return; }
    setState('loading');
    try {
      const res = await fetch(`/api/campaigns/${slug}/participants?letter=${encodeURIComponent(messageId)}`);
      const data = res.ok ? await res.json() : null;
      if (typeof data?.letter === 'string' && data.letter) { setText(data.letter); setState('open'); }
      else setState('failed');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => (state === 'open' ? setState('closed') : open())}
        className="text-sm font-medium text-purple-700 dark:text-purple-300 hover:underline"
      >
        {state === 'open' ? 'Hide letter' : state === 'loading' ? 'Loading' : 'Read letter'}
      </button>
      {state === 'failed' && <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">We could not load this letter.</p>}
      {state === 'open' && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-800 dark:text-gray-200">{text}</p>}
    </div>
  );
}

function MessageBrowser({ messages, slug, isDemo = false }: { messages: NonNullable<AdvocacyAnalytics['messages']>; slug: string; isDemo?: boolean }) {
  const [q, setQ] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [officialFilter, setOfficialFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [advocate, setAdvocate] = useState<{ name: string; city: string | null } | null>(null);

  const uniq = (vals: Array<string | null>) => [...new Set(vals.filter((v): v is string => !!v))].sort();
  const states = useMemo(() => uniq(messages.map((m) => m.state)), [messages]);
  const officials = useMemo(() => uniq(messages.map((m) => m.official)), [messages]);
  const statuses = useMemo(() => uniq(messages.map((m) => m.status)), [messages]);

  const filtered = useMemo(
    () =>
      messages.filter((m) => {
        if (stateFilter && m.state !== stateFilter) return false;
        if (officialFilter && m.official !== officialFilter) return false;
        if (statusFilter && m.status !== statusFilter) return false;
        if (q.trim()) {
          const hay = `${m.name ?? ''} ${m.city ?? ''} ${m.state ?? ''} ${m.official ?? ''}`.toLowerCase();
          if (!hay.includes(q.trim().toLowerCase())) return false;
        }
        return true;
      }),
    [messages, q, stateFilter, officialFilter, statusFilter],
  );

  const exportHref = useMemo(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (stateFilter) p.set('state', stateFilter);
    if (officialFilter) p.set('official', officialFilter);
    if (statusFilter) p.set('status', statusFilter);
    const qs = p.toString();
    return `/api/campaigns/${slug}/messages/export${qs ? `?${qs}` : ''}`;
  }, [slug, q, stateFilter, officialFilter, statusFilter]);

  const selectClass =
    'px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-600';

  return (
    <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white">Letters and other activity</h3>
        {!isDemo && (
          <a
            href={exportHref}
            className="shrink-0 text-sm font-medium px-3 py-1.5 rounded-lg border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
          >
            Download this list (CSV)
          </a>
        )}
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
        Who took part, to which official, and what happened. This list also holds calls, copied text, opened office forms and failed deliveries, so it is longer than Letters sent. Open a row to read the letter when the person chose to share it. Showing {filtered.length.toLocaleString()} of {messages.length.toLocaleString()} rows.
      </p>
      <div className="flex flex-wrap gap-2 mb-4">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search names, cities, officials…"
          className="flex-1 min-w-[12rem] px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400"
        />
        <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className={selectClass}>
          <option value="">All states</option>
          {states.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select value={officialFilter} onChange={(e) => setOfficialFilter(e.target.value)} className={selectClass}>
          <option value="">All officials</option>
          {officials.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectClass}>
          <option value="">All statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      {advocate && <AdvocateOverview advocate={advocate} messages={messages} onClose={() => setAdvocate(null)} />}

      <div className="max-h-[34rem] overflow-y-auto space-y-2">
        {filtered.slice(0, 300).map((m, i) => (
          <details key={i} className="group border border-rule dark:border-gray-700 rounded-lg p-3">
            <summary className="cursor-pointer list-none flex items-center justify-between gap-2">
              <span className="text-sm text-gray-900 dark:text-white">
                {m.name ? (
                  <button
                    type="button"
                    onClick={(e) => { e.preventDefault(); setAdvocate({ name: m.name!, city: m.city ?? null }); }}
                    className="font-medium text-purple-700 dark:text-purple-300 hover:underline"
                    title="See everything this person sent"
                  >
                    {m.name}
                  </button>
                ) : (
                  <span className="font-medium">Name not given</span>
                )}
                {(m.city || m.state) && <span className="text-gray-500 dark:text-gray-400"> · {[m.city, m.state].filter(Boolean).join(', ')}</span>}
                {m.official && <span className="text-gray-500 dark:text-gray-400"> → {m.official}</span>}
              </span>
              <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0">
                {m.created_at ? new Date(m.created_at).toLocaleDateString() : ''}
              </span>
            </summary>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              {[m.official && `To ${m.official}`, m.party, m.method && deliveryMethodLabel(m.method), m.status && deliveryStatusLabel(m.status)]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {m.shared && m.id && !isDemo && <ReadLetter slug={slug} messageId={m.id} />}
          </details>
        ))}
        {filtered.length > 300 && (
          <p className="text-xs text-gray-400 dark:text-gray-500 pt-1">Showing the first 300 on screen. The CSV export includes all {filtered.length.toLocaleString()}.</p>
        )}
      </div>
    </div>
  );
}

export function CampaignAnalytics({ analytics, campaignName, insightsPanel, hideOfficialsPanel, isDemo = false }: CampaignAnalyticsProps) {
  if (analytics.kind === 'storytelling') {
    return <StorytellingAnalytics analytics={analytics} campaignName={campaignName} insightsPanel={insightsPanel} isDemo={isDemo} />;
  }

  // A dashboard of zeros answers nothing. Before anyone has acted the only
  // question is how people get here, so that is the whole page.
  if (analytics.total_actions === 0) {
    // Without a slug there is no link to show, so fall through to the
    // ordinary view rather than render a panel with an empty address.
    if (analytics.campaign_slug) {
      return <CampaignNotLaunched slug={analytics.campaign_slug} />;
    }
  }

  const maxTopState = analytics.top_states.length > 0 ? analytics.top_states[0].count : 1;
  const maxTopCity = analytics.top_cities.length > 0 ? analytics.top_cities[0].count : 1;

  const deliveryEntries = Object.entries(analytics.delivery_breakdown).sort(
    (a, b) => b[1] - a[1]
  );
  const maxDelivery = deliveryEntries.length > 0 ? deliveryEntries[0][1] : 1;

  const statusEntries = Object.entries(analytics.status_breakdown).sort((a, b) => b[1] - a[1]);
  const maxStatus = statusEntries.length > 0 ? statusEntries[0][1] : 1;

  const maxOfficial = analytics.officials_contacted.length > 0 ? analytics.officials_contacted[0].count : 1;

  // Weekly momentum: this week's actions vs the 7 days before.
  const weekDelta =
    analytics.prev_week > 0
      ? Math.round(((analytics.this_week - analytics.prev_week) / analytics.prev_week) * 100)
      : null;

  const partyEntries = Object.entries(analytics.party_split).sort((a, b) => b[1] - a[1]);
  const partyTotal = partyEntries.reduce((sum, [, n]) => sum + n, 0);

  const formatDeliveryMethod = (method: string): string => deliveryMethodLabel(method);

  // One shared vocabulary with the constituent's dashboard and the report,
  // so a refused message cannot read as a delivered one here.
  const formatStatus = (status: string): string => deliveryStatusLabel(status);

  function chamberLabel(level: string | null, chamber: string | null): string {
    if (level === 'federal') return chamber === 'senate' ? 'U.S. Senate' : chamber === 'house' ? 'U.S. House' : 'Federal';
    if (level === 'state') return chamber === 'upper' ? 'State Senate' : chamber === 'lower' ? 'State House' : 'State';
    return level ? level.charAt(0).toUpperCase() + level.slice(1) : '';
  }

  return (
    <div className="space-y-8">
      {/* Stats cards row — use, impact, reach */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">People who took part</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {analytics.total_actions.toLocaleString()}
          </p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">Letters sent</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {analytics.total_messages.toLocaleString()}
          </p>
          <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
            {analytics.avg_messages_per_action} letters per person on average
          </p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">Took part in the last 7 days</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {analytics.this_week.toLocaleString()}
          </p>
          {weekDelta !== null && (
            <p className={`text-[11px] mt-0.5 font-medium ${weekDelta >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}>
              {weekDelta >= 0 ? '+' : ''}{weekDelta}% compared with the 7 days before
            </p>
          )}
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">Officials written to</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {analytics.officials_total.toLocaleString()}
          </p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">States people took part from</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {analytics.states_represented.length}
          </p>
        </div>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">Cities people took part from</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
            {analytics.cities_count}
          </p>
        </div>
      </div>

      {/* Middle sections collapse so the messages are one scroll away —
          reading what constituents sent is the page's main job. */}
      {insightsPanel && (
        <CollapsibleSection title="Summary of what people wrote" defaultOpen={false}>
          {insightsPanel}
        </CollapsibleSection>
      )}

      {/* Where participants stand, for neutral weigh-ins. A unanimous result
          is still a result: requiring both sides to be non-zero hid it
          entirely, so a campaign where everyone agreed showed nothing. */}
      {analytics.stance_split && analytics.stance_split.support + analytics.stance_split.oppose > 0 && (() => {
        const { support, oppose } = analytics.stance_split;
        const total = support + oppose;
        const supportPct = Math.round((support / total) * 100);
        const opposePct = 100 - supportPct;
        return (
          <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Support and oppose</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
              The position each person chose before writing. {total.toLocaleString()} people chose one.
            </p>
            <div className="flex h-3 w-full overflow-hidden rounded-full">
              <div className="bg-emerald-500" style={{ width: `${supportPct}%` }} />
              <div className="bg-rose-500" style={{ width: `${opposePct}%` }} />
            </div>
            <div className="mt-3 flex items-center justify-between text-sm">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
                <span className="font-semibold text-gray-900 dark:text-white">Support</span>
                <span className="text-gray-500 dark:text-gray-400">{support.toLocaleString()} ({supportPct}%)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-gray-500 dark:text-gray-400">{oppose.toLocaleString()} ({opposePct}%)</span>
                <span className="font-semibold text-gray-900 dark:text-white">Oppose</span>
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-500" />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Daily activity chart */}
      <CollapsibleSection title="People taking part each day (last 30 days)" defaultOpen={false}>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <DailyBarChart counts={analytics.daily_counts} unit="participant" />
        </div>
      </CollapsibleSection>

      {/* Officials contacted — where this campaign's pressure is landing.
          Hidden on parents: the whip board is the one legislators section. */}
      {!hideOfficialsPanel && analytics.officials_contacted.length > 0 && (
        <CollapsibleSection title="Officials written to" badge={`${analytics.officials_total}`} defaultOpen={false}>
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
            The officials your supporters wrote to, with the number of letters addressed to each.
            {analytics.officials_total > analytics.officials_contacted.length
              ? ` Showing the ${analytics.officials_contacted.length} with the most letters.`
              : ''}
          </p>
          {partyTotal > 0 && partyEntries.length > 1 && (
            <div className="mb-4">
              <div className="flex w-full h-2.5 rounded-full overflow-hidden">
                {partyEntries.map(([party, n]) => (
                  <div
                    key={party}
                    className={
                      party.toLowerCase().startsWith('d')
                        ? 'bg-blue-500'
                        : party.toLowerCase().startsWith('r')
                          ? 'bg-red-500'
                          : 'bg-gray-400'
                    }
                    style={{ width: `${(n / partyTotal) * 100}%` }}
                  />
                ))}
              </div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                {partyEntries
                  .map(([party, n]) => `${Math.round((n / partyTotal) * 100)}% ${party}`)
                  .join(' · ')}
              </p>
            </div>
          )}
          <div className="space-y-3">
            {analytics.officials_contacted.map(({ name, party, level, chamber, count }) => (
              <div key={name}>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="flex items-center gap-2 min-w-0 font-medium text-gray-700 dark:text-gray-300">
                    <span className="truncate">{name}</span>
                    {party && (
                      <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded-full shrink-0 ${partyBadgeClass(party)}`}>
                        {party}
                      </span>
                    )}
                    {chamberLabel(level, chamber) && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 shrink-0">
                        {chamberLabel(level, chamber)}
                      </span>
                    )}
                  </span>
                  <span className="text-gray-500 dark:text-gray-400 shrink-0 ml-2">
                    {count} letter{count !== 1 ? 's' : ''}
                  </span>
                </div>
                <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2">
                  <div
                    className="h-2 rounded-full bg-purple-500 dark:bg-purple-400 transition-all"
                    style={{ width: `${(count / maxOfficial) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
        </CollapsibleSection>
      )}

      {/* Outcomes and Delivery methods side by side */}
      <CollapsibleSection title="What happened to each letter" defaultOpen={false}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Message outcomes — how far each letter got */}
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">Letter status</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            How far each letter got. Letters are those delivered or being delivered by us, and those opened in the person&apos;s own email app.
            {analytics.letters_note.calls > 0 ? ` Calls: ${analytics.letters_note.calls.toLocaleString()}.` : ''}
            {analytics.letters_note.copied_or_form > 0 ? ` Text copied or office form opened: ${analytics.letters_note.copied_or_form.toLocaleString()}.` : ''}
            {analytics.letters_note.failed > 0 ? ` ${analytics.letters_note.failed.toLocaleString()} failed and ${analytics.letters_note.failed === 1 ? 'is' : 'are'} not counted.` : ''}
          </p>
          {statusEntries.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">Nothing to show yet. This fills in after people take part.</p>
          ) : (
            <div className="space-y-3">
              {statusEntries.map(([status, count]) => (
                <div key={status}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-gray-700 dark:text-gray-300">
                      {formatStatus(status)}
                    </span>
                    <span className="text-gray-500 dark:text-gray-400">
                      {count} letter{count !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2">
                    <div
                      className={`h-2 rounded-full transition-all ${deliveryOutcomeBarClass(deliveryStatusInfo(status).outcome)}`}
                      style={{ width: `${(count / maxStatus) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Delivery breakdown */}
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">How letters were sent</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            The way each letter was sent.
          </p>
          {deliveryEntries.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">Nothing to show yet. This fills in after people take part.</p>
          ) : (
            <div className="space-y-3">
              {deliveryEntries.map(([method, count]) => (
                <div key={method}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-gray-700 dark:text-gray-300">
                      {formatDeliveryMethod(method)}
                    </span>
                    <span className="text-gray-500 dark:text-gray-400">
                      {count} letter{count !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2">
                    <div
                      className="h-2 rounded-full bg-blue-500 dark:bg-blue-400 transition-all"
                      style={{ width: `${(count / maxDelivery) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      </CollapsibleSection>

      {/* Top states and Top cities side by side */}
      <CollapsibleSection title="Top States and Cities" defaultOpen={false}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">
            Top States
          </h3>
          {analytics.top_states.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">Nothing to show yet. This fills in after people take part.</p>
          ) : (
            <div className="space-y-3">
              {analytics.top_states.map(({ state, count }) => (
                <div key={state}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-gray-700 dark:text-gray-300">{state}</span>
                    <span className="text-gray-500 dark:text-gray-400">
                      {count} participant{count !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2">
                    <div
                      className="h-2 rounded-full bg-purple-500 dark:bg-purple-400 transition-all"
                      style={{ width: `${(count / maxTopState) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">
            Top Cities
          </h3>
          {analytics.top_cities.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">Nothing to show yet. This fills in after people take part.</p>
          ) : (
            <div className="space-y-3">
              {analytics.top_cities.map(({ city, state, count }) => (
                <div key={`${city}|${state ?? ''}`}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium text-gray-700 dark:text-gray-300">
                      {city}{state ? `, ${state}` : ''}
                    </span>
                    <span className="text-gray-500 dark:text-gray-400">
                      {count} participant{count !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-2">
                    <div
                      className="h-2 rounded-full bg-purple-500 dark:bg-purple-400 transition-all"
                      style={{ width: `${(count / maxTopCity) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      </CollapsibleSection>

      {/* Message browser + CSV export — read every letter, dig deeper */}
      {analytics.campaign_slug && analytics.messages && analytics.messages.length > 0 && (
        <MessageBrowser messages={analytics.messages} slug={analytics.campaign_slug} isDemo={isDemo} />
      )}

      {/* Recent activity pulse */}
      {analytics.recent_actions.length > 0 && (
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">Recent Activity</h3>
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {analytics.recent_actions.map((a, i) => (
              <li key={`${a.created_at}-${i}`} className="py-2 flex items-center justify-between gap-3 text-sm">
                <span className="text-gray-700 dark:text-gray-300 min-w-0 truncate">
                  <span className="font-medium">{a.name}</span>
                  {(a.city || a.state) && (
                    <span className="text-gray-500 dark:text-gray-400"> from {[a.city, a.state].filter(Boolean).join(', ')}</span>
                  )}{' '}
                  took part{a.messages_sent > 0 ? `, ${a.messages_sent} letter${a.messages_sent !== 1 ? 's' : ''}` : ''}
                </span>
                <span className="text-xs text-gray-400 dark:text-gray-500 shrink-0">
                  {new Date(a.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
