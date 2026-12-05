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
    const complete = async () => JSON.stringify({ pull_quote: 'We pay about $10,000 a year.', summary: 'Ana Ruiz pays about $10,000 a year and Ana is thinking of leaving her job.' });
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
