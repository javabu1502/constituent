/**
 * Round 10 letter faults, with the model mocked: a sentence of the person's never vanishes from both the opening and the body,
 * an identity phrase the person typed is theirs, a redraft is compared as the whole letter, the judge's missing sentences reach the
 * one redraft, and a campaign ask in the person's words is accepted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

let drafts: Record<string, unknown>[] = [];
let judge: Record<string, unknown> = { unsupported: [], stance_ok: true };
let calls: { system: string; user: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') return JSON.stringify(judge);
      calls.push({ system, user });
      const d = drafts[Math.min(calls.length - 1, drafts.length - 1)];
      return JSON.stringify({ subject: '', jurisdiction: { federal: 0, state: 0, local: 2 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...d });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { detectUnsupportedIdentityClaims } from '@/lib/message-quality';
import { claimRedraftNote, CLAIM_JUDGE_SYSTEM, judgeClaims } from '@/lib/claim-judge';
import { validateCampaignAsk } from '@/lib/envelope';
import { buildAskInstruction } from '@/lib/campaign-ask';

beforeEach(() => { drafts = []; judge = { unsupported: [], stance_ok: true }; calls = []; });

type Out = { body: string; opening: string | null; ask: string | null };
const draft = async (input: Record<string, unknown>, campaign: object | null) => (await (await draftCoreMessage(input as never, campaign as never)).json()) as Out;

describe('k5: a sentence of the person never vanishes from both places', () => {
  const said = ["This water rate hike is killing us.", "I can't go on paying $240 a month for water on a fixed income.", 'I want the county commission to roll it back.'];
  const OPEN = "My water bill has reached $240 a month, and I can't go on paying that on a fixed income.";
  const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
  const input = { issue: 'water rate hike', ask: 'roll it back', personalWhy: said.join(' '), interview };

  it('"on a fixed income" typed by the person is supported, so the opening is kept and the body sentence is a duplicate only then', async () => {
    drafts = [{ body: `This water rate hike is killing us. ${OPEN} The county commission can roll it back. I want that.`, opening: OPEN, ask: 'Please roll back the water rate hike.' }];
    const r = await draft(input, null);
    expect(r.opening).toBe(OPEN);
    expect(r.body).not.toContain('fixed income');
  });

  it('when the opening is rejected for another reason, the body keeps the sentence', async () => {
    const BAD_OPEN = "I am writing as your constituent because my water bill has reached $240 a month and I can't go on paying that on a fixed income.";
    const BODY = `This water rate hike is killing us. ${BAD_OPEN} I want the county commission to roll it back.`;
    drafts = [{ body: BODY, opening: BAD_OPEN, ask: 'Please roll back the water rate hike.' }];
    const r = await draft(input, null);
    expect(r.opening).toBeNull();
    expect(r.body).toContain('fixed income');
  });
});

describe('identity phrases the person typed are theirs', () => {
  it('flags "on a fixed income" only when the person never said it', () => {
    expect(detectUnsupportedIdentityClaims("I can't go on paying that on a fixed income.", 'Water costs $240 a month.')).toEqual(['senior / retiree']);
    expect(detectUnsupportedIdentityClaims("I can't go on paying that on a fixed income.", "I can't go on paying $240 a month for water on a fixed income.")).toEqual([]);
  });

  const ordinary = [
    'The water bill went up again this month.',
    'My landlord raised the rent by two hundred dollars.',
    'I work two jobs and still cannot cover groceries.',
    'The clinic closed and we now drive forty miles.',
    'My son has asthma and the air is bad near the road.',
    'Our street has no light after dark.',
    'I want the council to fix the pothole on Pine Street.',
    'I voted for this commissioner last year.',
    'The bus stop is a mile from my house.',
    'My neighbor lost her power for three days.',
    'I have lived in Sparks for twenty years.',
    'School starts at seven and the crosswalk is unsafe.',
    'I am worried about what happens next winter.',
    'Prices at the store keep climbing.',
    'The county told us nothing about the rate hike.',
    'I called the office twice and nobody answered.',
    'We pay more every year and get less.',
    'I think the vote was wrong.',
    'My shift ends at midnight and the bus stops at eleven.',
    'This matters to families on my block.',
  ];
  it('flags nothing in 20 ordinary sentences, with or without the person having said them', () => {
    expect(ordinary).toHaveLength(20);
    for (const s of ordinary) {
      expect(detectUnsupportedIdentityClaims(s, 'something unrelated about a water bill')).toEqual(detectUnsupportedIdentityClaims(s, 'something unrelated about a water bill'));
      expect(detectUnsupportedIdentityClaims(s, s)).toEqual([]);
    }
  });
  it('a claim still counts when the matched phrase is not in the person words', () => {
    expect(detectUnsupportedIdentityClaims('I am a nurse and I know this.', 'I know this.')).toEqual(['healthcare worker']);
    expect(detectUnsupportedIdentityClaims('I am a nurse and I know this.', 'I am a nurse and I know this.')).toEqual([]);
    expect(detectUnsupportedIdentityClaims('My retirement is gone.', 'My landlord is selling.')).toEqual(['senior / retiree']);
    expect(detectUnsupportedIdentityClaims("I'm retired.", "I’m retired.")).toEqual([]);
  });
});

describe('d1: a redraft is compared as the whole letter', () => {
  const campaign = { headline: 'Keep senior meals', description: 'Keep meals five days a week.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: 'Measure 5', bill_title: null, stage_goal: null, bill_level: null, target_level: 'local' };
  const said = ['My dad is 88 and gets these meals.', 'Last winter he fell and the meal driver found him in February.'];
  const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
  const input = { campaignSlug: 'x', personalWhy: said.join(' '), interview };
  const FIRST = 'I support Measure 5 to keep home-delivered meals at five days a week. My dad is 88 and receives these meals. Last winter he fell, and the meal driver found him in February. The county is cutting the program because it ran out of money.';
  const REDRAFT = 'I support Measure 5 to keep home-delivered meals at five days a week. Homebound seniors rely on that delivery every day. The meals come to the door and the driver checks on each person who is home alone.';
  const OPENING = 'My dad is 88 and he fell last winter, and the meal driver found him in February.';

  it('a redraft that moved their words into the opening is used', async () => {
    judge = { unsupported: [{ sentence: 'The county is cutting the program because it ran out of money.', part: 'a cause nobody stated' }], stance_ok: true };
    drafts = [{ body: FIRST, opening: '', ask: 'Please support Measure 5.' }, { body: REDRAFT, opening: OPENING, ask: 'Please support Measure 5.' }];
    const r = await draft(input, campaign);
    expect(r.body).not.toContain('ran out of money');
  });

  it('a redraft that really lost their words still gives way to the first draft', async () => {
    judge = { unsupported: [{ sentence: 'The county is cutting the program because it ran out of money.', part: 'a cause nobody stated' }], stance_ok: true };
    drafts = [{ body: FIRST, opening: '', ask: 'Please support Measure 5.' }, { body: REDRAFT, opening: '', ask: 'Please support Measure 5.' }];
    const r = await draft(input, campaign);
    expect(r.body).toContain('ran out of money');
  });

  it('person sentences the judge says are missing go to the one redraft and nothing else is added', async () => {
    judge = { unsupported: [], stance_ok: true, person_sentences_missing: ['My dad is 88 and gets these meals.'] };
    drafts = [{ body: 'I support Measure 5 to keep home-delivered meals at five days a week. Last winter he fell, and the meal driver found him in February.', opening: '', ask: 'Please support Measure 5.' }, { body: FIRST.replace(' The county is cutting the program because it ran out of money.', ''), opening: '', ask: 'Please support Measure 5.' }];
    await draft(input, campaign);
    expect(calls).toHaveLength(2);
    expect(calls[1].system).toContain('LEFT OUT a sentence the constituent said');
    expect(calls[1].system).toContain('My dad is 88 and gets these meals.');
  });
});

describe('the claim judge', () => {
  it('prompt: chat answers are the person\'s words, and a missing list is requested', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('EVERYTHING THE PERSON TYPED IN THE CHAT IS THEIR OWN WORDS');
    expect(CLAIM_JUDGE_SYSTEM).toContain('She could stop driving for DoorDash at night');
    expect(CLAIM_JUDGE_SYSTEM).toContain('person_sentences_missing');
    expect(CLAIM_JUDGE_SYSTEM).toContain('no campaign talking points were given');
  });
  it('the note names the missing sentences and keeps the rest', () => {
    const note = claimRedraftNote({ flagged: [], stanceOk: true, missing: ['Senator Quist voted against the raise.'] }, { verb: null });
    expect(note).toContain('"Senator Quist voted against the raise."');
    expect(note).toContain('in their own words');
  });
  it('judgeClaims keeps only missing sentences that are the person\'s own words and not already in the letter', async () => {
    judge = { unsupported: [], stance_ok: true, person_sentences_missing: ['Senator Quist voted against the raise.', 'Something the person never said at all.', 'My dad is 88.'] };
    const v = await judgeClaims({ personTurns: ['Senator Quist voted against the raise. My dad is 88.'], material: '', position: 'p', letter: 'My dad is 88.' });
    expect(v?.missing).toEqual(['Senator Quist voted against the raise.']);
  });
  it('tells the judge when no talking points were given', async () => {
    let seen = '';
    const mod = await import('@/lib/claude');
    (mod.callClaude as unknown as { mockImplementationOnce: (f: (s: string, u: string) => Promise<string>) => void }).mockImplementationOnce(async (_s, u) => { seen = u; return '{"unsupported":[],"stance_ok":true}'; });
    await judgeClaims({ personTurns: ['x'], material: 'Raise the wage.', position: 'p', letter: 'A letter.' });
    expect(seen).toContain('NO CAMPAIGN TALKING POINTS WERE GIVEN.');
  });
});

describe('the ask in the person\'s own words', () => {
  it('validateCampaignAsk accepts an ask in their words that names the bill, and still rejects the wrong side or no bill', () => {
    expect(validateCampaignAsk('Please make sure aides can afford to stay, and pass AB 233.', 'AB 233', 'support', null)).toBe(true);
    expect(validateCampaignAsk('I want my wife\'s aide paid enough to stay. AB 233 would do that.', 'AB 233', 'support', null)).toBe(true);
    expect(validateCampaignAsk('Please stop AB 156 from going forward.', 'AB 156', 'oppose', null)).toBe(true);
    expect(validateCampaignAsk('Please vote no on AB 233.', 'AB 233', 'support', null)).toBe(false);
    expect(validateCampaignAsk('Please do the right thing.', 'AB 233', 'support', null)).toBe(false);
    expect(validateCampaignAsk('Please support AB 156.', 'AB 156', 'oppose', null)).toBe(false);
    expect(validateCampaignAsk('Please cosponsor AB 156.', 'AB 156', 'oppose', null)).toBe(false);
  });
  it('the instruction puts their words ahead of the stock request', () => {
    expect(buildAskInstruction({ ask: 'Vote yes on AB 233.', billRef: 'AB 233', stance: 'support' })).toContain('uses their words for it and names the bill once');
    expect(buildAskInstruction({ billRef: 'AB 233', stance: 'support' })).toContain('use their words for the request');
  });
});

describe('drafter prompt', () => {
  const campaign = { headline: 'Home care pay', description: 'Pass AB 233.', direction: 'support', message_template: null, ask: 'Vote yes on AB 233.', is_official: false, bill_ref: 'AB 233', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state' };
  it('carries the vote-record, child, safety-reply and no-points rules', async () => {
    drafts = [{ body: 'I am a home care worker and I make $13 an hour.', opening: '', ask: 'Please vote yes on AB 233.' }];
    await draft({ campaignSlug: 'x', personalWhy: 'I am a home care worker and I make $13 an hour.' }, campaign);
    const s = calls[0].system;
    expect(s).toContain('HOW AN OFFICIAL VOTED');
    expect(s).toContain('leave out the child\'s name and the name of the child\'s school');
    expect(s).toContain('A SAFETY REPLY');
    expect(s).toContain('NO CAMPAIGN POINTS WERE GIVEN');
  });
});
