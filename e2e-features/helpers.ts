import { expect, type Page, type APIRequestContext } from '@playwright/test';

/** Each check gets its own address, so local rate limits and daily quotas do not collide between checks or runs. */
export const randomIp = () => `10.${200 + Math.floor(Math.random() * 50)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;

/** A public address (Reno City Hall). Its officials: Cortez Masto, Rosen, Amodei, plus state and local. */
export const RENO = { street: '1 E 1st St', city: 'Reno', state: 'NV', stateName: 'Nevada', zip: '89501' };

export const WI_CAMPAIGN = 'demo-wi-child-care-2027';
export const WI_LETTER_ACTION = 'demo-wi-child-care-2027-general';
export const STORY_CAMPAIGN = 'champion-the-first-5-years-mxddzm';
export const STORY_CAMPAIGN_ES = 'champion-the-first-5-years-es';

const detailsForm = (page: Page) => page.locator('#contact-name');
const replyBox = (page: Page) => page.locator('textarea').first();

/** Open the letter page and wait until the guide's first message is on screen and the page is interactive. */
export async function openGuide(page: Page) {
  await page.goto('/contact', { waitUntil: 'load' });
  await expect(page.getByRole('button', { name: /^reply$/i })).toBeVisible();
  await expect(replyBox(page)).toBeVisible();
}

/** Send one answer to the guide and wait for its reply (or for the details form, when the guide is done). */
export async function answerGuide(page: Page, text: string) {
  await replyBox(page).fill(text);
  const reply = page.waitForResponse((r) => r.url().includes('/api/chat/interview') && r.request().method() === 'POST', { timeout: 90_000 });
  await page.getByRole('button', { name: /^reply$/i }).click();
  const res = await reply;
  expect(res.status(), 'the guide answered').toBe(200);
  // The reply streams in; give it a moment to finish before the next answer.
  await page.waitForTimeout(4000);
}

/** Answer until the guide hands off to the details form. Returns how many answers it took. */
export async function finishGuide(page: Page, answers: string[]): Promise<number> {
  for (let i = 0; i < answers.length; i++) {
    if (await detailsForm(page).isVisible().catch(() => false)) return i;
    await answerGuide(page, answers[i]);
  }
  await expect(detailsForm(page), 'the guide handed off to the details form').toBeVisible({ timeout: 30_000 });
  return answers.length;
}

/** Fill the details form by hand (no address suggestion picked) and ask for the letters. */
export async function submitDetails(page: Page, name = 'Pat Tester') {
  await detailsForm(page).fill(name);
  await page.getByRole('button', { name: /enter address manually/i }).click();
  await page.locator('#street-address').fill(RENO.street);
  await page.locator('#city').fill(RENO.city);
  await page.locator('#state').selectOption({ label: RENO.stateName });
  await page.locator('#zip-code').fill(RENO.zip);
  await page.getByRole('button', { name: /find my officials/i }).click();
}

/** A page returns 200 and shows the text a visitor would look for. */
export async function expectPage(page: Page, path: string, text: RegExp) {
  const res = await page.goto(path, { waitUntil: 'load' });
  expect(res?.status(), `${path} status`).toBe(200);
  await expect(page.locator('body')).toContainText(text);
}

export async function postJson(request: APIRequestContext, path: string, data: unknown) {
  return request.post(path, { data, headers: { 'X-Forwarded-For': randomIp() }, timeout: 150_000 });
}

/** The talking points of a campaign, one per line of its template. */
export async function campaignPoints(request: APIRequestContext, slug: string): Promise<string[]> {
  const res = await request.get(`/api/campaigns/${slug}`);
  expect(res.status(), `campaign ${slug} loads`).toBe(200);
  const d = await res.json();
  const c = d?.campaign ?? d ?? {};
  return String(c.message_template || '').split('\n').map((x: string) => x.trim()).filter(Boolean);
}
