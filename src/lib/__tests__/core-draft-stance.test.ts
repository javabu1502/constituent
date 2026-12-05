/**
 * An open weigh-in letter takes the stance the person stated in their own words
 * (detected by code), never "still forming my view" when they plainly oppose.
 * Only the model is mocked; the prompt the product builds is what is checked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prompts: { system: string; user: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') return '{"unsupported":[],"stance_ok":true}';
      prompts.push({ system, user });
      return JSON.stringify({
        body: 'I want the Legislature to reject this increase. I own a diner in Reno with nine employees and I pay my servers $12 plus tips.',
        subject: 'A $15 minimum wage and my diner',
        opening: 'I am writing as your constituent about the minimum wage.',
        ask: 'Please vote no on the increase.',
        side: 'NO',
        jurisdiction: { federal: 0, state: 2, local: 0 },
        jurisdiction_reason: 'The state sets it.',
        federal_chamber: 'both',
      });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';

const campaign = {
  headline: 'Should Nevada raise the minimum wage to $15?',
  description: 'The Legislature is considering raising the state minimum wage to $15 an hour.',
  direction: null,
  message_template: 'Supporters say a higher minimum wage helps workers keep up with rent and food.\nOpponents say small businesses cannot absorb the cost.',
  ask: null,
  is_official: true,
  bill_ref: null,
  bill_title: null,
  stage_goal: null,
  bill_level: 'state',
  target_level: 'state',
  talking_points_coverage: 'fit',
} as never;

const G = { role: 'assistant' as const, content: 'Tell me about your connection to raising the minimum wage.' };
const positionLine = (): string => prompts[prompts.length - 1].user.split('\n').find((l) => l.startsWith('POSITION:')) ?? '';

async function draft(userLines: string[], stance: 'undecided' | 'support' | 'oppose' | undefined = 'undecided') {
  const interview = userLines.flatMap((l, i) => [i === 0 ? G : { role: 'assistant' as const, content: 'What has that been like for your business?' }, { role: 'user' as const, content: l }]);
  await draftCoreMessage({ campaignSlug: 'x', personalWhy: userLines.join(' '), interview, stance } as never, campaign);
  return prompts[prompts.length - 1];
}

describe('weigh-in letter stance', () => {
  beforeEach(() => { prompts.length = 0; });

  it('passes a volunteered opposition to drafting as the answer NO', async () => {
    const p = await draft(['I own a diner and I do not think this is a good idea.', 'I have nine employees and pay servers $12 plus tips.']);
    expect(positionLine()).toMatch(/answered NO/);
    expect(p.system).toContain('"side"');
    expect(p.user).not.toMatch(/still weighing/i);
  });

  it('passes a stated support as YES', async () => {
    await draft(['I run a small diner with nine employees.', 'I support raising it, my cook cannot live on $14.']);
    expect(positionLine()).toMatch(/answered YES/);
  });

  it('states no position when they decline, and never says still forming a view', async () => {
    await draft(['I own a diner in Reno with nine employees.', 'I would rather not say whether I support it.']);
    const line = positionLine();
    expect(line).not.toMatch(/answered (YES|NO)/);
    expect(line).toMatch(/has not stated a position/);
    expect(line).toMatch(/consider their experience/);
  });

  it('keeps an explicit stance from the stance step over the transcript', async () => {
    await draft(['I own a diner and I do not think this is a good idea.'], 'support');
    expect(positionLine()).toMatch(/answered YES/);
  });
});
