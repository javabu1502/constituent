import { test, expect, type Page } from '@playwright/test';
import { openGuide, answerGuide, finishGuide, submitDetails, randomIp } from './helpers';

/**
 * The main website letter, walked the way a person does it: guide, details,
 * letters, send screen. One browser page carries the whole journey, and a
 * stage that fails leaves the later stages unchecked (not passed).
 *
 * Nothing is sent: the journey stops on the send screen without pressing a
 * send button, and the last stage asserts no send was recorded.
 */
test.describe('a letter to Congress from the main website', () => {
  test.describe.configure({ mode: 'serial' });
  let page: Page;
  const sends: string[] = [];

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': randomIp() } });
    page = await context.newPage();
    page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/track-send|\/api\/cwc\//.test(r.url())) sends.push(r.url()); });
  });
  test.afterAll(async () => { await page?.context().close(); });

  test('F-02 the guide asks a follow-up question about what the person said', async () => {
    await openGuide(page);
    const before = await page.locator('main').innerText();
    await answerGuide(page, 'I want Congress to protect Social Security from cuts.');
    const after = await page.locator('main').innerText();
    const added = after.replace(before, '');
    expect(after, 'their answer is shown in the conversation').toContain('protect Social Security from cuts');
    expect(added.length > 0 && /\?/.test(after.slice(after.indexOf('protect Social Security from cuts'))), 'the guide replied with a question').toBe(true);
  });

  test('F-03 a typed address with no suggestion picked finds the person\'s members of Congress', async () => {
    await finishGuide(page, [
      'My mother lives on $1,400 a month from Social Security in Reno.',
      'She worked 31 years as a school cook.',
      'Nothing else.',
      'Nothing else.',
    ]);
    await submitDetails(page);
    await expect(page.getByRole('heading', { name: /read your letters/i }).first()).toBeVisible({ timeout: 120_000 });
    for (const name of ['Cortez Masto', 'Rosen', 'Amodei']) {
      await expect(page.getByRole('button', { name: new RegExp(name) }).first(), `${name} is listed`).toBeVisible({ timeout: 120_000 });
    }
  });

  test('F-04 each official gets a letter that greets them and keeps the person\'s own figure', async () => {
    const body = page.locator('#message-body');
    await expect(body).toHaveValue(/Dear Senator Cortez Masto/, { timeout: 150_000 });
    await expect(body).toHaveValue(/\$1,400/);
    await expect(page.locator('#message-subject')).not.toHaveValue('');
    await page.getByRole('button', { name: /Rosen/ }).first().click();
    await expect(body).toHaveValue(/Dear Senator Rosen/);
    await expect(body).toHaveValue(/\$1,400/);
  });

  test('F-05 an edit to one letter is kept when the person looks at another letter and comes back', async () => {
    const body = page.locator('#message-body');
    await page.getByRole('button', { name: /Cortez Masto/ }).first().click();
    await expect(body).toHaveValue(/Dear Senator Cortez Masto/);
    const edited = `${await body.inputValue()}\n\nP.S. She still cooks for the church on Sundays.`;
    await body.fill(edited);
    await page.getByRole('button', { name: /Amodei/ }).first().click();
    await expect(body).toHaveValue(/Amodei/);
    await page.getByRole('button', { name: /Cortez Masto/ }).first().click();
    await expect(body).toHaveValue(/cooks for the church on Sundays/);
  });

  test('F-06 the send screen is reached and nothing has been sent before the person presses send', async () => {
    // Step through "Next letter" until the button that leads to the send screen appears.
    for (let i = 0; i < 4; i++) {
      const next = page.getByRole('button', { name: /^next letter/i });
      if (!(await next.isVisible().catch(() => false))) break;
      await next.click();
      await page.waitForTimeout(500);
    }
    const toSend = page.getByRole('button', { name: /choose what to send/i });
    await toSend.click();
    // A short letter gets one notice with suggestions first; pressing the button again continues as is.
    if (await page.getByText(/a quick check before you send/i).isVisible().catch(() => false)) await toSend.click();
    await expect(page.locator('main')).toContainText(/step 4 of 4/i);
    expect(sends, 'no send was recorded on the way to the send screen').toEqual([]);
  });
});

test('F-07 a topic no official on file decides is explained, and the person gets a letter to send themselves', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': randomIp() } });
  const page = await context.newPage();
  await openGuide(page);
  await answerGuide(page, 'The 6:15 bus from Fernley to Reno was cut in March and I want it restored.');
  await finishGuide(page, [
    'I clean rooms at a hotel in Reno and now I pay a coworker $40 a week for rides.',
    'About 30 of us rode it every morning.',
    'Nothing else.',
    'Nothing else.',
  ]);
  await submitDetails(page);
  await expect(page.getByRole('heading', { name: /read your letters/i }).first()).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('main')).toContainText(/send yourself|cannot reach/i, { timeout: 150_000 });
  await expect(page.getByRole('button', { name: /copy the letter/i })).toBeVisible();
  await context.close();
});

test('F-08 a person can skip the questions and write the letter themselves', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': randomIp() } });
  const page = await context.newPage();
  await openGuide(page);
  await page.getByRole('button', { name: /skip the questions and write it myself/i }).click();
  // The guide's reply box is replaced by a form the person fills in directly.
  await expect(page.getByRole('button', { name: /^reply$/i })).toBeHidden();
  await expect(page.locator('main textarea, main input[type="text"]').first()).toBeVisible();
  await context.close();
});

test('F-10 a person who answers in Spanish is asked the next question in Spanish', async ({ browser }) => {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': randomIp() } });
  const page = await context.newPage();
  await openGuide(page);
  const mine = 'Quiero que el Congreso proteja el Seguro Social.';
  await answerGuide(page, mine);
  const text = await page.locator('main').innerText();
  const reply = text.slice(text.indexOf(mine) + mine.length);
  expect(reply, 'the guide replied in Spanish').toMatch(/¿[^?]{8,}\?/);
  await context.close();
});
