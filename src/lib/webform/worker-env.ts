/**
 * What the web-form worker needs in its own environment, beyond the database.
 *
 * The worker runs in GitHub Actions, not on Vercel, so it does not inherit the
 * site's environment. The workflow never passed it a mail key, so every
 * failure and delivery email the worker tried to send logged "skipped" and the
 * writer was never told their letter had not gone. Nothing said so.
 */
export interface WorkerEnvProblem {
  name: string;
  consequence: string;
}

export function missingNotificationEnv(env: Record<string, string | undefined> = process.env): WorkerEnvProblem[] {
  const out: WorkerEnvProblem[] = [];
  if (!env.RESEND_API_KEY) {
    out.push({ name: 'RESEND_API_KEY', consequence: 'no email to the writer or to the admin can be sent' });
  }
  const from = (env.RESEND_FROM_EMAIL || '').trim().toLowerCase();
  if (!from || from.endsWith('resend.dev')) {
    out.push({ name: 'RESEND_FROM_EMAIL', consequence: 'writers are not emailed (a verified sender domain is required)' });
  }
  if (!env.ADMIN_NOTIFY_EMAIL) {
    out.push({ name: 'ADMIN_NOTIFY_EMAIL', consequence: 'the admin is not told when a letter fails' });
  }
  return out;
}

/** One GitHub Actions error annotation per missing variable, so the run summary shows them. */
export function workerEnvAnnotations(problems: WorkerEnvProblem[]): string[] {
  return problems.map((p) => `::error title=Webform worker missing ${p.name}::${p.name} is not set in the workflow environment: ${p.consequence}.`);
}
