import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { draftProblemDetails } from '../story-draft-check';
import { composeStory } from '../story-compose';

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });

describe('1. wrongdoing stays in their words, the name and the punishment stay out', () => {
  const p = src('story-interview-prompt.ts');
  it('compose prompt', () => {
    expect(p).toContain('"The owner stole from us." "That\'s theft, plain and simple." "That is an illegal eviction."');
    expect(p).toContain('the NAME of a private person they accuse of a crime');
    expect(p).toContain('a call for that person\'s punishment ("he is a crook who belongs in jail")');
    expect(p).toContain('A named public official\'s votes and conduct in office stay, as written.');
  });
  it('the title rule no longer bans every accusation', () => {
    expect(p).not.toContain('never an accusation against a named person');
    expect(p).toContain('never the name of a private person accused of a crime in the title');
  });
});

describe('2. the copied share is a log note and never a correction', () => {
  it('a retry for another reason does not carry the copied note', async () => {
    const teller = 'I worked at a car wash in Sparks. The owner clocked the whole crew out at 6 every day and made us keep working until 8. Six of us worked those hours for seven months, about 10 hours a week each. I quit in May and filed a wage claim with the Labor Commissioner. It has been 5 months with no hearing and nobody has called me back about it at all. Make them hear claims inside 60 days.';
    const systems: string[] = [];
    let n = 0;
    const r = await composeStory({
      messages: [g('Hi.'), t(teller)],
      language: 'en',
      complete: async (blocks: { text: string }[]) => {
        systems.push(blocks.map((b) => b.text).join('\n'));
        n++;
        // the first draft is a near copy that also adds a number they never gave: a retry runs
        return JSON.stringify({ title: 'x', body: `${teller} They owe me $9,999.`, notes: [] });
      },
    });
    expect(n).toBeGreaterThan(1);
    expect(systems[1]).toContain('YOUR PREVIOUS DRAFT HAD THESE PROBLEMS');
    expect(systems[1]).not.toMatch(/own sentences copied/);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.log.join('\n')).toMatch(/note, no action: \d+% of it is the teller's own sentences/);
  });
});

describe('3 to 5. prompt text', () => {
  it('feeling figures of speech and short Spanish feeling stay', () => {
    const p = src('story-interview-prompt.ts');
    expect(p).toContain('"I about died when I opened that letter"');
    expect(p).toContain('"Me da coraje"');
  });
  it('a span uses the teller dates', () => {
    expect(src('story-interview-prompt.ts')).toContain('Never join two dates of theirs into a span they did not state');
  });
  it('title judge: cause and effect without because', () => {
    expect(src('story-compose.ts')).toContain('even without the word "because"');
  });
});

describe('fix-ups', () => {
  const p = src('story-interview-prompt.ts');
  it('the campaign text is not the teller\'s, and no cause join is invited', () => {
    expect(p).toContain("the campaign's text is never the teller's words and is never a fact about them");
    expect(p).toContain('Never join two of their facts with a cause, a reason or an amount they did not state');
    expect(p).not.toContain('Me da coraje, porque');
  });
  it('both blunt sentences stay', () => {
    expect(p).toContain('are two separate sentences of theirs and both stay; one is not a repeat of the other');
  });
  it('"each time" and "cada vez" are flagged only when the teller did not write them', () => {
    const body = 'Each time I called, they said August. Cada vez era lo mismo.';
    const none = (teller: string) => draftProblemDetails(body, teller, null).some((x) => x.code === 'frequency');
    expect(none('I called four times and they said August was the first opening. Era lo mismo.')).toBe(true);
    expect(none('Each time I called, they said August. Cada vez era lo mismo.')).toBe(false);
  });
});
