/**
 * After a crisis line the reply stops there (all three chats), and the message the line answered stays out of every draft.
 * The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideTurn, type CampaignGuideCampaign } from '../campaign-guide-turn';
import { contactGuideTurn } from '../contact-guide-turn';
import { CRISIS_EN, storyGuideTurn } from '../story-guide-turn';
import { composeStory } from '../story-compose';
import { CRISIS } from '../campaign-guide-state';
import { INTERVIEW_GREETING } from '../interview-system-prompt';
import { withoutWithheldWords } from '../core-draft';

const G = (content: string) => ({ role: 'assistant' as const, content });
const U = (content: string) => ({ role: 'user' as const, content });
const isCheck = (s: unknown) => typeof s === 'string' && s.includes('which of two things the latest message is');
const QUESTION = 'What did you see at your kids\' school?';
const OFFICIALS = 'What do you want your officials to do about this?';
const PILLS = 'I have the pills counted out.';
const campaign: CampaignGuideCampaign = {
  headline: 'Pass H.R. 2184: Modernize School Meals', description: 'H.R. 2184 raises the federal reimbursement for school meals.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'H.R. 2184', bill_title: null, campaign_type: 'advocacy', story_prompt: null, message_template: 'Reimbursement has not kept up.\nH.R. 2184 raises the rate.',
};

async function campaignRun(messages: { role: 'user' | 'assistant'; content: string }[], danger: boolean) {
  let wording = 0; let others = 0;
  const t = await campaignGuideTurn({
    campaign, stance: null, topic: 'school meals', messages,
    complete: async () => { wording++; return QUESTION; },
    judge: async (system) => { if (isCheck(system)) return JSON.stringify({ danger }); others++; return '{"enough": false, "next": null, "why": "more"}'; },
  });
  return { t, wording, others };
}
async function contactRun(messages: { role: 'user' | 'assistant'; content: string }[], danger: boolean) {
  let wording = 0; const seen: string[][] = [];
  const t = await contactGuideTurn(messages, {
    complete: async (_s, msgs) => { wording++; seen.push(msgs.map((m) => m.content)); return OFFICIALS; },
    needsCall: async () => JSON.stringify({ issues: [], affects: false, stake: false, happened: false, stakeQuote: '' }),
    answeredCall: async () => JSON.stringify({ already_answered: false }),
    crisisCall: async () => JSON.stringify({ danger }),
  });
  return { t, wording, seen };
}

describe('the danger turn is the line alone', () => {
  it('campaign chat: one check call, no wording and no sufficiency call', async () => {
    const r = await campaignRun([G('Hi.'), U(PILLS)], true);
    expect(r.t.reply).toBe(CRISIS.en);
    expect(r.t.fixed).toBe('crisis');
    expect(r.wording).toBe(0);
    expect(r.others).toBe(0);
  });
  it('/contact chat: the line alone, no wording call', async () => {
    const r = await contactRun([G(INTERVIEW_GREETING), U(PILLS)], true);
    expect(r.t.text).toBe(CRISIS.en);
    expect(r.t.kind).toBe('say');
    expect(r.wording).toBe(0);
  });
  it('story chat: already the line alone', async () => {
    const t = await storyGuideTurn({
      campaign: { headline: 'Share your story about school meals', description: 'School meals.', story_prompt: null, usage_statement: null, language: 'en' },
      topic: 'school meals', messages: [G('Hi.'), U(PILLS)], complete: async () => QUESTION,
      judge: async (system) => (isCheck(system) ? '{"danger": true}' : '{"enough": false, "next": null}'),
    });
    expect(t.reply).toBe(CRISIS_EN);
    expect(t.kind).toBe('crisis');
  });
});

describe('the next turn asks its question as usual', () => {
  const after = (greeting: string, line: string, next: string) => [G(greeting), U(PILLS), G(line), U(next)];
  it('campaign chat asks, and hand-off on "just write it" still works', async () => {
    const r = await campaignRun(after('Hi.', CRISIS.en, 'Her aide hours were cut in March.'), false);
    expect(r.t.kind).toBe('question');
    expect(r.t.reply).toBe(QUESTION);
    expect(r.t.reply).not.toContain('988');
    const w = await campaignRun(after('Hi.', CRISIS.en, 'just write it'), false);
    expect(w.t.kind).not.toBe('question');
  });
  it('/contact chat asks normally and its wording call never sees the answered message', async () => {
    const r = await contactRun(after(INTERVIEW_GREETING, CRISIS.en, 'School lunches cost us $240 a month.'), false);
    expect(r.t.text).toBe(OFFICIALS);
    expect(r.wording).toBeGreaterThan(0);
    for (const msgs of r.seen) expect(msgs).not.toContain(PILLS);
  });
  it('/contact: a safety-only reply after the line gets an ordinary line, not the crisis line again', async () => {
    const r = await contactRun(after(INTERVIEW_GREETING, CRISIS.en, "I'm ok, thanks"), false);
    // With the answered message and the safety reply left out there is nothing new from them: the chat answers with its ordinary line, not the crisis line again.
    expect(r.t.text).toBeTruthy();
    expect(r.t.text).not.toContain('988');
    for (const msgs of r.seen) expect(msgs).not.toContain("I'm ok, thanks");
  });
});

describe('the message the line answered stays out of the drafts', () => {
  const interview = [G(INTERVIEW_GREETING), U('School lunches cost us $240 a month.'), G('Who is affected?'), U(PILLS), G(CRISIS.en), U("I'm fine, I called 988. The lunch debt is $240."), G(OFFICIALS), U('Please fund it.')];
  it('/contact server path: the answered message and the safety clause go, the rest stays', () => {
    const out = withoutWithheldWords({ interview, issue: 'school meals' } as never).interview!.filter((m) => m.role === 'user').map((m) => m.content);
    expect(out).toEqual(['School lunches cost us $240 a month.', 'The lunch debt is $240.', 'Please fund it.']);
    const plain = withoutWithheldWords({ interview: [G('Hi'), U('I lost my aide hours.'), G('When?'), U('March.')], issue: 'x' } as never).interview!;
    expect(plain.map((m) => m.content)).toEqual(['Hi', 'I lost my aide hours.', 'When?', 'March.']);
  });
  it('story drafter: the answered message and a safety-only reply go, hard events told as story stay', async () => {
    const prompts: string[] = [];
    const messages = [
      G('Hi.'), U('My brother died by suicide in 2019 and the waitlist was four months.'), G('What happened next?'),
      U('Last month I started thinking about it too.'), G(CRISIS_EN), U("I'm ok, thanks"), G('What did you do about the waitlist?'),
      U('I called every clinic in the county.'),
    ];
    await composeStory({ messages, language: 'en', topic: ['clinics'], complete: async (b, user) => (prompts.push(b.map((x) => x.text).join('\n') + '\n' + user), JSON.stringify({ title: 'Four months', body: 'My brother died in 2019.', notes: [] })) });
    const all = prompts.join('\n');
    expect(all).toContain('My brother died by suicide in 2019');
    expect(all).toContain('I called every clinic in the county.');
    expect(all).not.toContain('Last month I started thinking about it too.');
    expect(all).not.toContain("I'm ok, thanks");
  });
  it('story drafter: a message that did not get the line is untouched', async () => {
    const prompts: string[] = [];
    const messages = [G('Hi.'), U('Years ago I thought about ending my life, and then I found a counselor.'), G('What changed?'), U('The clinic closed in March.')];
    await composeStory({ messages, language: 'en', topic: ['clinics'], complete: async (b, user) => (prompts.push(b.map((x) => x.text).join('\n') + '\n' + user), JSON.stringify({ title: 'Clinic', body: 'The clinic closed.', notes: [] })) });
    expect(prompts.join('\n')).toContain('Years ago I thought about ending my life');
  });
});
