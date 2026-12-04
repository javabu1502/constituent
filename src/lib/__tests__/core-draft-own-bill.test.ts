import { describe, it, expect, vi, beforeEach } from 'vitest';

/** An action about its own bill: its letter names that bill, never the campaign's. */

const calls: { feature?: string; system: string; user: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _max: number, opts: { feature?: string } = {}) => {
      calls.push({ feature: opts.feature, system: String(system), user });
      if (opts.feature === 'point-check') return 'NO';
      return JSON.stringify({
        body: 'I support H.R. 2184 and want to see it pass. School meals matter to my family and our community. Every child in our schools should have a healthy meal during the day. H.R. 2184 would help our schools do that.',
        subject: 'Please support H.R. 2184',
        opening: 'I live in Reno and I am writing as your constituent about school meals.',
        ask: 'Please cosponsor H.R. 2184.',
        jurisdiction: { federal: 2, state: 0, local: 0 },
        jurisdiction_reason: 'H.R. 2184 is a federal bill.',
        federal_chamber: 'both',
      });
    }),
  };
});

import { draftCoreMessage, type CoreCampaign } from '../core-draft';

const action: CoreCampaign = {
  headline: 'Ask Congress to pass the school meals bill', description: 'A federal bill about school meals.', direction: 'support',
  message_template: null, ask: 'Cosponsor H.R. 2184', is_official: false,
  bill_ref: 'H.R. 2184', bill_title: 'Modernizing School Meals Act', stage_goal: 'cosponsor', bill_level: 'federal', target_level: 'federal',
  talking_points_coverage: 'all',
};

beforeEach(() => { calls.length = 0; });

describe('the letter of an action about its own bill', () => {
  it('names the action\'s bill and level in the prompt, and keeps an ask that names it', async () => {
    const res = await draftCoreMessage(
      {
        campaignSlug: 'x', personalWhy: 'school meals matter to my family and our whole community here',
        interview: [{ role: 'assistant', content: 'What brings you to this?' }, { role: 'user', content: 'school meals matter to my family and our community' }],
      } as never,
      action,
    );
    expect(res.status).toBe(200);
    const drafting = calls.find((c) => c.feature === 'core-message')!;
    // The request and the ask instruction both name the action's bill.
    expect(drafting.user).toContain('BILL: H.R. 2184');
    expect(drafting.user).toContain('H.R. 2184');
    expect(drafting.user).not.toContain('AB 1');
    const json = (await res.json()) as { body: string; subject?: string; ask?: string };
    expect(JSON.stringify(json)).toContain('H.R. 2184');
  });
});

describe('the position of an action on its own bill', () => {
  const run = (c: CoreCampaign) => draftCoreMessage(
    {
      campaignSlug: 'x', personalWhy: 'school meals matter to my family and our whole community here',
      interview: [{ role: 'assistant', content: 'What brings you to this?' }, { role: 'user', content: 'school meals matter to my family and our community' }],
    } as never,
    c,
  );

  it('argues the action\'s own side, which can be the opposite of its campaign\'s', async () => {
    await run({ ...action, direction: 'oppose' });
    const user = calls.find((c) => c.feature === 'core-message')!.user;
    expect(user).toContain('OPPOSE');
    expect(user).not.toContain('SUPPORT it');
  });

  it('a neutral action states no position for the supporter', async () => {
    await run({ ...action, direction: null, parent_campaign_id: 'p' });
    const user = calls.find((c) => c.feature === 'core-message')!.user;
    expect(user).toContain('has not stated a position');
    expect(user).not.toContain('OPPOSE');
  });
});
