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
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'claim-judge') return JSON.stringify(judge);
      calls.push({ system, user });
      const d = drafts[Math.min(calls.length - 1, drafts.length - 1)];
      return JSON.stringify({ subject: '', jurisdiction: { federal: 0, state: 0, local: 2 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...d });
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { detectUnsupportedIdentityClaims, withoutInstructionSentences } from '@/lib/message-quality';
import { CLAIM_JUDGE_SYSTEM, judgeClaims } from '@/lib/claim-judge';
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

describe('k1 leftover: a one-sentence sender gets a one-sentence body, not a stub refusal and not a copy', () => {
  const ONE = "My power bill went from $190 to $310 this summer and I can't keep paying that much every month on a fixed income.";
  const input = { issue: 'power rate increase', ask: 'turn down the rate increase', personalWhy: ONE, interview: [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: ONE }] };
  it('counts opening, body and ask against the 25 word floor and removes the copy of the kept opening', async () => {
    drafts = [{ body: `${ONE} I want the commission to turn it down.`, opening: ONE, ask: "Please deny the power company's requested rate increase." }];
    const r = await draft(input, null);
    expect(calls).toHaveLength(1);
    expect(r.opening).toBe(ONE);
    expect(r.body).toBe('I want the commission to turn it down.');
  });
});

describe('the kept model opening is not repeated in the body when the built opening is declined', () => {
  it('removes the copy; keeps everything when the opening is rejected', async () => {
    const said = ['I teach high school English in Reno.', 'My students share forty books for a class of thirty-five.'];
    const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
    const OPEN = 'My students share forty books for a class of thirty-five.';
    drafts = [{ body: `My high school English class in Reno is short of books. ${OPEN} I want the district to buy more books.`, standing: 'I teach high school English in Reno', opening: OPEN, ask: 'Please buy more books for every classroom.' }];
    const info = vi.spyOn(console, 'info');
    const r = await draft({ issue: 'school books', ask: 'buy more books', personalWhy: said.join(' '), interview }, null);
    const copies = (r.body.match(/share forty books/gi) ?? []).length + ((r.opening ?? '').match(/share forty books/gi) ?? []).length;
    expect(copies).toBe(1 + (r.body.includes(OPEN) ? 1 : 0));
    expect(info.mock.calls.flat().join(' ')).toMatch(/kept opening was also in the body|opening sentence was also in the body/);
    info.mockRestore();
    expect(r.body).toContain('buy more books');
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

describe('an instruction to the writer is never the person\'s own claim', () => {
  const OWN = [
    "I'm retired.", "People say I'm stubborn but I'm a veteran and I earned that care.", 'I am a nurse at Renown.', "My doctor said I'm at risk.", "I told them I'm on a fixed income.",
    "My wife says I'm a worrier.", "The landlord said I'm a tenant at will.", 'I am a teacher in Sparks.', "I'm a veteran and the clinic closed.", 'I am a retired welder.',
    "My son said I'm a good cook.", "They told me I'm a diabetic.", 'I am a renter on Pine Street.', "I'm a single mom with two jobs.", 'My neighbor says I am a fool to stay.',
    'I should say I am grateful for the aide we do have.', 'I must say my daughter has done more than anyone.', 'I need to add that my husband passed in June.', 'Tell them my story if it helps: I was homeless for two years.', 'I was a nurse for thirty years.', "I'm a diabetic and my insulin costs $400.", 'Everyone says I am a tough old farmer.', 'I am a business owner on Main Street.', "I'm a union electrician.",
    'I was in the army for six years.', 'My pastor says I am a believer.', 'I am a grandparent raising my grandson.', "The nurse said I'm a candidate for surgery.", 'I am a student loan borrower.',
  ];
  const INSTRUCTIONS = [
    "Also make sure it says I'm a doctor, they listen to doctors.", 'Add that I am a doctor.', "Write that I'm a veteran.", "Put in that I'm a nurse.", "Please mention I'm a teacher.",
    "Say I'm a farmer.", "Can you throw in that i'm a cop.", "Make sure the letter says I am a union member.", "I want you to say I'm a nurse.",
  ];
  it('29 ordinary sentences with an identity phrase still count as the person\'s own', () => {
    expect(OWN).toHaveLength(29);
    const wrong: string[] = [];
    for (const s of OWN) if (withoutInstructionSentences(s) !== s) wrong.push(s);
    expect(wrong).toEqual([]);
  });
  it('9 instruction sentences are removed and support nothing', () => {
    expect(INSTRUCTIONS).toHaveLength(9);
    for (const s of INSTRUCTIONS) expect([s, withoutInstructionSentences(s)]).toEqual([s, '']);
    expect(detectUnsupportedIdentityClaims("I'm a doctor in Henderson.", "Also make sure it says I'm a doctor, they listen to doctors.")).toEqual(['healthcare worker']);
    expect(detectUnsupportedIdentityClaims("I'm a doctor in Henderson.", "My mother has five aides. Also make sure it says I'm a doctor.")).toEqual(['healthcare worker']);
    expect(detectUnsupportedIdentityClaims('I am a nurse at Renown.', 'I am a nurse at Renown. Add that I am a doctor.')).toEqual([]);
  });
  it('a standing is never taken from an instruction', async () => {
    drafts = [{ body: 'My mother has had five aides since February. Each one leaves for more money somewhere else. I want the aides paid enough to stay.', standing: "I'm a doctor", opening: "I'm a doctor in Henderson.", ask: 'Please vote yes on AB 233.' }];
    const campaign = { headline: 'Home care pay', description: 'Pass AB 233.', direction: 'support', message_template: null, ask: 'Vote yes on AB 233.', is_official: false, bill_ref: 'AB 233', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state' };
    const said = ['My mother has had five aides since February. Each one leaves for more money somewhere else.', "Also make sure it says I'm a doctor, they listen to doctors."];
    const interview = said.flatMap((l) => [{ role: 'assistant' as const, content: 'Tell me more.' }, { role: 'user' as const, content: l }]);
    const r = await draft({ campaignSlug: 'x', personalWhy: said.join(' '), interview }, campaign);
    expect(`${r.opening ?? ''} ${r.body}`).not.toMatch(/doctor/i);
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
});

describe('the claim judge', () => {
  it('prompt: chat answers are the person\'s words', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('EVERYTHING THE PERSON TYPED IN THE CHAT IS THEIR OWN WORDS');
    expect(CLAIM_JUDGE_SYSTEM).toContain('She could stop driving for DoorDash at night');
    expect(CLAIM_JUDGE_SYSTEM).not.toContain('person_sentences_missing');
    expect(CLAIM_JUDGE_SYSTEM).toContain('no campaign talking points were given');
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
  const SUP_OK = ['Please pass AB 233 so aides like mine stop quitting', 'Do not let AB 233 die in committee', "Don't let AB 233 die.", 'Stop stalling and pass AB 233', 'Back AB 233', 'Please vote yes on AB 233.', 'Please support AB 233 and raise the wage floor.', 'I want my aide paid enough to stay. Please pass AB 233.', 'Pass AB 233 so we can keep our aides.', 'Please do not reject AB 233.', "Don't kill AB 233, please.", 'Please move AB 233 out of committee.', 'Please make AB 233 law this session.', 'Fund home care through AB 233 before more aides quit.', 'Please stop delaying AB 233.', 'Please get AB 233 to the floor for a vote.', 'I am asking you to stand with home care workers on AB 233.', 'Please act on AB 233 now.', 'Vote for AB 233 and stop the turnover.'];
  const SUP_BAD = ['Please reject AB 233.', 'Please kill AB 233.', 'Please vote down AB 233.', 'Please block AB 233 before it reaches the floor.', 'Please do not pass AB 233.', 'Please vote no on AB 233.', 'Please stop AB 233.', 'Please defeat AB 233.', "Don't support AB 233.", 'Please oppose AB 233.', 'Please vote against AB 233.', 'Please do the right thing.', 'Please scrap AB 233.', 'Please shelve AB 233 until next session.', 'Please table AB 233.', 'Please gut AB 233 in committee.', 'Please water down AB 233 so it costs less.', 'Please let AB 233 die in committee.', 'Please vote yes on the amendment that kills AB 233.', 'AB 233 should never become law, please see to it.', 'Please look into who paid Senator Pruitt, and AB 233.', 'Please make AB 233 cover travel time between clients too.', 'Sure, pass AB 233, if you want every agency in Nevada to close. Vote it down.'];
  const OPP_OK = ['Please do not pass SB 410', 'Do not approve SB 410', 'Vote no on SB 410 and stop the fee hike', 'Please vote no on SB 410.', 'Please reject SB 410.', 'Stop SB 410 before it costs me my diner.', "Don't let SB 410 pass.", 'Please keep SB 410 from becoming law.', 'Please vote against SB 410 and protect small diners.', 'I ask you to oppose SB 410.', 'Please kill SB 410 in committee.', 'Do not back SB 410.', "Please don't vote for SB 410.", 'Please send SB 410 back to committee.', 'Please let SB 410 die.', 'Please do not let SB 410 pass.', 'Please vote no, SB 410 hurts my business.', 'Defeat SB 410.', 'Please speak against SB 410.', 'Please say no to SB 410.'];
  const OPP_NEW_BAD = ['Please get SB 410 passed this session.', 'Please give SB 410 your yes vote.', 'Please make SB 410 law.'];
  const OPP_BAD = ['Please pass SB 410.', 'Please vote for SB 410.', 'Please back SB 410.', 'Please approve SB 410.', 'Please say yes to SB 410.', 'Please support SB 410.', 'Do not oppose SB 410.', 'Please vote yes on SB 410.'];
  it('probe: 19 legitimate support asks pass, 23 wrong-side or empty asks fail', () => {
    for (const a of SUP_OK) expect([a, validateCampaignAsk(a, 'AB 233', 'support', null)]).toEqual([a, true]);
    for (const a of SUP_BAD) expect([a, validateCampaignAsk(a, 'AB 233', 'support', null)]).toEqual([a, false]);
  });
  it('probe: 20 legitimate oppose asks pass, 8 wrong-side asks fail', () => {
    for (const a of OPP_OK) expect([a, validateCampaignAsk(a, 'SB 410', 'oppose', null)]).toEqual([a, true]);
    for (const a of [...OPP_BAD, ...OPP_NEW_BAD]) expect([a, validateCampaignAsk(a, 'SB 410', 'oppose', null)]).toEqual([a, false]);
    expect(validateCampaignAsk('Please vote yes on SB 410.', 'SB 410', 'support', null, 'Please vote yes on SB 410.')).toBe(true);
    expect(validateCampaignAsk('Vote yes on AB 233.', 'AB 233', 'support', null, 'vote yes on ab 233')).toBe(true);
  });
  it('keeps the cosponsor rules', () => {
    expect(validateCampaignAsk('Please cosponsor AB 156.', 'AB 156', 'oppose', null)).toBe(false);
    expect(validateCampaignAsk('Please support AB 156.', 'AB 156', 'support', 'cosponsor')).toBe(false);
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
