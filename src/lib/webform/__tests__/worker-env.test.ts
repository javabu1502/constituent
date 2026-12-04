import { describe, it, expect } from 'vitest';
import { missingNotificationEnv, workerEnvAnnotations } from '../worker-env';

describe('the web-form worker says loudly what it cannot send', () => {
  it('names every missing variable', () => {
    const p = missingNotificationEnv({});
    expect(p.map((x) => x.name)).toEqual(['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'ADMIN_NOTIFY_EMAIL']);
  });
  it('treats the Resend test sender as missing, because it cannot email a writer', () => {
    const p = missingNotificationEnv({ RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: 'onboarding@resend.dev', ADMIN_NOTIFY_EMAIL: 'a@x.org' });
    expect(p.map((x) => x.name)).toEqual(['RESEND_FROM_EMAIL']);
  });
  it('is quiet when everything is set', () => {
    expect(missingNotificationEnv({ RESEND_API_KEY: 'k', RESEND_FROM_EMAIL: 'hi@mydemocracy.app', ADMIN_NOTIFY_EMAIL: 'a@x.org' })).toEqual([]);
  });
  it('writes GitHub error annotations, so the run summary shows them', () => {
    const lines = workerEnvAnnotations(missingNotificationEnv({}));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^::error title=.*RESEND_API_KEY/);
  });
});
