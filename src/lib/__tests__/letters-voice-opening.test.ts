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

describe('the position sentence is free', () => {
  it('the prompt says the position appears once where it comes up and does not force "I support" first', async () => {
    queue.push(out({ opening: 'The drugstore in Lovelock closed in March.' }));
    await run('Lovelock');
    expect(systems[0]).toContain('appears once in the body where it comes up naturally');
    expect(systems[0]).toContain('the ask states it again with the bill number. Do not begin with "I support" or "I oppose" unless they did.');
    expect(systems[0]).not.toContain('Sentence two is the first sentence of the body');
    expect(systems[0]).not.toContain("The body's first sentence is their position");
  });
  it('a body that states the position in their words passes the stance judge', async () => {
    const { judgeClaims, CLAIM_JUDGE_SYSTEM } = await import('@/lib/claim-judge');
    expect(CLAIM_JUDGE_SYSTEM).toContain('need not begin with "I support" or "I oppose"');
    queue.push(JSON.stringify({ unsupported: [], stance_sentence: 'A town this size needs a drugstore.', stance_ok: true }));
    const v = await judgeClaims({ personTurns: ['A town this size needs a drugstore.'], material: '', position: 'the constituent supports AB 266', letter: 'The drugstore closed in March. A town this size needs a drugstore.' });
    expect(v).toEqual({ flagged: [], stanceOk: true });
  });
  it('a body with no "I support" sentence is not refused or rewritten by code', async () => {
    const b = 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore and I want the county to keep one open.';
    queue.push(out({ body: b, opening: 'The drugstore in Lovelock closed in March.' }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.', city: 'Lovelock' }, camp);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { body: string }).body).toContain('A town this size needs a drugstore');
  });
});
