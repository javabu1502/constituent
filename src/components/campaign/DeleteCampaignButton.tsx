'use client';

import { useEffect, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { afterDeleteAction, deleteDialogView, SLOW_DELETE_MS } from '@/lib/delete-campaign-flow';
import { DELETE_IMPACT_FALLBACK, deleteImpactSentences, type DeleteImpact } from '@/lib/delete-impact';
import { CLOSED_STATUS, setCampaignOpenState } from '@/lib/campaign-close';

/**
 * Delete is the destructive end. The dialog also offers the other one:
 * closing, which stops the campaign collecting and keeps everything.
 */
export function DeleteCampaignButton({
  slug,
  headline,
  closed = false,
  stepCount = 0,
  menuItem = false,
}: {
  slug: string;
  headline: string;
  closed?: boolean;
  stepCount?: number;
  menuItem?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [showConfirm, setShowConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  // Navigation after the delete is part of the wait: the dialog stays in its
  // "Deleting..." state until the dashboard has rendered without the campaign.
  const [navigating, startNavigation] = useTransition();
  const [deleted, setDeleted] = useState(false);
  // What the delete will remove, loaded when the dialog opens.
  const [impact, setImpact] = useState<DeleteImpact | null>(null);
  const [impactFailed, setImpactFailed] = useState(false);

  useEffect(() => {
    if (!showConfirm) return;
    let cancelled = false;
    setImpact(null);
    setImpactFailed(false);
    fetch(`/api/campaigns/${slug}/delete-impact`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('impact'))))
      .then((d: DeleteImpact) => { if (!cancelled) setImpact(d); })
      .catch(() => { if (!cancelled) setImpactFailed(true); });
    return () => { cancelled = true; };
  }, [showConfirm, slug]);
  const sentences = impact ? deleteImpactSentences(impact) : impactFailed ? DELETE_IMPACT_FALLBACK : null;

  // A delete that runs past a few seconds says so, instead of looking frozen.
  useEffect(() => {
    if (deleted && !navigating) {
      setShowConfirm(false);
      setIsDeleting(false);
    }
  }, [deleted, navigating]);

  useEffect(() => {
    if (!isDeleting) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), SLOW_DELETE_MS);
    return () => clearTimeout(t);
  }, [isDeleting]);
  const view = deleteDialogView({ deleting: isDeleting, slow }, isClosing);

  const handleClose = async () => {
    setIsClosing(true);
    setError(null);
    try {
      await setCampaignOpenState(slug, CLOSED_STATUS);
      setShowConfirm(false);
      setIsClosing(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close this campaign. Try again.');
      setIsClosing(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${slug}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to delete campaign');
      }
      // Keep the dialog up until the dashboard shows the campaign gone.
      // The server has already dropped its cached pages for this campaign.
      setDeleted(true);
      startNavigation(() => {
        if (afterDeleteAction(pathname) === 'refresh') {
          router.refresh();
        } else {
          router.replace('/dashboard');
        }
      });
    } catch (err) {
      // A failure used to close the dialog and look exactly like success
      // until the card was still there after a refresh.
      console.error('Delete failed:', err);
      setError(err instanceof Error ? err.message : 'Could not delete this campaign. Try again.');
      setIsDeleting(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setShowConfirm(true)}
        className={menuItem ? "w-full text-left px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-700 rounded-md transition-colors text-red-700 dark:text-red-400" : "p-2 text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 transition-colors rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"}
        title="Delete campaign"
        aria-label="Delete campaign"
      >
        {menuItem ? (
          'Delete campaign'
        ) : (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        )}
      </button>

      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-surface dark:bg-gray-800 rounded-2xl shadow-xl max-w-sm w-full p-6">
            <div className="w-12 h-12 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white text-center mb-2">
              Delete Campaign
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 text-center mb-3">
              Delete &ldquo;{headline}&rdquo;?
            </p>
            <div className="text-sm text-gray-600 dark:text-gray-400 text-center mb-6 space-y-2" aria-live="polite">
              {sentences?.blocked ? (
                <p className="p-2 rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 text-red-700 dark:text-red-300 font-medium">
                  {sentences.blocked}
                </p>
              ) : sentences ? (
                <>
                  <p>{sentences.gone}</p>
                  {sentences.kept && <p>{sentences.kept}</p>}
                  {sentences.destroyed && (
                    <p className="p-2 rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 text-red-700 dark:text-red-300 font-medium">
                      {sentences.destroyed}
                    </p>
                  )}
                  {sentences.storiesKept && <p>{sentences.storiesKept}</p>}
                  <p>
                    Your vote count, meeting notes and partner list go too. This cannot be undone.
                    Download the letters list from the campaign page first.
                  </p>
                </>
              ) : (
                <p>Checking what this will delete...</p>
              )}
            </div>
            {!closed && (
              <div className="mb-6 p-3 rounded-lg bg-gray-50 dark:bg-gray-900/40 border border-rule dark:border-gray-700">
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
                  Closing it stops the campaign collecting and keeps all of that. The public page
                  and the embed say it is closed.
                  {stepCount > 0 ? ` Its ${stepCount === 1 ? '1 action closes' : `${stepCount} actions close`} too.` : ''}
                </p>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isClosing || isDeleting}
                  className="w-full py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-700 rounded-lg text-sm font-medium transition-colors"
                >
                  {isClosing ? 'Closing...' : 'Close it instead'}
                </button>
              </div>
            )}
            {error && (
              <p className="mb-4 p-2 text-sm rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 text-red-700 dark:text-red-300" role="alert">
                {error}
              </p>
            )}
            {view.note && (
              <p className="mb-4 text-sm text-center text-gray-600 dark:text-gray-400" role="status">
                {view.note}
              </p>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => setShowConfirm(false)}
                disabled={view.cancelDisabled}
                className="flex-1 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              {!sentences?.blocked && (
              <button
                onClick={handleDelete}
                disabled={view.deleteDisabled || !sentences}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 disabled:bg-red-400 text-white rounded-lg text-sm font-medium transition-colors"
              >
                {view.deleteLabel}
              </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
