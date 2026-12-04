/**
 * The claim check: five kinds of added claim (aside, cause, verdict or "does not", effect of the bill, feeling), found by a pre-filter,
 * judged by one call, answered with one named-sentence redraft. The exact sentences come from the 2026-12-04 letters check. The model is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

let mains: string[] = [];
let checkReply = '{"verdicts":[]}';
const log: { feature: string; system: string; user: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      log.push({ feature: opts.feature ?? 'unlabeled', system, user });
      if (opts.feature === 'point-check') return 'YES';
      if (opts.feature === 'claim-check') return checkReply;
      return mains.length > 1 ? mains.shift()! : mains[0];
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { claimCandidates, claimRetryNote, parseClaimVerdicts, lostAgainst } from '@/lib/claim-check';
import { parseTalkingPoints } from '@/lib/talking-points';

const out = (o: Record<string, unknown>) => JSON.stringify({ subject: 'x', opening: 'I am writing as your constituent about bees.', ask: 'Please vote yes on AB 162.', jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...o });
const campaign = {
  is_official: false, direction: 'support', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all',
  headline: 'Limit neonicotinoid pesticides', description: 'Ask your legislators to support AB 162, which limits retail sales of neonicotinoid pesticides.', bill_ref: 'AB 162', ask: 'Vote yes on AB 162.',
  message_template: 'Beekeepers in the United States lost about half of their colonies last year.\nNeonicotinoids stay in a plant\'s pollen and nectar for months after they are applied.\nAB 162 keeps the products available to licensed applicators for farm use.',
};
const points = parseTalkingPoints(campaign.message_template);
const said = 'I taught shop for thirty years. I run 85 hives out here in Fallon and I lost 37 of them in about three weeks. My neighbor sprayed his trees while they were blooming and the lab found imidacloprid in my dead bees. That cost me $7,000.';
const src = { supporter: said, material: `${campaign.headline}\n${campaign.description}`, points, billRef: 'AB 162' };

describe('the pre-filter finds each sentence from the report', () => {
  const cases: [string, string, string][] = [
    ['A', 'I lost 37 of them in about three weeks, and I do not mean by the bees, as I used to tell my shop students.', 'as I used to'],
    ['B', 'Neonicotinoids stay in pollen for months, which is exactly why a neighbor spraying blooming trees can wipe out a commercial operation down the road.', 'which is exactly why'],
    ['C', 'AB 162 gives homeowners a way to add housing without taking anything away from cities.', 'without taking anything away'],
    ['C', 'The money comes from a separate fund, so the objection that it opens the door to unsafe modifications does not hold.', 'does not hold'],
    ['C', 'That is a significant expansion of the personal data those companies hold, with no guarantee it stays secure.', 'with no guarantee'],
    ['D', 'The bill also makes recovery from donation count for job-protected medical leave, so donors would not have to absorb unpaid weeks the way I did.', ''],
    ['C', 'Backyard homes are a straightforward way to add housing without displacing anyone.', 'without displacing'],
    ['C', 'Others say the bill takes zoning away from cities, and that is not what AB 287 does.', 'not what AB 287 does'],
    ['C', 'S. 1877 does not change that.', 'does not change'],
    ['E', 'The utility asked to cut the credit, which is what worries me.', 'worries me'],
    ['E', 'The utility asked to cut the credit, and that is what concerns me.', 'concerns me'],
  ];
  for (const [hint, sentence, trigger] of cases) {
    it(`${hint}: ${sentence.slice(0, 50)}`, () => {
      const c = claimCandidates(sentence, { supporter: 'I gave a kidney. The last two weeks were unpaid. I am not sure about the credit.', material: 'AB 162 protects donors with job-protected medical leave.', points: [], billRef: 'AB 162' });
      expect(c.length).toBe(1);
      expect(c[0].hint).toBe(hint);
      if (trigger) expect(c[0].trigger.toLowerCase()).toContain(trigger.toLowerCase());
    });
  }
  it('a plain letter has no candidates, so it costs nothing extra', () => {
    expect(claimCandidates('I support AB 162. I run 85 hives in Fallon and lost 37 of them. AB 162 keeps the products available to licensed applicators for farm use.', src)).toEqual([]);
  });
  it('a worry the person said in their own words is not a candidate', () => {
    expect(claimCandidates('The price keeps rising, which worries me.', { ...src, supporter: 'The price worries me a lot.' })).toEqual([]);
  });
  it('a sentence that restates a point is not a candidate for D', () => {
    expect(claimCandidates('AB 162 would keep the products available to licensed applicators for farm use.', src)).toEqual([]);
  });
});

describe('parse and compare', () => {
  it('a missing or unreadable verdict counts as supported', () => {
    const c = claimCandidates('That is what concerns me.', src);
    expect(parseClaimVerdicts(null, c)[0].verdict).toBe('supported');
    expect(parseClaimVerdicts({ verdicts: [{ i: 1, verdict: 'unsupported', class: 'E', reason: 'x' }] }, c)[0]).toMatchObject({ verdict: 'unsupported', cls: 'E' });
  });
  it('the note quotes the sentence and says what to do', () => {
    const note = claimRetryNote([{ sentence: 'That is what concerns me.', verdict: 'unsupported', cls: 'E', reason: '' }]);
    expect(note).toContain('"That is what concerns me."');
    expect(note).toMatch(/Remove the feeling/);
  });
  it('a redraft that loses a point or a figure is worse', () => {
    expect(lostAgainst({ body: points.join(' '), lostFigures: [] }, { body: points[0], lostFigures: [] }, points).length).toBe(2);
    expect(lostAgainst({ body: points.join(' '), lostFigures: [] }, { body: points.join(' '), lostFigures: ['$7,000'] }, points)).toEqual(['fact: $7,000']);
    expect(lostAgainst({ body: points.join(' '), lostFigures: [] }, { body: points.join(' '), lostFigures: [] }, points)).toEqual([]);
  });
});

const first = 'I support AB 162. I run 85 hives out here in Fallon and lost 37 of them in about three weeks. My neighbor sprayed his trees while they were blooming and the lab found imidacloprid in my dead bees, and that cost me $7,000. Beekeepers in the United States lost about half of their colonies last year. Neonicotinoids stay in a plant\'s pollen and nectar for months after they are applied, which is exactly why a neighbor spraying blooming trees can wipe out a commercial operation down the road. AB 162 keeps the products available to licensed applicators for farm use.';
const fixed = first.replace(', which is exactly why a neighbor spraying blooming trees can wipe out a commercial operation down the road', ', and my neighbor sprayed blooming trees');
const run = async () => {
  const lines = [said];
  const interview = [{ role: 'assistant' as const, content: 'To start: when it comes to neonicotinoid pesticides, how does it affect you?' }, { role: 'user' as const, content: said }];
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: lines.join(' '), interview } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as { body: string } };
};
const count = (f: string) => log.filter((l) => l.feature === f).length;

beforeEach(() => {
  mains = [];
  log.length = 0;
  checkReply = '{"verdicts":[]}';
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('the retry', () => {
  it('a "which is exactly why" the person supported is left alone: one check, no redraft', async () => {
    checkReply = '{"verdicts":[{"i":1,"verdict":"supported","class":null,"reason":"the person gave the cause"}]}';
    mains = [out({ body: first })];
    const r = await run();
    expect(r.json.body).toContain('which is exactly why');
    expect(count('claim-check')).toBe(1);
    expect(log.filter((l) => l.feature === 'core-message').length).toBe(1);
  });
  it('an unsupported cause is named in one redraft, and the redraft ships when it keeps everything', async () => {
    checkReply = '{"verdicts":[{"i":1,"verdict":"unsupported","class":"B","reason":"a mechanism nobody gave"}]}';
    mains = [out({ body: first }), out({ body: fixed })];
    const r = await run();
    const drafts = log.filter((l) => l.feature === 'core-message');
    expect(drafts.length).toBe(2);
    expect(drafts[1].system).toContain('which is exactly why a neighbor spraying blooming trees');
    expect(count('claim-check')).toBe(1);
    expect(r.json.body).not.toContain('exactly why');
  });
  it('the first draft is kept when the redraft loses a point', async () => {
    checkReply = '{"verdicts":[{"i":1,"verdict":"unsupported","class":"B","reason":"x"}]}';
    const worse = fixed.replace(' Beekeepers in the United States lost about half of their colonies last year.', '');
    mains = [out({ body: first }), out({ body: worse })];
    const r = await run();
    expect(r.json.body).toContain('which is exactly why');
    expect(r.json.body).toContain('lost about half of their colonies');
  });
  it('the first draft is kept when the redraft loses a figure of theirs', async () => {
    checkReply = '{"verdicts":[{"i":1,"verdict":"unsupported","class":"B","reason":"x"}]}';
    const worse = fixed.replace(', and that cost me $7,000', '');
    mains = [out({ body: first }), out({ body: worse })];
    const r = await run();
    expect(r.json.body).toContain('$7,000');
    expect(r.json.body).toContain('exactly why');
  });
  it('never more than one redraft, even when the redraft still has a candidate', async () => {
    checkReply = '{"verdicts":[{"i":1,"verdict":"unsupported","class":"B","reason":"x"}]}';
    mains = [out({ body: first }), out({ body: first })];
    const r = await run();
    expect(r.status).toBe(200);
    expect(count('claim-check')).toBe(1);
    expect(log.filter((l) => l.feature === 'core-message').length).toBe(2);
  });
  it('a failed check call ships the letter as written', async () => {
    checkReply = 'not json';
    mains = [out({ body: first })];
    const r = await run();
    expect(r.json.body).toContain('exactly why');
    expect(log.filter((l) => l.feature === 'core-message').length).toBe(1);
  });
  it('a letter with no candidate makes no check call', async () => {
    mains = [out({ body: fixed })];
    await run();
    expect(count('claim-check')).toBe(0);
  });
});

describe('the drafting prompt carries the five instructions', () => {
  it('says them in plain words', async () => {
    mains = [out({ body: fixed })];
    await run();
    const sys = log.find((l) => l.feature === 'core-message')!.system;
    for (const re of [/WHAT THE BILL DOES/, /OPPOSING ARGUMENT/, /WHY SOMETHING HAPPENS/, /FEELINGS AND BELIEFS/, /ASIDES/]) expect(sys).toMatch(re);
  });
});
