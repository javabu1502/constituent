import { describe, it, expect } from 'vitest';
import { parseFacts, factListNote, extractStoryFacts, factListEnabled } from '../story-facts';
import { composeStory } from '../story-compose';

describe('the teller\'s facts as a list', () => {
  const reply = JSON.stringify({ facts: [
    { fact: 'I want evening care the subsidy covers.', kind: 'ask', order: 9 },
    { fact: 'I pay a neighbor $40 a night, four nights a week.', kind: 'cost', order: 2 },
    { fact: 'I am a line cook in Reno.', kind: 'who', order: 0 },
    { fact: 'My mother had hip surgery in March.', kind: 'happened', order: 1 },
    { fact: '', kind: 'who', order: 0 },
    { fact: 'Something odd.', kind: 'nonsense', order: 'x' },
  ] });

  it('puts them in the order things happened, the ask last, and drops empty items', () => {
    const facts = parseFacts(reply);
    expect(facts.map((f) => f.fact)).toEqual([
      'I am a line cook in Reno.',
      'Something odd.',
      'My mother had hip surgery in March.',
      'I pay a neighbor $40 a night, four nights a week.',
      'I want evening care the subsidy covers.',
    ]);
    expect(facts[1].kind).toBe('happened');
  });

  it('a reply that is not a list gives no list', () => {
    expect(parseFacts('I could not do that.')).toEqual([]);
    expect(parseFacts('{"facts":"none"}')).toEqual([]);
  });

  it('the note tells the writer to use each item once and that every rule still holds', () => {
    const note = factListNote(parseFacts(reply));
    expect(note).toContain('5 items');
    expect(note).toContain('3. [happened] My mother had hip surgery in March.');
    expect(note).toMatch(/exactly once/);
    expect(note).toMatch(/every rule above still holds/);
    expect(factListNote([])).toBe('');
  });

  it('a failed or slow call gives no list and never throws', async () => {
    expect(await extractStoryFacts('Storyteller: hi', async () => { throw new Error('down'); })).toEqual([]);
    expect(await extractStoryFacts('Storyteller: hi', () => new Promise((r) => setTimeout(() => r(reply), 200)), 20)).toEqual([]);
  });

  it('can be switched off', () => {
    expect(factListEnabled({})).toBe(true);
    expect(factListEnabled({ STORY_FACT_LIST: 'off' })).toBe(false);
  });
});

describe('the writer with a fact list', () => {
  const messages = [
    { role: 'assistant' as const, content: 'Tell us what happened.' },
    { role: 'user' as const, content: 'I am a line cook in Reno and my mother had hip surgery in March, so now I pay a neighbor $40 a night four nights a week to watch my daughter while I work until eleven.' },
  ];
  const story = JSON.stringify({ title: 'Paying a neighbor for evening care', body: 'I am a line cook in Reno. My mother had hip surgery in March. Now I pay a neighbor $40 a night, four nights a week, to watch my daughter while I work until eleven.', notes: [], ask: null });

  it('gives the writer the checklist after its other notes', async () => {
    const systems: string[] = [];
    await composeStory({
      messages, language: 'en',
      complete: async (blocks: { text: string }[]) => { systems.push(blocks.map((b) => b.text).join('\n')); return story; },
      completeFacts: async () => JSON.stringify({ facts: [
        { fact: 'I am a line cook in Reno.', kind: 'who', order: 0 },
        { fact: 'My mother had hip surgery in March.', kind: 'happened', order: 1 },
      ] }),
    } as never);
    expect(systems[0]).toContain('THEIR FACTS, AS A CHECKLIST (2 items');
    expect(systems[0]).toContain('1. [who] I am a line cook in Reno.');
  });

  it('writes the story as before when there is no fact call or the list fails', async () => {
    const systems: string[] = [];
    const complete = async (blocks: { text: string }[]) => { systems.push(blocks.map((b) => b.text).join('\n')); return story; };
    await composeStory({ messages, language: 'en', complete } as never);
    await composeStory({ messages, language: 'en', complete, completeFacts: async () => { throw new Error('down'); } } as never);
    expect(systems.every((s) => !s.includes('AS A CHECKLIST'))).toBe(true);
  });
});
