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

  it('picks in code the sentence about what they want, else the first with a number, else null', () => {
    expect(pickQuoteFromBody(body)).toBe('I want to work, but it does not make financial sense for us.');
    expect(pickQuoteFromBody('Our day care closed. We paid 1350 dollars for the new one each month.')).toBe('We paid 1350 dollars for the new one each month.');
    expect(pickQuoteFromBody('It was hard. Very hard.')).toBeNull();
  });

  it('a model quote that is not in the body is replaced by one chosen in code', async () => {
    const out = await deriveStoryExtras(body, 'named', 'Ana', { complete: async () => JSON.stringify({ pull_quote: 'Nearly everything I earn is gone to care.', summary: 'A parent says child care takes most of her pay.' }) });
    expect(out.pull_quote).toBe('I want to work, but it does not make financial sense for us.');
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
