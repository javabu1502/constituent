/**
 * What the delete dialog does around the request, kept free of React so it can
 * be tested. The button wires these to its state.
 */

/** Seconds before the dialog adds the line that says a long delete is normal. */
export const SLOW_DELETE_MS = 3000;

export const SLOW_DELETE_NOTE = 'This can take a few seconds for a campaign with many letters.';

export interface DeleteUiState {
  deleting: boolean;
  slow: boolean;
}

/** Label, disabled flags and the slow note for the dialog's two buttons. */
export function deleteDialogView(s: DeleteUiState, closing = false) {
  return {
    deleteLabel: s.deleting ? 'Deleting...' : 'Delete',
    deleteDisabled: s.deleting || closing,
    cancelDisabled: s.deleting || closing,
    note: s.deleting && s.slow ? SLOW_DELETE_NOTE : null,
  };
}

/**
 * Where to go once the campaign is gone. On the dashboard there is nowhere to
 * navigate to, so the page is refreshed in place. Anywhere else the person
 * lands on the dashboard with `replace`, so Back cannot return to a page for a
 * campaign that no longer exists.
 */
export function afterDeleteAction(pathname: string | null): 'refresh' | 'replace-dashboard' {
  return pathname === '/dashboard' ? 'refresh' : 'replace-dashboard';
}
