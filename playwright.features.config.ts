import { defineConfig, devices } from '@playwright/test';

/**
 * The feature checks behind docs/feature-list.json. Run them through
 * scripts/feature-check.ts, which starts nothing itself: bring the local
 * server up first with scripts/init.sh.
 *
 * Kept apart from playwright.config.ts (./e2e, port 3000) because these need
 * the server init.sh starts: Turnstile test keys on both sides, so the bot
 * check solves in a headless browser and the token "test" is accepted.
 */
export default defineConfig({
  testDir: './e2e-features',
  fullyParallel: true,
  workers: 3,
  // One retry: the dev server compiles each page on first request, and two pages compiling at the same
  // moment sometimes return a 500 that a second request does not. A check passes on its final attempt.
  retries: 1,
  timeout: 300_000,
  reporter: [['json', { outputFile: 'test-results/features.json' }], ['list']],
  use: {
    baseURL: process.env.FEATURE_BASE_URL || 'http://localhost:3123',
    screenshot: 'only-on-failure',
    navigationTimeout: 120_000,
    actionTimeout: 30_000,
  },
  expect: { timeout: 20_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
