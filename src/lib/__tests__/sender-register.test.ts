import { describe, it, expect, vi, beforeEach } from 'vitest';

const systems: string[] = [];
const queue: string[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return { ...actual, callClaude: vi.fn(async (system: string, _u?: string, _m?: number, o: { feature?: string } = {}) => { if (o.feature === 'person-stance') return '{}'; systems.push(system); return queue.shift() ?? ''; }) };
});
import { senderRegister, registerNote } from '@/lib/sender-register';
import { draftCoreMessage, type CoreCampaign } from '@/lib/core-draft';

describe('senderRegister', () => {
  it('sees contractions with or without the apostrophe', () => {
    expect(senderRegister(['I wont call the city again, I can tell you that.']).contractions).toBe(true);
    expect(senderRegister(["I'm 74 and I don't like it."]).contractions).toBe(true);
  });
  it('a person who writes none gets none', () => {
    const r = senderRegister(['The drugstore closed in March. It is 58 miles to the nearest pharmacy. I do not drive at night.']);
    expect(r.contractions).toBe(false);
    expect(registerNote(r)).not.toMatch(/contraction/i);
    expect(registerNote(r)).toContain('Fix spelling and apostrophes only.');
  });
  it('the median sentence length is theirs', () => {
    expect(senderRegister(['It closed. It was 58 miles away and I do not drive at night. Nobody came.']).medianSentenceWords).toBe(2);
    expect(senderRegister(['One sentence only here.']).medianSentenceWords).toBe(0);
  });
  it('keeps up to three of their own short phrases, a figure or first-person verb with a concrete noun', () => {
    const r = senderRegister(['The drugstore closed in March. I drive 58 miles to the nearest pharmacy. My heater was out 7 weeks, and my power bill hit $310. I lost my job at the mill. Anyway.']);
    expect(r.phrases.length).toBeGreaterThan(0);
    expect(r.phrases.length).toBeLessThanOrEqual(3);
    for (const p of r.phrases) expect('The drugstore closed in March. I drive 58 miles to the nearest pharmacy. My heater was out 7 weeks, and my power bill hit $310. I lost my job at the mill. Anyway.').toContain(p);
    expect(r.phrases.some((p) => /58 miles/.test(p))).toBe(true);
  });
  it('a bare "no thats it" yields no phrase and no length', () => {
    const r = senderRegister(['no thats it']);
    expect(r.phrases).toEqual([]);
    expect(r.medianSentenceWords).toBe(0);
    expect(r.contractions).toBe(true);
  });
  it('never asks to expand or formalise', () => {
    const n = registerNote(senderRegister(["I can't afford it. I won't call again."]));
    expect(n).not.toMatch(/formal|expand|do not use contractions/i);
    expect(n).toContain('Keep their contractions.');
  });
});

describe('the register note is computed only from the person\'s own turns', () => {
  const camp: CoreCampaign = { headline: "Don't close the drugstore, it's 58 miles", description: "Ask legislators to support AB 266. Let's keep a pharmacy open, they're vital.", direction: 'support', message_template: "Nevada has lost 31 independent pharmacies since 2019.\nWe can't wait.", is_official: false, bill_ref: 'AB 266', bill_title: null, ask: 'Vote yes on AB 266.', bill_level: 'state', target_level: 'state' };
  const out = JSON.stringify({ body: 'I support AB 266. The drugstore closed in March and it is 58 miles to the nearest pharmacy. A town this size needs a drugstore.', subject: 'AB 266', opening: '', standing: '', ask: 'Please vote yes on AB 266.', jurisdiction_reason: 'State.', federal_chamber: 'both', jurisdiction: { federal: 0, state: 2, local: 0 } });
  beforeEach(() => { systems.length = 0; queue.length = 0; });
  it('campaign contractions and numbers never reach the note; the guide\'s lines do not either', async () => {
    queue.push(out);
    const interview = [{ role: 'assistant' as const, content: "What happened? Don't leave anything out, we've got 99 minutes." }, { role: 'user' as const, content: 'The drugstore closed in March. It is 58 miles to the nearest pharmacy. I do not drive at night.' }];
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: interview[1].content, interview }, camp);
    const sys = systems[0];
    expect(sys).toContain('Write the whole letter the way this person writes.');
    expect(sys).not.toContain('Keep their contractions.');
    const note = sys.slice(sys.indexOf('Write the whole letter the way this person writes.'), sys.indexOf('Fix spelling and apostrophes only.'));
    expect(note).not.toMatch(/99 minutes|31 independent|since 2019/);
  });
  it('a person who writes contractions gets the instruction and their phrase', async () => {
    queue.push(out);
    const said = "The drugstore closed in March and I wont drive 58 miles at night. Dale knew what everybody took.";
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: said }, camp);
    expect(systems[0]).toContain('Keep their contractions.');
    expect(systems[0]).toContain('Keep these phrases as they wrote them:');
    expect(systems[0]).toMatch(/58 miles/);
  });
});

describe('numbers stay whole in a kept phrase', () => {
  it('never splits between digits', () => {
    const a = senderRegister(['We lost about $2,100 on the roof last year. Anyway.']);
    const b = senderRegister(['If it passes we would lose roughly $90,000 in grants.']);
    for (const r of [a, b]) for (const p of r.phrases) expect(p).not.toMatch(/\$\d{1,2}$|\$\d{1,2}\s/);
    expect([...a.phrases, ...b.phrases].some((p) => /\$2,100/.test(p) || /\$90,000/.test(p))).toBe(true);
    expect([...a.phrases, ...b.phrases].join(' ')).not.toMatch(/lost about \$2\b(?!,)/);
  });
});
