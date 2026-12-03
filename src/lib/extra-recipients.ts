export interface ExtraRecipientRow {
  name: string;
  title: string;
  email: string;
}

export const MAX_EXTRA_RECIPIENTS = 10;

export const EXTRA_NAME_ERROR = 'Enter the name the letter should be addressed to.';
export const EXTRA_EMAIL_ERROR = 'Enter a valid email address.';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Problems in the extra-address rows, by row and field. A row left completely
 * empty is ignored. A row with anything in it needs a name and a valid email.
 */
export function validateExtraRecipients(rows: ExtraRecipientRow[]): Record<string, string> {
  const errs: Record<string, string> = {};
  rows.forEach((r, i) => {
    if (!r.name.trim() && !r.title.trim() && !r.email.trim()) return;
    if (r.name.trim().length < 2) errs[`extra-${i}-name`] = EXTRA_NAME_ERROR;
    if (!EMAIL.test(r.email.trim())) errs[`extra-${i}-email`] = EXTRA_EMAIL_ERROR;
  });
  return errs;
}

/** The rows to send: complete ones only. Call after validation passes. */
export function extraRecipientsPayload(rows: ExtraRecipientRow[]) {
  return rows
    .filter((r) => r.email.trim() && r.name.trim())
    .map((r) => ({ name: r.name.trim(), title: r.title.trim() || undefined, email: r.email.trim() }));
}
