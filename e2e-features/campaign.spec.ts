import { test, expect } from '@playwright/test';
import { postJson, campaignPoints, expectPage, WI_CAMPAIGN, WI_LETTER_ACTION, STORY_CAMPAIGN, STORY_CAMPAIGN_ES } from './helpers';

const TOKEN = 'test';
const DIRECTOR = 'I direct a child care center in Eau Claire with 64 children. We lost three teachers this year to retail jobs, and 11 families are waiting for our infant room.';

test('F-20 an organization\'s campaign page loads and shows what the campaign asks for', async ({ page }) => {
  await expectPage(page, `/campaign/${WI_CAMPAIGN}`, /fund child care/i);
});

test('F-21 the campaign guide answers a supporter with a question about their own experience', async ({ request }) => {
  const res = await postJson(request, '/api/chat/campaign-interview', {
    campaignSlug: WI_LETTER_ACTION,
    stance: 'support',
    turnstileToken: TOKEN,
    messages: [
      { role: 'assistant', content: 'What is your connection to child care in Wisconsin?' },
      { role: 'user', content: 'I direct a child care center in Eau Claire.' },
    ],
  });
  expect(res.status(), await res.text()).toBe(200);
  const reply = (await res.text()).trim();
  expect(reply.length, 'the guide said something').toBeGreaterThan(10);
  expect(reply, 'the guide asked a question').toMatch(/\?/);
});

test('F-22 a campaign letter carries every one of the organization\'s talking points word for word', async ({ request }) => {
  const points = await campaignPoints(request, WI_LETTER_ACTION);
  expect(points.length, 'the campaign has talking points').toBeGreaterThan(0);
  const res = await postJson(request, '/api/generate-core-message', {
    campaignSlug: WI_LETTER_ACTION, stance: 'support', personalWhy: DIRECTOR, turnstileToken: TOKEN,
    interview: [{ role: 'assistant', content: 'What is your connection to child care in Wisconsin?' }, { role: 'user', content: DIRECTOR }],
  });
  expect(res.status(), await res.text()).toBe(200);
  const d = await res.json();
  const letter = [d.opening, d.body, d.ask].filter(Boolean).join('\n');
  const missing = points.filter((p) => !letter.includes(p));
  expect(missing, `points not found word for word in:\n${letter}`).toEqual([]);
});

test('F-23 a campaign letter keeps the supporter\'s own numbers', async ({ request }) => {
  const res = await postJson(request, '/api/generate-core-message', {
    campaignSlug: WI_LETTER_ACTION, stance: 'support', personalWhy: DIRECTOR, turnstileToken: TOKEN,
    interview: [{ role: 'assistant', content: 'What is your connection to child care in Wisconsin?' }, { role: 'user', content: DIRECTOR }],
  });
  expect(res.status(), await res.text()).toBe(200);
  const d = await res.json();
  const letter = [d.opening, d.body, d.ask].filter(Boolean).join('\n');
  for (const fact of ['64', '11 families', 'Eau Claire']) expect(letter, `kept "${fact}"`).toContain(fact);
});

test('F-24 a campaign that takes one side does not write a letter for the other side', async ({ request }) => {
  const res = await postJson(request, '/api/generate-core-message', {
    campaignSlug: WI_LETTER_ACTION, stance: 'oppose', turnstileToken: TOKEN,
    personalWhy: 'I own a machine shop in Oshkosh and I do not want new state spending on child care.',
  });
  expect(res.status(), 'the opposing letter is refused').toBe(409);
});

test('F-25 a campaign can be embedded on an organization\'s own website', async ({ request }) => {
  const res = await request.get(`/embed/${WI_LETTER_ACTION}`);
  expect(res.status()).toBe(200);
  expect(res.headers()['x-frame-options'], 'the embed page may be framed').toBeUndefined();
  const site = await request.get('/contact');
  expect(site.headers()['x-frame-options'], 'every other page refuses framing').toBe('DENY');
});

test('F-26 a story is written from what the teller said and keeps their facts', async ({ request }) => {
  const messages = [
    { role: 'assistant', content: 'What would you like to share about the first five years?' },
    { role: 'user', content: 'I am a grandmother in Green Bay raising my grandson, who is 3. He was not talking at age 2.' },
    { role: 'assistant', content: 'What happened next?' },
    { role: 'user', content: 'The Birth to 3 program sent a speech therapist to our house every two weeks. Now he says short sentences and knows his colors.' },
  ];
  const res = await postJson(request, '/api/stories/compose', { campaignSlug: STORY_CAMPAIGN, messages, turnstileToken: TOKEN });
  expect(res.status(), await res.text()).toBe(200);
  const d = await res.json();
  expect(String(d.body || '').split(/\s+/).length, 'the story has a body').toBeGreaterThan(25);
  for (const fact of ['Green Bay', 'Birth to 3', 'every two weeks']) expect(d.body, `kept "${fact}"`).toContain(fact);
});

test('F-27 a story campaign page loads in English and in Spanish', async ({ page }) => {
  await expectPage(page, `/campaign/${STORY_CAMPAIGN}`, /story|stories/i);
  await expectPage(page, `/campaign/${STORY_CAMPAIGN_ES}`, /historia/i);
});

test('F-28 the pages where a storyteller answers a permission request or withdraws a story load', async ({ page }) => {
  await expectPage(page, '/stories/permission', /story|permission|link/i);
  await expectPage(page, '/stories/withdraw', /story|withdraw|link/i);
});
