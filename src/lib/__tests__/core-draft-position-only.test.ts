import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', 'core-draft.ts'), 'utf8');

describe('freeform drafter (no campaign)', () => {
  it('carries the guide-addressed and position-only rules only when there is no campaign', () => {
    expect(src).toContain("${campaign ? '' : FREEFORM_RULES}");
    expect(src).toContain('LINES ADDRESSED TO THE GUIDE ARE NOT LETTER MATERIAL');
    expect(src).toContain('A POSITION AND AN ASK WITH NO REASON IS A SHORT LETTER');
  });
  it('the stub floor is 25 words with a campaign and 10 without one, so a short position letter is not retried', () => {
    expect(src).toContain('stubWords < (campaign ? 25 : 10)');
    const ask = 'I oppose the tax break for the data center in Storey County. Please vote against it.';
    expect(ask.split(/\s+/).length).toBeGreaterThanOrEqual(10);
    expect(ask.split(/\s+/).length).toBeLessThan(25);
  });
});
