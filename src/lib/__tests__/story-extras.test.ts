import { describe, it, expect } from 'vitest';
import { deriveStoryExtras, quoteInBody, pickQuoteFromBody } from '../story-extras';

const body = 'I work and almost all of my pay goes to child care. We pay about $10,000 a year. I want to work, but it does not make financial sense for us.';

describe('summary and pull quote for the organization', () => {
  it('quoteInBody accepts only an exact 6 to 40 word piece of the body', () => {
    expect(quoteInBody('We pay about $10,000 a year.', body)).toBe('We pay about $10,000 a year.');
    expect(quoteInBody('We pay about $9,000 a year.', body)).toBeNull();
    expect(quoteInBody('We pay a lot.', body)).toBeNull();
    expect(quoteInBody(null, body)).toBeNull();
  });

  it('picks in code the hardest fact (a number first), never the ask unless nothing else qualifies, else null', () => {
    expect(pickQuoteFromBody(body)).toBe('We pay about $10,000 a year.');
    expect(pickQuoteFromBody('Our day care closed. We paid 1350 dollars for the new one each month.')).toBe('We paid 1350 dollars for the new one each month.');
    expect(pickQuoteFromBody('It was hard. Very hard.')).toBeNull();
  });

  it('a model quote that is not in the body is replaced by one chosen in code', async () => {
    const out = await deriveStoryExtras(body, 'named', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'Nearly everything I earn is gone to care.', summary: 'A parent says child care takes most of her pay.' }) });
    expect(out.pull_quote).toBe('We pay about $10,000 a year.');
    expect(body).toContain(out.pull_quote!);
  });

  it('keeps a valid model quote exactly', async () => {
    const out = await deriveStoryExtras(body, 'named', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'We pay about $10,000 a year.', summary: 'A parent pays about $10,000 a year for child care.' }) });
    expect(out.pull_quote).toBe('We pay about $10,000 a year.');
    expect(out.summary).toMatch(/\$10,000/);
  });

  it('first-name-only and anonymous summaries carry no name', async () => {
    const complete = async () => JSON.stringify({ pull_quote: 'We pay about $10,000 a year.', summary: 'Ana Ruiz pays about $10,000 a year and Ana is thinking of leaving the job.' });
    const first = await deriveStoryExtras(body, 'first_name_only', 'Ana Ruiz', { complete });
    expect(first.summary).not.toMatch(/Ana|Ruiz/);
    const named = await deriveStoryExtras(body, 'named', 'Ana Ruiz', { complete });
    expect(named.summary).toMatch(/Ana Ruiz/);
  });

  it('times out to nulls without throwing', async () => {
    const t0 = Date.now();
    const out = await deriveStoryExtras(body, 'named', 'Ana', { timeoutMs: 30, complete: () => new Promise<string>(() => undefined) });
    expect(out).toEqual({ summary: null, pull_quote: null });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('an error gives nulls', async () => {
    const out = await deriveStoryExtras(body, 'named', 'Ana', { complete: async () => { throw new Error('boom'); } });
    expect(out).toEqual({ summary: null, pull_quote: null });
  });
});

describe('the pull quote is a fact, not the templated ask', () => {
  const stop = 'They cut the 18 bus at night. I take Uber or Lyft home, about $22 a night. I work 5 nights a week and make $17 an hour.\n\nI want decision-makers to bring back the late run.';
  const lib = 'The library closed on Saturdays in March and I work weekdays. My son does his homework in the parking lot now.\n\nOpen the library on Saturdays again.';
  it('code never picks the ask while a fact qualifies', () => {
    expect(pickQuoteFromBody(stop)).toBe('I take Uber or Lyft home, about $22 a night.');
    expect(pickQuoteFromBody(lib)).toBe('The library closed on Saturdays in March and I work weekdays.');
  });
  it('the ask is the quote only when nothing else qualifies', () => {
    expect(pickQuoteFromBody('It was hard.\n\nI want decision-makers to bring back the late run.')).toBe('I want decision-makers to bring back the late run.');
  });
  it('a model that returns the ask is overruled when a fact qualifies, and still exact', async () => {
    const out = await deriveStoryExtras(stop, 'named', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'I want decision-makers to bring back the late run.', summary: 'A worker pays about $22 a night to get home.' }) });
    expect(out.pull_quote).toBe('I take Uber or Lyft home, about $22 a night.');
    expect(stop).toContain(out.pull_quote!);
    const out2 = await deriveStoryExtras(lib, 'named', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'My son does his homework in the parking lot now.', summary: 'x' }) });
    expect(out2.pull_quote).toBe('My son does his homework in the parking lot now.');
  });
  it('the instruction asks for the hardest fact and not the ask', async () => {
    let sys = '';
    await deriveStoryExtras(stop, 'named', 'Ana', { complete: async (s) => ((sys = s), '{}') });
    expect(sys).toMatch(/hardest fact/);
    expect(sys).toMatch(/Never the sentence that says what they want done, unless no other sentence qualifies/);
  });
});

describe('the summary names what happened in the teller\'s nouns', () => {
  const ins = 'My son has diabetes. The pharmacy in Elko closed in March. I drive 58 miles each way for his insulin.\n\nBring the pharmacy back.';
  const grab = async (level: 'named' | 'first_name_only' | 'anonymous') => {
    let sys = '';
    await deriveStoryExtras(ins, level, 'Ana', { complete: async (s) => ((sys = s), '{}') });
    return sys;
  };
  it('asks for their nouns and plain verbs, with the audit example, and bans case-study voice', async () => {
    const sys = await grab('named');
    expect(sys).toMatch(/teller's own nouns and plain verbs/);
    expect(sys).toMatch(/A parent drives 58 miles for insulin since the town pharmacy closed/);
    expect(sys).not.toMatch(/A mother drives/);
    expect(sys).toMatch(/Never "a resident of"/);
    expect(sys).toMatch(/third-person/);
    expect(sys).toMatch(/a Spanish story gets a Spanish summary/);
    expect(sys).not.toMatch(/neutral/);
    expect(sys).not.toMatch(/not credited by name/);
  });
  it('an anonymous or first-name story tells the model to leave out names and towns, before the unchanged redaction', async () => {
    for (const lvl of ['anonymous', 'first_name_only'] as const) expect(await grab(lvl)).toMatch(/no town, city or street name/);
  });
  it('first-person summaries are still dropped and the redaction still runs on anonymous ones', async () => {
    const first = await deriveStoryExtras(ins, 'anonymous', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'x', summary: 'I drive 58 miles for my son.' }), redact: async () => JSON.stringify({ summary: 'I drive.' }) });
    expect(first.summary).toBeNull();
    let redactCalls = 0;
    const out = await deriveStoryExtras(ins, 'anonymous', 'Ana', {
      complete: async () => JSON.stringify({ pull_quote: 'x', summary: 'A parent in Elko drives 58 miles for their son\'s insulin since the town pharmacy closed.' }),
      redact: async () => (redactCalls++, JSON.stringify({ summary: 'A parent in a town nearby drives 58 miles for their son\'s insulin since the town pharmacy closed.' })),
    });
    expect(redactCalls).toBe(1);
    expect(out.summary).not.toMatch(/Elko/);
  });
});

describe('summary language and gender (Spanish audit)', () => {
  it('the instruction covers Spanglish, "una persona" and adding nothing', async () => {
    let sys = '';
    await deriveStoryExtras('Applied in May. Todavía no me contestan.', 'named', 'Ana', { complete: async (s) => ((sys = s), '{}') });
    expect(sys).toMatch(/mixes Spanish and English counts as Spanish/);
    expect(sys).toMatch(/"A parent", "A renter", "A veteran"/);
    expect(sys).toMatch(/Never write mother, father, woman, man, wife, husband, widow, widower, he, she, him or her about the teller unless the story uses that word about the teller/);
    expect(sys).toMatch(/uses that word about the teller/);
    expect(sys).toMatch(/a duration is never turned into a distance or a place/);
    expect(sys).toMatch(/if the story says money was never paid, write that it was never paid/);
    expect(sys).toMatch(/a Spanish story never gets an English summary/);
    expect(sys).toMatch(/Add nothing the story does not say/);
  });
});

describe('the last sentence is an ask, not an event', () => {
  it('the summary instruction says so', async () => {
    let sys = '';
    await deriveStoryExtras('Our daycare closed in May. I want more daycares open, near work.', 'named', 'Ana', { complete: async (s) => ((sys = s), '{}') });
    expect(sys).toMatch(/last sentence of the story is what they are asking for, not something that happened/);
  });
});

import { assumedGender } from '../story-extras';
describe('a summary never gives the teller a gender the story does not state', () => {
  const back = 'I hurt my back at work in March. My boss did not file the claim. I have not been paid since.';
  const hija = 'Mi hija tiene asma y hay moho en el cuarto. Hay moho en el baño.';
  const mom = 'My mom died in March while we waited for the approval. The letter came after. I called 11 times.';
  it('a role word is fine when any word of its family is in the story', () => {
    expect(assumedGender('A person cares for their mother after her stroke.', 'I take care of my mom after her stroke.')).toEqual([]);
    expect(assumedGender('A person whose mother died in March while waiting.', mom)).toEqual([]);
    expect(assumedGender('A person whose husband lost his job.', 'My husband lost his job.')).toEqual([]);
    expect(assumedGender('A person injured their back.', back)).toEqual([]);
  });
  it('flags a gendered pronoun with no person of that gender in the story', () => {
    expect(assumedGender('A worker injured his back and he has not been paid.', back)).toEqual(['his', 'he']);
  });
  it('flags an opening role noun the story never uses for that family', () => {
    expect(assumedGender("A grandmother raises her daughter's two boys.", "I raise my daughter's two boys.")).toEqual(['grandmother']);
    expect(assumedGender('Una madre debe manejar 58 millas.', hija)).toEqual(['Una madre'.split(' ')[1]]);
    expect(assumedGender('A grandmother raises her daughter\'s two boys.', "I am their grandma and I raise my daughter's two boys.")).toEqual([]);
  });
  it('a flagged summary gets one retry that names the word; two flags mean no summary and the quote stays', async () => {
    let n = 0;
    const systems: string[] = [];
    const out = await deriveStoryExtras(back, 'named', 'Ana', { complete: async (s) => (n++, systems.push(s), JSON.stringify({ pull_quote: 'I hurt my back at work in March.', summary: 'A worker injured his back and he has not been paid.' })) });
    expect(n).toBe(2);
    expect(systems[1]).toMatch(/used "his", "he"/);
    expect(out.summary).toBeNull();
    expect(out.pull_quote).toBe('I hurt my back at work in March.');
  });
  it('a flagged summary is replaced when the retry is clean', async () => {
    const replies = [
      JSON.stringify({ pull_quote: 'I hurt my back at work in March.', summary: 'A mother injured her back at work in March.' }),
      JSON.stringify({ summary: 'A worker hurt their back at work in March and has not been paid since.' }),
    ];
    let i = 0;
    const out = await deriveStoryExtras(back, 'named', 'Ana', { complete: async () => replies[Math.min(i++, 1)] });
    expect(out.summary).toBe('A worker hurt their back at work in March and has not been paid since.');
  });
  it('an ordinary summary with no gender or family word is kept with one call', async () => {
    let n = 0;
    const out = await deriveStoryExtras(back, 'named', 'Ana', { complete: async () => (n++, JSON.stringify({ pull_quote: 'I hurt my back at work in March.', summary: 'A worker hurt their back at work in March. Their boss did not file the claim and they have not been paid since.' })) });
    expect(n).toBe(1);
    expect(out.summary).toMatch(/^A worker hurt their back/);
  });
  it('the dead-mother story keeps its first summary', async () => {
    const out = await deriveStoryExtras(mom, 'named', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'My mom died in March while we waited for the approval.', summary: "A person's mother died in March while waiting for an insurance approval that arrived after her death." }) });
    expect(out.summary).toMatch(/mother died in March/);
  });
});

describe('summary figures and death quotes (instruction)', () => {
  it('says no worked-out figures, facts stay attached, and a death quote says what happened to the person', async () => {
    let sys = '';
    await deriveStoryExtras('My brother died in March while waiting. The letter came after.', 'named', 'Ana', { complete: async (s) => ((sys = s), '{}') });
    expect(sys).toMatch(/no figures you work out \(ratios, totals\), no time spans, no "later", no "nearby", a duration is never turned into a distance or a place \(a 52 minute wait is not a town 52 minutes away\), and keep each fact attached to the thing they attached it to/);
    expect(sys).toMatch(/When the story states a death, prefer the sentence that says what happened to the person over a sentence about logistics/);
  });
});

describe('the anonymous redaction instruction', () => {
  it('uses "a town", never "a town nearby"', async () => {
    const systems: string[] = [];
    await deriveStoryExtras('I hurt my back at work in March. My boss did not file the claim.', 'anonymous', 'Ana', {
      complete: async () => JSON.stringify({ pull_quote: 'I hurt my back at work in March.', summary: 'A worker hurt their back at work in March.' }),
      redact: async (sys) => (systems.push(sys), JSON.stringify({ summary: 'A worker hurt their back at work in March.' })),
    });
    expect(systems[0]).toMatch(/\("an employer", "a town"\)/);
    expect(systems[0]).not.toMatch(/a town nearby/);
  });
});
