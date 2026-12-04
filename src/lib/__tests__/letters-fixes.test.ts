/** Independent grading of PR 68 (18 new people): doubt about a date is not doubt about the bill, self-claim tails, model-read standing, subjects. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queue: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return { ...actual, callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => (opts.feature === 'point-check' ? 'YES' : queue.length > 1 ? queue.shift()! : queue[0])) };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { statedDoubt, standingFromPhrase, stripLetterProblems, letterProblems, type LetterContext } from '@/lib/letter-fidelity';
import { reorderBlock, weavePlan } from '@/lib/letter-weave';

const out = (o: Record<string, unknown>) => JSON.stringify({ jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...o });
const base = { is_official: false, direction: 'support', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' };
const G = { role: 'assistant' as const, content: 'To start: how does it affect you?' };
const run = async (campaign: object, lines: string[]) => {
  const interview = lines.flatMap((l, i) => [i === 0 ? G : { role: 'assistant' as const, content: 'What else?' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: lines.join('\n'), interview } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as Record<string, string | null> };
};
beforeEach(() => { queue.length = 0; });

describe('1: doubt counts only when it is about the measure', () => {
  const doubtful = [
    "I'm not totally sure about this but my daughter is on her phone all day",
    "I'm not sure this is a good idea, honestly",
    "I don't know if a ban is the right move",
    "I have mixed feelings about it",
    "I'm not sure it would be enough on its own",
    "I'm not sure the bill goes far enough",
    "I'm a little worried the ordinance would not work for students like me",
    "Part of me thinks this proposal could help, but I'm not certain",
    "I'm on the fence about the cap",
    "I worry this law would not help people who rent rooms",
    "I'm not totally convinced it will fix the problem",
  ];
  const notDoubt = [
    "I think it was around March, I'm not certain",
    "I'm not sure of an exact number",
    "I'm not sure how many times it happened, maybe four",
    "I don't know if it was in May or June",
    "I'm not certain what year they sent the letter",
    "It cost me about $400 I think, but I'm not sure",
    "I'm unsure of the date, sometime last winter",
    "I don't remember exactly, I'm not certain how long we waited",
    "I'm not sure what the amount was, around two hundred",
    "My landlord raised it twice, I'm not sure which month the second time was",
    "I want this to pass. I'm not sure when the vote is.",
    "Mine was shut off after the second notice, I'm not sure how many days later",
  ];
  it.each(doubtful)('doubt: %s', (t) => expect(statedDoubt([t])).not.toBeNull());
  it.each(notDoubt)('no doubt: %s', (t) => expect(statedDoubt([t])).toBeNull());
  it('person 12 and 15 get the campaign\'s plain support', async () => {
    const camp = { ...base, headline: 'Stop utility shutoffs in winter', description: 'Ask your state legislators to support AB 188.', bill_ref: 'AB 188', ask: 'Vote yes on AB 188.', message_template: 'Shutoffs in winter put families at risk.' };
    let sys = '';
    const { callClaude } = await import('@/lib/claude');
    queue.push(out({ body: 'I support AB 188. My power was shut off after a notice I did not get. Shutoffs in winter put families at risk, and I want that stopped for people like me.', subject: 'AB 188', opening: 'I am writing as your constituent about AB 188.', standing: '', ask: 'Please vote yes on AB 188.' }));
    await run(camp, ['My power was shut off last winter. I think it was around March, I\'m not certain.', 'They sent no notice that I saw.']);
    sys = String((callClaude as unknown as { mock: { calls: string[][] } }).mock.calls.at(-1)?.[1] ?? '');
    expect(sys).not.toContain('is not certain');
  });
});

describe('2: a trailing claim about the writer on a point sentence is cut', () => {
  const pts = ['Untreated hearing loss is linked to isolation, falls, and faster cognitive decline.', 'Medicare does not cover hearing aids.'];
  const ctx: LetterContext = { supporter: 'I welded for 37 years and I cannot hear my own grandkids. Medicare would not pay for hearing aids.', material: pts.join('\n'), billRef: 'S. 1845', points: pts };
  it('person 17: "which is a road I can feel myself on" goes, the point stays', () => {
    const s = 'Untreated hearing loss is linked to isolation, falls, and faster cognitive decline, which is a road I can feel myself on.';
    expect(letterProblems(s, ctx)).toHaveLength(1);
    expect(stripLetterProblems(s, ctx)).toBe('Untreated hearing loss is linked to isolation, falls, and faster cognitive decline.');
  });
  it('a tail the person\'s own words support stays', () => {
    const s = 'Medicare does not cover hearing aids, which is why I cannot hear my own grandkids.';
    expect(stripLetterProblems(s, ctx)).toBe(s);
  });
  it('a plain connecting clause that claims nothing about the writer stays', () => {
    const s = 'Medicare does not cover hearing aids, and that number tells me this is not just my situation.';
    expect(stripLetterProblems(s, ctx)).toBe(s);
  });
  it('person 5: the whole sentence is not lost when a claim about the bill fails: the point is cut back to the clause that stands', () => {
    const p = ['The bill requires on-time performance to be reported publicly.'];
    const c: LetterContext = { supporter: 'I sell hand-dyed yarn and my packages are slow.', material: p.join('\n'), points: p };
    const s = 'The bill requires on-time performance to be reported publicly, which would have given my community a voice before the rerouting added days to every package I send.';
    expect(stripLetterProblems(s, c)).toBe('The bill requires on-time performance to be reported publicly.');
  });
  it('a self-claim tail with none of her words in it still goes', () => {
    const p = ['The bill requires on-time performance to be reported publicly.'];
    const c: LetterContext = { supporter: 'I sell hand-dyed yarn and my packages are slow.', material: p.join('\n'), points: p };
    const s = 'The bill requires on-time performance to be reported publicly, which is a road I can feel myself on.';
    expect(stripLetterProblems(s, c)).toBe('The bill requires on-time performance to be reported publicly.');
  });
});

describe('5: the model reads the standing, code only checks it', () => {
  const said = "I've been roofing for 22 years. Smoke days are the worst, I can't see the ridge.";
  it('accepts a phrase whose every word and number is theirs', () => {
    expect(standingFromPhrase("I've been roofing for 22 years", said)?.phrase).toBe("I've been roofing for 22 years");
    expect(standingFromPhrase('I welded for 37 years', 'I welded for 37 years and I cannot hear my own grandkids')?.kind).toBe('role');
    expect(standingFromPhrase('My dad served two tours in Iraq', 'My dad served two tours in Iraq and got sick')?.kind).toBe('relation');
    expect(standingFromPhrase('I volunteer on the hotline at the shelter', 'Most Tuesday nights I volunteer on the hotline at the shelter.')).not.toBeNull();
  });
  it('rejects an event that is not who they are (person 18)', () => {
    expect(standingFromPhrase('my son lost his bus route', 'I used a records request to find out why my son lost his bus route')).toBeNull();
    expect(standingFromPhrase('I filed a public records request', 'I filed a public records request once')).toBeNull();
  });
  it('rejects invented words, numbers, empty or third-person phrases', () => {
    expect(standingFromPhrase("I've been roofing for 30 years", said)).toBeNull();
    expect(standingFromPhrase("I've been a roofing foreman for 22 years", said)).toBeNull();
    expect(standingFromPhrase('', said)).toBeNull();
    expect(standingFromPhrase('The roofer has worked for 22 years', said)).toBeNull();
    expect(standingFromPhrase('I roof', said)).toBeNull();
  });
  const camp = { ...base, headline: 'Smoke days and outdoor workers', description: 'Ask your state legislators to support AB 77.', bill_ref: 'AB 77', ask: 'Vote yes on AB 77.', message_template: 'Wildfire smoke harms outdoor workers.' };
  it('the opening is built from the model\'s standing', async () => {
    queue.push(out({ body: 'I support AB 77. Smoke days are the worst because I cannot see the ridge and I still have to work up there. Wildfire smoke harms outdoor workers, and I think that deserves a real answer from the state.', subject: 'AB 77', opening: 'I am writing as your constituent about smoke.', standing: "I've been roofing for 22 years", ask: 'Please vote yes on AB 77.' }));
    const r = await run(camp, [said]);
    expect(r.json.opening).toBe("I've been roofing for 22 years and I am writing about smoke.");
  });
  it('a standing the person did not say is ignored', async () => {
    queue.push(out({ body: 'I support AB 77. Smoke days are the worst because I cannot see the ridge and I still have to work up there. Wildfire smoke harms outdoor workers, and I think that deserves a real answer from the state.', subject: 'AB 77', opening: 'I am writing as your constituent about smoke.', standing: 'I am a union foreman for 30 years', ask: 'Please vote yes on AB 77.' }));
    const r = await run(camp, [said]);
    expect(r.json.opening).toBe('I am writing as your constituent about smoke.');
  });
});

describe('4: a rebuilt subject is the bill reference or the topic, never a fragment', () => {
  it('person 18 (oppose): "Please oppose SB 412"', async () => {
    const camp = { ...base, direction: 'oppose', headline: 'Stop the records fee bill', description: 'Ask your legislators to oppose SB 412.', bill_ref: 'SB 412', ask: 'Vote no on SB 412.', message_template: 'SB 412 lets agencies charge for public records.' };
    queue.push(out({ body: 'I oppose SB 412. I got my son\'s bus route back because a records request cost me nothing. SB 412 lets agencies charge for public records.', subject: 'Just the one time, for the bus contract, six times longer', opening: 'I am writing as your constituent about SB 412.', standing: '', ask: 'Please vote no on SB 412.' }));
    const r = await run(camp, ['I got my son\'s bus route back because a records request cost me nothing.']);
    expect(r.json.subject).toBe('Please oppose SB 412');
  });
  it('an open weigh-in rebuilds to the topic', async () => {
    const camp = { ...base, is_official: true, direction: null, headline: 'Should the library set e-book price limits?', description: 'The library asks.', bill_ref: null, ask: null, message_template: null };
    queue.push(out({ body: 'I think the library should set limits on what publishers can charge. I buy the e-books for our county library and the prices are high, which makes it hard to serve patrons. It matters to the people who wait on holds.', subject: 'x', opening: 'I buy the e-books for our county library and I am writing about e-books.', standing: 'I buy the e-books for our county library', ask: '' }));
    const r = await run(camp, ['I buy the e-books for our county library and the prices are high. I think the library should set limits.']);
    expect(r.json.subject).toBe('Should the library set e-book price limits?');
  });
});

describe('3: a block is not reordered into a broken paragraph', () => {
  it('a point that the next sentence leans on stays where it is', () => {
    const pts = ['The bill reports on-time performance publicly.', 'It also requires carriers to publish delay causes.', 'Penalties apply for missed targets.'];
    const turns = ['My yarn packages arrive late and I never learn why on-time performance is missed.'];
    const ctx: LetterContext = { supporter: turns.join(' '), material: pts.join('\n'), points: pts };
    const body = 'I want the bill passed. My yarn packages arrive late and I never learn why on-time performance is missed.\n\nThe bill reports on-time performance publicly. It also requires carriers to publish delay causes. Penalties apply for missed targets.';
    const next = reorderBlock(body, weavePlan(pts, turns), ctx);
    expect(next).not.toMatch(/\. It also requires[^.]*\. Penalties[\s\S]*My yarn/);
    expect(next.includes('The bill reports on-time performance publicly. It also requires')).toBe(true);
  });
});
