/**
 * Round 5: the checks that run after the model's draft keep the weave and never delete a point. Every case is taken from the
 * round-four letters (the raw model outputs are in fixtures/round4-letters.json): letters 2 and 14 differed between two drafts of
 * the same transcript only because of code, and 3, 7, 12 lost a weaving clause or a point to it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from './fixtures/round4-letters.json';

let mainQueue: string[] = [];
let translateEn = '';
let translateEs = '';
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'YES'; // the worst case: a judge that says yes to a letter that lacks the point
      if (opts.feature === 'translate-story') return translateEn;
      if (opts.feature === 'translate-letter-es') return translateEs;
      return mainQueue.length > 1 ? mainQueue.shift()! : mainQueue[0];
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { parseTalkingPoints, talkingPointCoverage, appendMissingPoints } from '@/lib/talking-points';
import { inventedSpecifics, stripCadence, stripCadenceDetailed, collapsedByChecks, restoreLostPoints, trimToClean, stripLetterProblems, letterProblems, type LetterContext } from '@/lib/letter-fidelity';
import { standingFromPhrase } from '@/lib/letter-fidelity';
import { detectUnsupportedIdentityClaims } from '@/lib/message-quality';

type Fx = { id: string; campaign: Record<string, unknown>; personalWhy: string; interview: { role: 'user' | 'assistant'; content: string }[]; drafts: string[]; cheap: string[]; stance?: string };
const FX = fixtures as unknown as Record<string, Fx>;

const run = async (key: string, mains: number[]) => {
  const f = FX[key];
  mainQueue = mains.map((i) => f.drafts[i]);
  const res = await draftCoreMessage({ campaignSlug: 'eval', personalWhy: f.personalWhy, interview: f.interview } as never, f.campaign as never);
  return { status: res.status, json: (await res.json()) as { body: string; opening: string; ask: string } };
};
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

beforeEach(() => {
  mainQueue = [];
  translateEn = FX['14B'].drafts[0];
  translateEs = FX['14B'].drafts[3];
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('letter 2 (a terse person, one point): neither draft loses its point or collapses', () => {
  const point = parseTalkingPoints(String(FX['02B'].campaign.message_template));
  // Draft B of round four: the model's own wording "...get nothing back, and that is exactly what happened to me" was read as a false personal anecdote
  // because he never wrote the word "happened", the sentence was deleted, and the letter shipped at 31 words without its only point.
  for (const [label, key, mains] of [['draft A, as the model wrote it', '02A', [0, 1, 2]], ['draft B, first output', '02B', [0]], ['draft B, the later outputs', '02B', [1, 2]]] as const) {
    it(label, async () => {
      const r = await run(key, [...mains]);
      expect(r.status).toBe(200);
      expect(talkingPointCoverage(r.json.body, point).covered).toEqual(point);
      expect(r.json.body).toMatch(/December 2024/);
      expect(r.json.body).toMatch(/My food stamps got stolen/);
      expect(words(r.json.body)).toBeGreaterThanOrEqual(30);
    });
  }
  it('"that is exactly what happened to me" after "my food stamps got stolen" is his own event, not an invented anecdote', () => {
    expect(detectUnsupportedIdentityClaims('Families get nothing back, and that is exactly what happened to me.', 'my food stamps got stolen')).toEqual([]);
    expect(detectUnsupportedIdentityClaims('Families get nothing back, and that is exactly what happened to me.', 'Members of Congress should not be trading stocks. I just think it is wrong.')).toEqual(['personal connection / anecdote']);
  });
  it('when every attempt fails and the repair deletes the point sentence, the model\'s sentence goes back without the unsupported clause', async () => {
    const bad = JSON.stringify({ body: 'I support S. 1408. My food stamps got stolen. Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back, and my friends who struggled with it lost everything too.', subject: 'x', opening: 'I am writing as your constituent about SNAP benefits stolen by card skimmers.', ask: 'Please cosponsor S. 1408.', jurisdiction: { federal: 2, state: 0, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both' });
    mainQueue = [bad];
    const f = FX['02B'];
    const res = await draftCoreMessage({ campaignSlug: 'eval', personalWhy: f.personalWhy, interview: f.interview } as never, f.campaign as never);
    const j = (await res.json()) as { body: string };
    expect(j.body).toMatch(/Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back\./);
    expect(j.body).not.toMatch(/friends/);
    expect(talkingPointCoverage(j.body, point).covered).toEqual(point);
  });
});

describe('letter 14 (Spanish writer): her own sentence and the point it leads to stay', () => {
  for (const [label, key, mains] of [['draft A', '14A', [1, 2]], ['draft B, the output code damaged', '14B', [2]], ['draft B, the first output', '14B', [1]]] as const) {
    it(label, async () => {
      const r = await run(key, [...mains]);
      expect(r.status).toBe(200);
      const b = r.json.body;
      expect(b).toMatch(/recover/);
      expect(b).toMatch(/up to three times what they paid/);
      expect(b).toMatch(/more than 300 complaints/);
      expect(b).toMatch(/\$900/);
      expect(b).toMatch(/\$3,500/);
      expect(words(b)).toBeGreaterThan(90);
      // The sentence "AB 418 would do exactly that:" never follows something other than the law she asked for.
      const ss = b.split(/(?<=[.!?])\s+/);
      const at = ss.findIndex((s) => /exactly that|does that/.test(s));
      if (at >= 0) expect(ss[at - 1]).toMatch(/law/);
    });
  }
});

describe('letters 3, 7, 12: the weaving clause is kept', () => {
  it('7 B: the tie to her worry about pickup times stays', async () => {
    const r = await run('07B', [0]);
    expect(r.json.body).toMatch(/I'd want to understand what that means for pickup times/);
    expect(r.json.body).toMatch(/younger daughter/);
  });
  it('12 A: S. 1290 stays in the sentence the model wrote, not pasted as a loose paragraph', async () => {
    const r = await run('12A', [0]);
    expect(r.json.body).toMatch(/S\. 1290 carries the same solution in the Senate/);
    expect(r.json.body.split(/\n\s*\n/).some((p) => p.trim() === 'S. 1290 is the same bill in the Senate.')).toBe(false);
  });
  it('7, replay: a clause that holds her own words ("it is not just about the high schoolers") is not cut as a self-claim', () => {
    const pts = ['The proposal keeps bus routes within the current budget by swapping the high school and elementary schedules.'];
    const ctx: LetterContext = { supporter: "I'm worried about who would pick up my younger daughter at 1:45. It's not just about the high schoolers.", material: pts.join('\n'), points: pts };
    const s = 'The proposal swaps the high school and elementary schedules and keeps bus routes within the current budget, which could address part of what I am concerned about, but it is not just about the high schoolers.';
    expect(stripLetterProblems(s, ctx)).toBe(s);
  });
  it('1 B, 4 B, 10 A, 11 B: no connecting clause without a specific is cut', async () => {
    for (const [key, mains, kept] of [['01B', [0], /which would make it possible to stop safely when the law says I have to/], ['10A', [0], /so there is accountability when the state falls short/], ['11B', [0], /so this is a targeted limit, not a sweeping restriction/]] as const) {
      const r = await run(key, [...mains]);
      expect(r.json.body, key).toMatch(kept);
    }
  });
});

describe('the specifics check: only a number, date, name, quotation or statistic nobody gave is cut', () => {
  const ctx: LetterContext = { supporter: 'I drive a truck out of Reno. The $180 ticket was last February near Wells.', material: 'H.R. 2367 sets aside $755 million over three years for truck parking.', billRef: 'H.R. 2367', points: ['H.R. 2367 sets aside $755 million over three years for truck parking.'] };
  it('finds an invented number, date, place, organization and quotation', () => {
    expect(inventedSpecifics(', which cost drivers 4,000 hours', ctx)).toContain('4,000');
    expect(inventedSpecifics(', which began on March 3', ctx)).toContain('March');
    expect(inventedSpecifics(', which is why the lot in Elko closed', ctx)).toEqual(['Elko']);
    expect(inventedSpecifics(', which the American Trucking Association opposes', ctx)).toContain('Trucking');
    expect(inventedSpecifics(', and he told me "nobody cares about drivers"', ctx).length).toBeGreaterThan(0);
  });
  it('finds nothing in filler, or in a name the person or the organization used', () => {
    expect(inventedSpecifics(', which would make a real difference for drivers in exactly that situation', ctx)).toEqual([]);
    expect(inventedSpecifics(', which is why I parked near Wells', ctx)).toEqual([]);
    expect(inventedSpecifics(', and that is why H.R. 2367 matters', ctx)).toEqual([]);
  });
  it('a clause with a specific nobody gave is cut off the sentence; a clause without one is left', () => {
    const point = 'H.R. 2367 sets aside $755 million over three years for truck parking';
    expect(stripLetterProblems(`${point}, which is why the lot in Elko closed.`, ctx)).toBe(`${point}.`);
    const filler = `${point}, which would make a real difference for drivers in exactly that situation.`;
    expect(letterProblems(filler, ctx)).toEqual([]);
    expect(stripLetterProblems(filler, ctx)).toBe(filler);
  });
  it('trimToClean cuts a failing clause and keeps the head that stands', () => {
    expect(trimToClean('H.R. 2367 sets aside $755 million over three years for truck parking, and it will cost 9 billion dollars to run.', ctx)).toBe('H.R. 2367 sets aside $755 million over three years for truck parking.');
  });
});

describe('the cadence strip removes only the sentence that has the fault', () => {
  const ctx: LetterContext = { supporter: 'I drive a truck out of Reno and park near Wells twice a month.', material: 'H.R. 2367 sets aside money for truck parking.', points: ['H.R. 2367 sets aside money for truck parking.'] };
  it('never takes the sentence before it', () => {
    const body = 'I park near Wells twice a month. The money is for lots. That is not a small thing, it is the whole problem.';
    const out = stripCadence(body, ctx);
    expect(out).toContain('I park near Wells twice a month. The money is for lots.');
    expect(out).not.toContain('whole problem');
  });
  it('leaves a flagged sentence that carries a point or the writer\'s facts', () => {
    const body = 'I park near Wells twice a month, and that is every single day of my life on the road. H.R. 2367 sets aside money for truck parking.';
    const r = stripCadenceDetailed(body, ctx);
    expect(r.body).toBe(body);
    expect(r.left).toEqual(['I park near Wells twice a month, and that is every single day of my life on the road.']);
  });
  it('leaves a "not X but Y" in the middle of the letter and removes it at the close', () => {
    const mid = 'I park near Wells twice a month. Not a quick errand, not a short inconvenience, but a long haul. The money is for lots.';
    expect(stripCadence(mid, ctx)).toBe(mid);
    const end = 'I park near Wells twice a month. The money is for lots. Not a quick errand, not a short inconvenience, but a long haul.';
    expect(stripCadence(end, ctx)).toBe('I park near Wells twice a month. The money is for lots.');
  });
  it('a two-sentence shape goes together when neither holds anything of the writer\'s', () => {
    const body = 'I park near Wells twice a month. This is not about trucks. It is about people. The money is for lots.';
    expect(stripCadence(body, ctx)).toBe('I park near Wells twice a month. The money is for lots.');
  });
});

describe('the floor against collapse', () => {
  const draft = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} says something plain about the road and the lots.`).join(' ');
  it('a quarter of the words, fewer than two sentences, or under 60 words from a draft over 90', () => {
    expect(collapsedByChecks(draft, draft)).toBe(false);
    expect(collapsedByChecks(draft, draft.split('. ').slice(0, 8).join('. ') + '.')).toBe(true);
    expect(collapsedByChecks('Short body of two. Sentences are here.', 'Short body of two.')).toBe(true);
    const long = Array.from({ length: 10 }, () => 'This sentence runs for exactly ten plain words in a row.').join(' ');
    expect(collapsedByChecks(long, long.split('. ').slice(0, 5).join('. ') + '.')).toBe(true);
  });
  it('a draft whose machine-writing sentences are a third of it is kept, with only the invented specifics removed', async () => {
    const body = 'I support H.R. 2367. I drive a truck out of Reno and park near Wells twice a month. This is not about trucks. It is about people. It is not a small problem, it is the whole problem. H.R. 2367 sets aside $755 million over three years for truck parking, which is why the lot in Elko closed. I got a $180 ticket last February near Wells.';
    mainQueue = [JSON.stringify({ body, subject: 'x', opening: 'I am writing as your constituent about truck parking.', ask: 'Please support H.R. 2367.', jurisdiction: { federal: 2, state: 0, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both' })];
    const f = FX['01B'];
    const res = await draftCoreMessage({ campaignSlug: 'eval', personalWhy: 'I drive a truck out of Reno and park near Wells twice a month. I got a $180 ticket last February near Wells.', interview: [{ role: 'assistant', content: 'What would truck parking change for you?' }, { role: 'user', content: 'I drive a truck out of Reno and park near Wells twice a month. I got a $180 ticket last February near Wells.' }] } as never, { ...f.campaign, message_template: 'H.R. 2367 sets aside $755 million over three years for truck parking.' } as never);
    const j = (await res.json()) as { body: string };
    expect(j.body).toContain('This is not about trucks. It is about people.');
    expect(j.body).not.toContain('Elko');
    expect(j.body).toContain('$180 ticket');
  });
});

describe('a point the checks removed goes back as the model\'s sentence', () => {
  const pts = ['Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back.'];
  const ctx: LetterContext = { supporter: 'my food stamps got stolen', material: pts.join('\n'), points: pts };
  it('restores after the nearest surviving sentence, with the failing clause cut off', () => {
    const draft = 'I support S. 1408. My food stamps got stolen. Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back, and my friends who struggled with it lost everything too.';
    const r = restoreLostPoints('I support S. 1408. My food stamps got stolen.', draft, pts, ctx, 'my food stamps got stolen');
    expect(r.body).toBe('I support S. 1408. My food stamps got stolen. Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back.');
    expect(r.restored).toHaveLength(1);
  });
  it('does nothing when the point is still there', () => {
    const b = 'I support S. 1408. Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back.';
    expect(restoreLostPoints(b, b, pts, ctx, '').restored).toEqual([]);
  });
  it('a point that has to be appended joins the last paragraph, never a loose one of its own', () => {
    expect(appendMissingPoints('First paragraph.\n\nSecond paragraph.', ['The bill is in the Senate too.'])).toBe('First paragraph.\n\nSecond paragraph. The bill is in the Senate too.');
  });
});

describe('other cheap faults from the round-four list', () => {
  it('letter 3: a fragment of what she said is not a standing, so the model\'s opening is not rebuilt from it', () => {
    expect(standingFromPhrase('My kids wait for bus', 'My kids wait for bus in the dark')).toBeNull();
    expect(standingFromPhrase('I run a childcare center', 'I run a childcare center in Reno')?.phrase).toBe('I run a childcare center');
    expect(standingFromPhrase("I've been ranching thirty-one years", "I've been ranching thirty-one years")?.phrase).toBe("I've been ranching thirty-one years");
    expect(standingFromPhrase('My dad served two tours in Iraq', 'My dad served two tours in Iraq')?.kind).toBe('relation');
  });
  it('letter 4: "the manufacturers\' real concerns are already addressed" is a verdict they never gave', () => {
    const pts = ['AB 356 does not touch emissions or safety settings.'];
    const ctx: LetterContext = { supporter: 'My baler threw a code.', material: pts.join('\n'), billRef: 'AB 356', points: pts };
    expect(stripLetterProblems("AB 356 does not touch emissions or safety settings, so the manufacturers' real concerns are already addressed.", ctx)).toBe('AB 356 does not touch emissions or safety settings.');
  });
});
