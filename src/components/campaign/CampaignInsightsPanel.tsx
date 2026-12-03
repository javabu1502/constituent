'use client';

import { useState } from 'react';
import type { CampaignInsights } from '@/lib/insights';

/**
 * "Summary of what people wrote" — AI-themed insights for the campaign owner.
 * Reads a cached snapshot (passed from the server) and lets the owner generate
 * or refresh it on demand (one LLM pass, owner-only route). Neutral themes +
 * de-identified representative quotes; competitors' template tools can't do this.
 */
export function CampaignInsightsPanel({
  slug,
  initial,
  initialStale,
  kind,
  readOnly = false,
}: {
  slug: string;
  initial: CampaignInsights | null;
  initialStale: boolean;
  kind: 'stories' | 'messages';
  readOnly?: boolean;
}) {
  const [insights, setInsights] = useState<CampaignInsights | null>(initial);
  const [stale, setStale] = useState(initialStale);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const noun = kind === 'stories' ? 'stories' : 'letters';

  async function generate() {
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/campaigns/${slug}/insights`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        insights?: CampaignInsights | null;
        reason?: string;
        error?: string;
      };
      if (res.status === 429) {
        // Generation is rate limited, because each press is a model pass.
        setNotice(data.reason ?? 'You have asked for this several times in a row. Wait a minute and try again.');
      } else if (!res.ok) {
        setNotice(data.reason ?? 'Could not generate insights right now. Please try again.');
      } else if (data.insights) {
        setInsights(data.insights);
        setStale(false);
      } else {
        setNotice(data.reason ?? 'There are not enough letters yet to write a summary. Try again when more people have taken part.');
      }
    } catch {
      setNotice('Could not generate insights right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mb-6 p-5 bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h4 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
            Summary of what people wrote
            <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
              AI
            </span>
          </h4>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            Themes from your {noun}, summarized with names removed.
          </p>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={generate}
            disabled={loading}
            className="shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white transition-colors"
          >
            {loading ? 'Writing the summary…' : insights ? 'Update the summary' : 'Write a summary'}
          </button>
        )}
      </div>

      {insights && stale && !loading && !readOnly && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 mb-2">
          The set of {noun} changed since this was generated, or it is more than a day old. Refresh it before quoting from it.
        </p>
      )}

      {notice && <p className="text-sm text-gray-600 dark:text-gray-400">{notice}</p>}

      {!insights && !notice && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {readOnly
            ? 'No summary has been written for this campaign yet.'
            : 'No summary yet. A summary groups what people wrote into topics. It is written by AI, so check it before you share it.'}
        </p>
      )}

      {insights && (
        <div className="space-y-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">{insights.summary}</p>
          <div className="space-y-3">
            {insights.themes.map((t, i) => (
              <div key={i} className="border-l-2 border-purple-300 dark:border-purple-700 pl-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-gray-900 dark:text-white">{t.label}</span>
                  {t.prevalence > 0 && (
                    <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">
                      ~{t.prevalence} of {insights.sourceCount}
                    </span>
                  )}
                </div>
                {t.quote && (
                  <p className="text-sm text-gray-600 dark:text-gray-400 italic mt-0.5">
                    &ldquo;{t.quote}&rdquo;
                    {t.quoteMeta?.anonymous && <span className="not-italic ml-2 px-1.5 py-0.5 text-[10px] rounded bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-200">anonymous</span>}
                    {t.quoteMeta && !t.quoteMeta.reportOk && <span className="not-italic ml-2 text-[10px] text-amber-700 dark:text-amber-300">not cleared for reports</span>}
                  </p>
                )}
                {t.quotes && t.quotes.length > 0 && (
                  <details className="mt-1.5">
                    <summary className="text-xs font-medium text-purple-600 dark:text-purple-400 cursor-pointer select-none">
                      See {t.quotes.length} more direct quote{t.quotes.length !== 1 ? 's' : ''}
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {t.quotes.map((q, qi) => (
                        <li key={qi} className="flex items-start justify-between gap-2 text-sm text-gray-600 dark:text-gray-400 italic bg-gray-50 dark:bg-gray-700/40 rounded-lg px-3 py-2">
                          <span>
                            &ldquo;{q}&rdquo;
                            {t.quotesMeta?.[qi]?.anonymous && <span className="not-italic ml-2 px-1.5 py-0.5 text-[10px] rounded bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-200">anonymous</span>}
                            {t.quotesMeta?.[qi] && !t.quotesMeta[qi].reportOk && <span className="not-italic ml-2 text-[10px] text-amber-700 dark:text-amber-300">not cleared for reports</span>}
                          </span>
                          {/* No copy button on a quote the storyteller did
                              not clear for reports. Labelling it "not cleared
                              for reports" and then offering one click to lift
                              the text out invited exactly the use the label
                              warns against. */}
                          {t.quotesMeta?.[qi]?.reportOk !== false && (
                            <button
                              type="button"
                              onClick={() => navigator.clipboard.writeText(`"${q}"`)}
                              className="shrink-0 not-italic text-[11px] font-medium text-purple-600 dark:text-purple-400 hover:underline"
                              title="Copy quote"
                            >
                              Copy
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            Based on {insights.sourceCount} {noun}. AI-generated summary. Check each quote against the full {noun} before using it, and honor what each storyteller allowed.
          </p>
        </div>
      )}
    </div>
  );
}
