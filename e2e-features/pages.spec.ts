import { test, expect } from '@playwright/test';
import { expectPage, postJson, RENO } from './helpers';
import { findSenators } from '../src/lib/legislators';

test('F-01 the home page loads and leads to writing a letter', async ({ page }) => {
  await expectPage(page, '/', /My Democracy/i);
  await expect(page.locator('a[href="/contact"], a[href^="/contact?"]').first()).toBeAttached();
});

test('F-13 an address lookup returns federal, state and local officials', async ({ request }) => {
  const res = await postJson(request, '/api/representatives', { street: RENO.street, city: RENO.city, state: RENO.state, zip: RENO.zip });
  expect(res.status(), await res.text()).toBe(200);
  const officials: { level: string; name: string }[] = (await res.json()).officials;
  const names = officials.map((o) => o.name).join(', ');
  for (const n of ['Cortez Masto', 'Rosen', 'Amodei']) expect(names).toContain(n);
  for (const level of ['federal', 'state', 'local']) expect(officials.some((o) => o.level === level), `${level} officials found`).toBe(true);
});

test('F-14 the privacy policy, the terms and the page on how a letter is written load', async ({ page }) => {
  await expectPage(page, '/privacy', /privacy/i);
  await expectPage(page, '/terms', /terms/i);
  await expectPage(page, '/about/ai-tailoring', /letter|message/i);
});

test('F-15 the open issues page lists issues and one of them opens', async ({ page }) => {
  await expectPage(page, '/issues', /issues/i);
  const first = page.locator('main a[href^="/campaign/"], main a[href^="/issues/"]').first();
  await expect(first).toBeVisible();
  const href = await first.getAttribute('href');
  const res = await page.goto(href!, { waitUntil: 'load' });
  expect(res?.status(), `${href} status`).toBe(200);
});

test('F-16 the trends page loads', async ({ page }) => {
  await expectPage(page, '/trends', /writing about/i);
});

test('F-17 an official\'s profile page loads with their name', async ({ page }) => {
  await expectPage(page, '/rep/C001113', /Cortez Masto/);
});

test('F-18 the sign-up and sign-in pages load', async ({ page }) => {
  await expectPage(page, '/signup', /sign up|create/i);
  await expectPage(page, '/login', /sign in|log in/i);
});

test('F-30 the page for organizations loads', async ({ page }) => {
  await expectPage(page, '/for-organizations', /organization/i);
});

test('F-31 the demo dashboard loads and lists campaigns', async ({ page }) => {
  await expectPage(page, '/demo/dashboard', /campaign/i);
});

test('F-32 the demo campaign report loads', async ({ page }) => {
  await expectPage(page, '/demo/report', /report|letters/i);
});

test('F-33 the demo advocacy page loads', async ({ page }) => {
  await expectPage(page, '/demo/advocacy', /advocacy|legislat/i);
});

test('F-39 a signed-out visitor who opens the dashboard is sent to sign in', async ({ page }) => {
  await page.goto('/dashboard', { waitUntil: 'load' });
  expect(new URL(page.url()).pathname).toBe('/login');
});

test('F-42 every state has two senators on file', async () => {
  const states = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
  const short = states.filter((s) => findSenators(s).length !== 2);
  expect(short, 'states without exactly two senators').toEqual([]);
});
