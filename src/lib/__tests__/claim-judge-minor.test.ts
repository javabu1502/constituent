import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A minor child's name and school: the claim judge lists the sentences that carry them (`names_minor`), and the one existing redraft gets a
 * note to refer to the child by relation. The note folds into the same single redraft as every other judge note. Nothing strips a name.
 */

const calls: { feature?: string; system: string; user: string }[] = [];
let drafts: string[] = [];
let judgeJson: Record<string, unknown> = {};

vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _max: number, opts: { feature?: string } = {}) => {
      calls.push({ feature: opts.feature, system: String(system), user });
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'claim-judge') return JSON.stringify(judgeJson);
      if (opts.feature === 'point-check') return 'NO';
      return drafts.length > 1 ? drafts.shift()! : drafts[0];
    }),
  };
});

import { draftCoreMessage, type CoreCampaign } from '../core-draft';
import { judgeClaims, claimRedraftNote, redraftLoses, CLAIM_JUDGE_SYSTEM, NAMES_MINOR_NOTE } from '../claim-judge';

const CHILD = 'My son Theo is in first grade at Juniper Ridge Elementary in Sparks.';
const LETTER = `${CHILD} He has waited eleven weeks for a speech evaluation. I want the state to fund more evaluators and I support AB1.`;
const REDRAFT = 'My son is in first grade at his elementary school. He has waited eleven weeks for a speech evaluation. I want the state to fund more evaluators and I support AB1.';

describe('the judge prompt and parsing', () => {
  const ask = async (names_minor: unknown, extra: { letter?: string; framing?: string } = {}) => {
    drafts = [JSON.stringify({ unsupported: [], stance_ok: true, ask_is_vote: false, names_minor })];
    judgeJson = { unsupported: [], stance_ok: true, ask_is_vote: false, names_minor };
    return judgeClaims({ personTurns: ['My son Theo is in first grade at Juniper Ridge Elementary in Sparks.'], material: '', position: 'p', letter: extra.letter ?? LETTER, framing: extra.framing });
  };
  beforeEach(() => { calls.length = 0; });

  it('names the field in its JSON line and gives the rule with one exclusion example each', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('"names_minor":["..."]');
    expect(CLAIM_JUDGE_SYSTEM).toContain('the first name or the full name of a child under 18, or the name of that child\'s school or daycare');
    expect(CLAIM_JUDGE_SYSTEM).toContain('unless THE PERSON\'S OWN WORDS ask for them to be included');
    expect(CLAIM_JUDGE_SYSTEM).toContain('an adult child. "My daughter Dana, who is 34, lost her job"');
    expect(CLAIM_JUDGE_SYSTEM).toContain('a child who has died, named in remembrance. "Our son Eli died at nine');
    expect(CLAIM_JUDGE_SYSTEM).toContain('an official or any other adult. "Principal Alvarez');
    expect(CLAIM_JUDGE_SYSTEM).toContain('the sender\'s own name. "My name is Rosa Delgado"');
    expect(CLAIM_JUDGE_SYSTEM).toContain('"My son Theo is in first grade at Juniper Ridge Elementary in Sparks." names a child and his school.');
  });

  it('keeps a listed sentence that is in the letter', async () => {
    const v = await ask([CHILD]);
    expect(v?.namesMinor).toEqual([CHILD]);
  });

  it('keeps a listed sentence that is in the opening or the ask', async () => {
    const v = await ask([CHILD], { letter: 'He has waited eleven weeks for a speech evaluation.', framing: CHILD });
    expect(v?.namesMinor).toEqual([CHILD]);
  });

  it('drops a sentence that is not in the letter, repeats, short strings and non-strings', async () => {
    const v = await ask(['Maya goes to Hillside Primary every day.', CHILD, CHILD, 'Theo', 7, null]);
    expect(v?.namesMinor).toEqual([CHILD]);
  });

  it('accepts objects with a sentence field, and caps the list at 3', async () => {
    const four = ['One two three four five.', 'Six seven eight nine ten.', 'Eleven twelve thirteen.', 'Fourteen fifteen sixteen.'];
    const v = await ask(four.map((sentence) => ({ sentence })), { letter: four.join(' ') });
    expect(v?.namesMinor).toEqual(four.slice(0, 3));
  });

  it('is an empty list when the field is missing or not an array', async () => {
    expect((await ask(undefined))?.namesMinor).toEqual([]);
    expect((await ask('Theo'))?.namesMinor).toEqual([]);
  });
});

describe('the redraft note', () => {
  const verdict = (over = {}) => ({ flagged: [], stanceOk: true, namesMinor: [CHILD], ...over });
  const stance = { verb: 'support' as const, billRef: 'AB1' };

  it('carries the exact instruction and the sentence', () => {
    const note = claimRedraftNote(verdict(), stance);
    expect(note).toContain(NAMES_MINOR_NOTE);
    expect(NAMES_MINOR_NOTE).toBe('Refer to the child by relation (my son, my daughter, my grandchild) and to the school as their school or by its level (his elementary school). Keep everything else they said about the child.');
    expect(note).toContain(`"${CHILD}"`);
  });

  it('is empty when nothing was found', () => {
    expect(claimRedraftNote(verdict({ namesMinor: [] }), stance)).toBe('');
    expect(claimRedraftNote({ flagged: [], stanceOk: true }, stance)).toBe('');
  });

  it('is one text with the other notes in it', () => {
    const note = claimRedraftNote(verdict({ flagged: [{ sentence: 'He waited because the state stalls.', unsupported: 'a cause nobody stated' }], accusesCrime: true }), stance);
    expect(note).toContain('carried a claim');
    expect(note).toContain('stated or implied that a named person or company committed a crime');
    expect(note).toContain(NAMES_MINOR_NOTE);
    expect(note.split(NAMES_MINOR_NOTE).length).toBe(2);
  });
});

describe('redraftLoses does not count a removed child name or school as a loss', () => {
  const ctx = { supporter: LETTER, material: '', points: [] as string[] };
  it('accepts a redraft that dropped the names the judge listed', () => {
    expect(redraftLoses(LETTER, REDRAFT, ctx, [LETTER], [CHILD])).toBeNull();
  });
  it('still counts words of theirs that are not in a listed sentence', () => {
    const lost = 'My son is in first grade at his elementary school. I support AB1.';
    expect(redraftLoses(LETTER, lost, ctx, [LETTER], [CHILD])).not.toBeNull();
  });
});

describe('one redraft in the drafting function', () => {
  const campaign: CoreCampaign = {
    headline: 'Fund speech evaluations', description: 'AB1 funds speech evaluators in public schools.', direction: 'support', message_template: '',
    ask: 'Please vote yes on AB1.', is_official: false, bill_ref: 'AB1', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all',
  };
  const reply = (body: string) => JSON.stringify({ body, subject: 'Eleven weeks for a speech evaluation', opening: 'I live in Sparks and I am writing as your constituent.', ask: 'Please vote yes on AB1.', jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'AB1 is a state bill.', federal_chamber: 'both' });
  const run = async () => {
    const res = await draftCoreMessage({ campaignSlug: 'ab1', personalWhy: `${LETTER}`, interview: [{ role: 'assistant', content: 'What brings you to this?' }, { role: 'user', content: LETTER }] } as never, campaign);
    return { status: res.status, json: (await res.json()) as { body: string } };
  };
  const drafting = () => calls.filter((c) => c.feature === 'core-message');
  beforeEach(() => { calls.length = 0; });

  it('a listed child sentence sends the one redraft with the note, and ships the redraft', async () => {
    judgeJson = { unsupported: [], stance_ok: true, ask_is_vote: false, names_minor: [CHILD] };
    drafts = [reply(LETTER), reply(REDRAFT)];
    const { status, json } = await run();
    expect(status).toBe(200);
    expect(drafting().length).toBe(2);
    expect(drafting()[1].system).toContain(NAMES_MINOR_NOTE);
    expect(drafting()[1].system.split(NAMES_MINOR_NOTE).length).toBe(2);
    expect(calls.filter((c) => c.feature === 'claim-judge').length).toBe(1);
    expect(json.body).not.toContain('Theo');
    expect(json.body).toContain('eleven weeks');
  });

  it('an unsupported claim and a child name share the one redraft and one note', async () => {
    const claim = 'He waited because the state stalls on hiring.';
    const first = `${LETTER} ${claim}`;
    judgeJson = { unsupported: [{ sentence: claim, part: 'a cause nobody stated' }], stance_ok: true, ask_is_vote: false, names_minor: [CHILD] };
    drafts = [reply(first), reply(REDRAFT)];
    await run();
    expect(drafting().length).toBe(2);
    const sys = drafting()[1].system;
    expect(sys).toContain('carried a claim');
    expect(sys).toContain(NAMES_MINOR_NOTE);
    expect(sys.split('YOUR PREVIOUS DRAFT carried').length).toBe(2);
  });

  it('an empty list sends no redraft', async () => {
    judgeJson = { unsupported: [], stance_ok: true, ask_is_vote: false, names_minor: [] };
    drafts = [reply(LETTER)];
    const { json } = await run();
    expect(drafting().length).toBe(1);
    expect(json.body).toContain('Theo');
  });

  it('a redraft that still names the child ships as it is, with nothing stripped and no second redraft', async () => {
    judgeJson = { unsupported: [], stance_ok: true, ask_is_vote: false, names_minor: [CHILD] };
    drafts = [reply(LETTER), reply(LETTER)];
    const { status, json } = await run();
    expect(status).toBe(200);
    expect(drafting().length).toBe(2);
    expect(json.body).toContain('Theo');
    expect(json.body).toContain('Juniper Ridge Elementary');
  });
});
