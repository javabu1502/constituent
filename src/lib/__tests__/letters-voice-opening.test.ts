import { describe, it, expect, vi, beforeEach } from 'vitest';

// Commit 1: the opening is made from the person's first fact, and no stock frame is built in code.
const queue: string[] = [];
const systems: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return { ...actual, callClaude: vi.fn(async (system: string, _u?: string, _m?: number, o: { feature?: string } = {}) => { if (o.feature === 'person-stance') return '{}'; systems.push(system); return queue.shift() ?? ''; }) };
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
    expect(v).toEqual({ flagged: [], stanceOk: true, accusesCrime: false });
  });
  it('a body with no "I support" sentence is not refused or rewritten by code', async () => {
    const b = 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore and I want the county to keep one open.';
    queue.push(out({ body: b, opening: 'The drugstore in Lovelock closed in March.' }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.', city: 'Lovelock' }, camp);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { body: string }).body).toContain('A town this size needs a drugstore');
  });
});

describe('the ask in their words', () => {
  const said = 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.';
  const go = async (ask: string) => {
    queue.push(out({ opening: 'The drugstore in Lovelock closed in March.', ask }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp);
    return ((await res.json()) as { ask: string }).ask;
  };
  it('the prompt tells the model to carry a stated request to the reader, then the bill line, and keep statements in the body', async () => {
    await go('Please vote yes on AB 266.');
    expect(systems[0]).toContain('the ask carries it in their words reworded to speak to the reader');
    expect(systems[0]).toContain('A sentence of theirs goes in the ask only when it is itself a request for what they want done.');
    expect(systems[0]).toContain('Wrong: \"Tell him to vote no. Please vote no on H.R. 2290.\"'.replace(/\\"/g, '"'));
    expect(systems[0]).toContain('"They would eat. Please vote yes on SB 147."');
    expect(systems[0]).toContain('The request line itself always begins with "Please" and names the bill.');
  });
  it('keeps an ask that begins with their own sentence', async () => {
    expect(await go('A town this size needs a drugstore. Please vote yes on AB 266.')).toBe('A town this size needs a drugstore. Please vote yes on AB 266.');
  });
  it('a sentence they did not say is not allowed in the ask: the plain request line is built instead, never a rewrite', async () => {
    expect(await go('Every rural family deserves a pharmacy within reach. Please vote yes on AB 266.')).toBe('Please vote yes on AB 266.');
  });
  it('the plain request line still passes alone', async () => {
    expect(await go('Please vote yes on AB 266.')).toBe('Please vote yes on AB 266.');
  });
});

describe('glue phrases trigger the one retry and are never deleted', () => {
  const said = 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.';
  const glued = 'I support AB 266. The drugstore closed in March and now it is 58 miles to the nearest pharmacy, which is exactly what AB 266 would fix. A town this size needs a drugstore.';
  const clean = 'I support AB 266. The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.';
  it('detectGlue sees the shapes and detectAiCadence does not, so nothing is ever stripped for them', async () => {
    const { detectGlue, detectAiCadence } = await import('@/lib/message-quality');
    for (const t of ['which is exactly what he needs', 'What happened in Lovelock is part of a larger pattern.', 'No family should have to drive that far.']) {
      expect(detectGlue(t).length).toBeGreaterThan(0);
      expect(detectAiCadence(t)).toEqual([]);
    }
    expect(detectGlue('The drugstore closed in March.')).toEqual([]);
  });
  it('a glue-only first draft makes ONE draft call: glue starts no retry', async () => {
    queue.push(out({ body: glued, opening: 'The drugstore in Lovelock closed.' }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp);
    expect(systems.filter((x) => x.startsWith('You draft the CORE')).length).toBe(1);
    expect(((await res.json()) as { body: string }).body).toContain('which is exactly');
  });
  it('the prompt names the glue', async () => {
    queue.push(out({ body: clean, opening: 'The drugstore in Lovelock closed.' }));
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp);
    expect(systems[0]).toContain('Do not use "which is exactly" to join a campaign point to their story.');
    expect(systems[0]).toContain('Put the point in its own plain sentence next to the thing it relates to.');
  });
});

describe('subjects through the drafter', () => {
  const said = 'The drugstore here in Lovelock closed in March. It is 58 miles to a pharmacy now. A town this size needs a drugstore.';
  const subj = "Lovelock's drugstore closed, 58 miles to the nearest pharmacy";
  const go = async (c: CoreCampaign) => {
    queue.push(out({ subject: subj, opening: 'The drugstore in Lovelock closed.' }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, c);
    return (await res.json()) as { subject_personal: string | null };
  };
  it('a state campaign keeps the person\'s own subject', async () => {
    expect((await go(camp)).subject_personal).toBe(subj);
  });
  it('a federal campaign is judged by the strict test exactly as before', async () => {
    expect((await go({ ...camp, target_level: 'federal', bill_level: 'federal' })).subject_personal).toBeNull();
    expect((await go({ ...camp, target_level: 'both', bill_level: 'federal' })).subject_personal).toBeNull();
  });
});

describe('a sentence is said once', () => {
  const said = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. A town this size needs a drugstore.';
  it('dropRepeatedSentences removes only an exact copy and keeps at least two sentences', async () => {
    const { dropRepeatedSentences } = await import('@/lib/letter-fidelity');
    expect(dropRepeatedSentences('I hate changing the clocks. My kids are a mess for a week. I support S. 688.', ['I hate changing the clocks.'])).toEqual({ body: 'My kids are a mess for a week. I support S. 688.', removed: ['I hate changing the clocks.'] });
    expect(dropRepeatedSentences('I hate changing the clocks every fall. My kids are a mess. I support S. 688.', ['I hate changing the clocks.']).removed).toEqual([]);
    expect(dropRepeatedSentences('I hate changing the clocks. I support S. 688.', ['I hate changing the clocks.']).removed).toEqual([]);
  });
  it('the opening sentence is not repeated at the front of the body, and no retry is spent on it', async () => {
    const b = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266.';
    queue.push(out({ body: b, opening: 'The drugstore closed in March.' }), JSON.stringify({ unsupported: [], stance_sentence: '', stance_ok: true }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp);
    const j = (await res.json()) as { body: string; opening: string };
    expect(j.opening).toBe('The drugstore closed in March. I live in Lovelock.');
    expect(j.body).toBe('It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266.');
    expect(systems.filter((x) => x.startsWith('You draft the CORE')).length).toBe(1);
  });
  it('the sentence the ask opens with is not also in the body', async () => {
    const b = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. A town this size needs a drugstore. I support AB 266.';
    queue.push(out({ body: b, opening: 'The drugstore in Lovelock closed.', ask: 'A town this size needs a drugstore. Please vote yes on AB 266.' }), JSON.stringify({ unsupported: [], stance_sentence: '', stance_ok: true }));
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp);
    const j = (await res.json()) as { body: string; ask: string };
    expect(j.ask).toBe('A town this size needs a drugstore. Please vote yes on AB 266.');
    expect(j.body).toBe('The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266.');
  });
});

describe('where they live is said once', () => {
  const said = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. A town this size needs a drugstore.';
  const b = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266.';
  it('is added to the opening when the letter says it nowhere', async () => {
    queue.push(out({ body: b, opening: 'The drugstore closed in March.' }), JSON.stringify({ unsupported: [], stance_sentence: '', stance_ok: true }));
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp)).json()) as { opening: string };
    expect(j.opening).toBe('The drugstore closed in March. I live in Lovelock.');
  });
  it('is left alone when the opening or the body already says it', async () => {
    queue.push(out({ body: b, opening: 'The drugstore in Lovelock closed in March.' }), JSON.stringify({ unsupported: [], stance_sentence: '', stance_ok: true }));
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp)).json()) as { opening: string };
    expect(j.opening).toBe('The drugstore in Lovelock closed in March.');
  });
});

describe('the ask compares their words without apostrophes or case', () => {
  it('an ask with "don\'t" is theirs when they typed "dont"', async () => {
    const { askBorrowedSentences } = await import('@/lib/letter-fidelity');
    expect(askBorrowedSentences("I don't want to drop the subsidy families. Please vote yes on AB 266.", 'i dont want to drop the subsidy families')).toEqual([]);
    expect(askBorrowedSentences("Todos los ni\u00f1os necesitan un m\u00e9dico. Please vote yes on AB 266.", 'todos los ninos necesitan un medico')).toEqual([]);
    expect(askBorrowedSentences('Every family deserves a pharmacy. Please vote yes on AB 266.', 'i dont want to drop the subsidy families').length).toBe(1);
  });
});

describe('the first fact stays the opening', () => {
  const said = 'We put solar panels on our house in Minden in 2021. The net metering change would cut what we get paid for power. We were told the panels pay for themselves in nine years.';
  const solar: CoreCampaign = { ...camp, headline: 'Protect rooftop solar', description: 'Ask legislators to oppose AB 266 on net metering.', direction: 'oppose', bill_ref: 'AB 266', ask: 'Vote no on AB 266.' };
  const judge = JSON.stringify({ unsupported: [], stance_sentence: '', stance_ok: true });
  it('a body sentence that only restates the opening is dropped from the body, and the opening is kept', async () => {
    const b = 'We put solar panels on our house in Minden in 2021. The net metering change would cut what we get paid for power. We were told the panels pay for themselves in nine years. I oppose AB 266.';
    queue.push(out({ body: b, opening: 'We put solar panels on our house in Minden in 2021.', ask: 'Please vote no on AB 266.' }), judge);
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Minden' }, solar)).json()) as { opening: string; body: string };
    expect(j.opening).toBe('We put solar panels on our house in Minden in 2021.');
    expect(j.body).not.toContain('We put solar panels');
  });
  it('does not add "I live in <city>." when the body already names the city', async () => {
    const b = 'The net metering change would cut what we get paid for power. We put solar panels on our house in Minden in 2021. We were told the panels pay for themselves in nine years. I oppose AB 266.';
    queue.push(out({ body: b, opening: 'The net metering change would cut what we get paid for power.', ask: 'Please vote no on AB 266.' }), judge);
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Minden' }, solar)).json()) as { opening: string };
    expect(j.opening).not.toMatch(/I live in Minden/);
  });
});

describe('round two: glue, reasons, asks, repeated points', () => {
  it('detectGlue catches what the prompt bans', async () => {
    const { detectGlue } = await import('@/lib/message-quality');
    for (const t of [
      'Providers get paid only for days a child is present, so a week like that costs her the full payment.',
      "That's exactly what the bill fixes.", 'That is exactly the problem.', 'That is exactly what happened to us.',
      'The squeeze is part of why small shops close.', 'The cuts land on us, and families like mine are already feeling that pressure.',
    ]) expect(detectGlue(t).length).toBeGreaterThan(0);
    expect(detectGlue('I was late, so I walked. The drugstore closed in March.', 'I was late, so I walked')).toEqual([]);
    expect(detectGlue('The drugstore closed in March, so that I could not get pills.')).toEqual([]);
  });
  it('the prompt carries the new lines', async () => {
    queue.push(out({ opening: 'The drugstore in Lovelock closed in March.' }));
    await run('Lovelock');
    const s = systems[0];
    expect(s).toContain('State the position without a reason unless the constituent gave that reason. Never write "I support X because" followed by a reason of your own.');
    expect(s).toContain('Do not end a sentence with a clause that draws a conclusion for the reader');
    expect(s).toContain('"so a week like that costs her the full payment"');
    expect(s).toContain('State each campaign point once.');
    expect(s).toContain('Wrong: "Vote yes on AB 266." on its own');
  });
  it('the claim judge names the reason-for-the-position shape', async () => {
    const { CLAIM_JUDGE_SYSTEM } = await import('@/lib/claim-judge');
    expect(CLAIM_JUDGE_SYSTEM).toContain('I support SB 302 because it reflects that reality');
    expect(CLAIM_JUDGE_SYSTEM).toContain('a position stated with a reason of the drafter\'s own is unsupported');
  });
  it('a trailing "I support X because <invented reason>" flagged by the judge uses the one redraft', async () => {
    const said = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. A town this size needs a drugstore.';
    const bad = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266 because it reflects that reality.';
    const good = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266.';
    queue.push(out({ body: bad, opening: 'The drugstore in Lovelock closed in March.' }), JSON.stringify({ unsupported: [{ sentence: 'I support AB 266 because it reflects that reality.', part: 'reason for the position' }], stance_sentence: 'I support AB 266 because it reflects that reality.', stance_ok: true }), out({ body: good, opening: 'The drugstore in Lovelock closed in March.' }));
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp)).json()) as { body: string };
    expect(j.body).not.toContain('because it reflects');
  });
});

describe('an ask that says the request twice', () => {
  it('is replaced by the plain request line', async () => {
    const said = 'The drugstore closed in March and now it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.';
    queue.push(out({ opening: 'The drugstore in Lovelock closed in March.', ask: 'Vote yes on AB 266. Please vote yes on AB 266.' }));
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp)).json()) as { ask: string };
    expect(j.ask).toBe('Please vote yes on AB 266.');
  });
});


describe('round three', () => {
  const said = 'The drugstore closed in March. It is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. A town this size needs a drugstore.';
  const judge = JSON.stringify({ unsupported: [], stance_sentence: '', stance_ok: true });
  it('every correction note ends with the standing line', async () => {
    const { STANDING_NOTE } = await import('@/lib/core-draft');
    const dashed = 'The drugstore closed in March \u2014 it is 58 miles to a pharmacy now. I do not drive at night anymore and my wife needs her pills every month. I support AB 266.';
    queue.push(out({ body: dashed, opening: 'The drugstore in Lovelock closed.' }), judge, out({ body, opening: 'The drugstore in Lovelock closed.' }));
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, city: 'Lovelock' }, camp);
    const retry = systems.filter((x) => x.startsWith('You draft the CORE')).slice(1);
    expect(retry.length).toBeGreaterThan(0);
    for (const r of retry) expect(r.endsWith(STANDING_NOTE)).toBe(true);
    expect(STANDING_NOTE).toContain('Do not pass a verdict on an opposing argument.');
  });
  it('an ask whose lead sentence is already inside a body sentence falls back to the plain request line', async () => {
    const fam: CoreCampaign = { ...camp, headline: 'Paid family leave', description: 'Ask legislators to support SB 219.', bill_ref: 'SB 219', ask: 'Vote yes on SB 219.' };
    const b = 'I run a small shop and two of my people had babies last year. Right now Nevada has no paid family leave program at all, so a state fund is the only way we can offer it. I support SB 219 and I think about it every payroll.';
    queue.push(out({ body: b, opening: 'I run a small shop in Elko.', ask: 'A state fund is the only way we can offer it. Please vote yes on SB 219.' }), judge);
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'I run a small shop and two of my people had babies last year. A state fund is the only way we can offer it.', city: 'Elko' }, fam)).json()) as { ask: string };
    expect(j.ask).toBe('Please vote yes on SB 219.');
  });
  it('the prompt carries the thin-input, kids and position lines', async () => {
    queue.push(out({ opening: 'The drugstore in Lovelock closed.' }));
    await run('Lovelock');
    const s = systems[0];
    expect(s).toContain('WHEN THE CONSTITUENT SAID VERY LITTLE, write a very short letter. Say each thing they said once.');
    expect(s).toContain('"Kids" never becomes "my kids"');
    expect(s).toContain('If the position is not stated naturally in their story, leave it out of the body; the ask states it.');
  });
  it('"my kids" from "kids cant do homework" is an identity claim and gets its one retry', async () => {
    const { detectUnsupportedIdentityClaims } = await import('@/lib/message-quality');
    expect(detectUnsupportedIdentityClaims('The internet is bad and my kids can\'t do homework on it.', 'The internet here is bad. kids cant do homework on it')).toContain('parent');
    expect(detectUnsupportedIdentityClaims('Kids can\'t do homework on it.', 'kids cant do homework on it')).toEqual([]);
    const thin = 'The internet here is bad. kids cant do homework on it';
    const camp2: CoreCampaign = { ...camp, headline: 'Rural broadband', description: 'Ask legislators to support AB 266 for rural internet.', bill_ref: 'AB 266' };
    const bad = 'The internet here is bad and my kids cannot do homework on it. I support AB 266. Rural broadband should reach every home in the county that wants it.';
    const good = 'The internet here is bad. Kids cannot do homework on it. I support AB 266 because rural broadband should reach every home in the county that wants it, and the county is where I live and where I write from today.';
    queue.push(out({ body: bad, opening: 'The internet here is bad.' }), judge, out({ body: good, opening: 'The internet here is bad.' }));
    const j = (await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: thin, city: 'Eureka' }, camp2)).json()) as { body: string };
    expect(j.body).not.toContain('my kids');
  });
});
