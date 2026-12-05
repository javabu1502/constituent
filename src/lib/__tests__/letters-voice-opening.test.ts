import { describe, it, expect, vi, beforeEach } from 'vitest';

// Commit 1: the opening is made from the person's first fact, and no stock frame is built in code.
const queue: string[] = [];
const systems: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return { ...actual, callClaude: vi.fn(async (system: string) => { systems.push(system); return queue.shift() ?? ''; }) };
});
import { draftCoreMessage, type CoreCampaign } from '@/lib/core-draft';

const camp: CoreCampaign = { headline: 'Keep a drugstore in every town', description: 'Ask your state legislators to support AB 266.', direction: 'support', message_template: null, is_official: false, bill_ref: 'AB 266', bill_title: null, ask: 'Vote yes on AB 266.', bill_level: 'state', target_level: 'state' };
const body = 'I support AB 266. The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.';
const out = (o: Record<string, unknown>) => JSON.stringify({ body, subject: 'AB 266', opening: '', standing: '', ask: 'Please vote yes on AB 266.', jurisdiction_reason: 'State.', federal_chamber: 'both', jurisdiction: { federal: 0, state: 2, local: 0 }, ...o });
const run = async (city?: string) => (await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.', city }, camp)).json() as Promise<{ opening: string | null }>;

beforeEach(() => { queue.length = 0; systems.length = 0; });

describe('the opening', () => {
  it('the prompt asks for the first concrete thing and bans the stock frame', async () => {
    queue.push(out({ opening: 'The drugstore in Lovelock closed in March.' }));
    await run('Lovelock');
    expect(systems[0]).toContain('The opening is one sentence made from the first concrete thing the constituent said, in their words.');
    expect(systems[0]).toContain('Do not write "I am writing", "as your constituent" or "about <topic>".');
    expect(systems[0]).not.toContain('I live in Sparks and I am writing as your constituent about Medicaid');
  });
  it('keeps a model opening made from their first fact', async () => {
    queue.push(out({ opening: 'The drugstore in Lovelock closed in March.' }));
    expect((await run('Lovelock')).opening).toBe('The drugstore in Lovelock closed in March.');
  });
  it('rejects a stock "I am writing" opening and falls back to where they live, nothing invented', async () => {
    queue.push(out({ opening: 'I live in Lovelock and I am writing as your constituent about a drugstore.' }));
    expect((await run('Lovelock')).opening).toBe('I live in Lovelock.');
  });
  it('without a city and without a usable opening there is no opening at all', async () => {
    queue.push(out({ opening: 'I am writing as your constituent about AB 266.' }));
    expect((await run()).opening).toBeNull();
  });
});
