import { describe, expect, it } from 'vitest';
import { CLAIM_JUDGE_SYSTEM } from '@/lib/claim-judge';

describe('the claim judge reads the stance from the person\'s words, not the letter', () => {
  it('decides person_stance first, from the person\'s own words, and says the letter is never evidence', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('FIRST, before you read the letter, decide "person_stance" from THE PERSON\'S OWN WORDS block alone');
    expect(CLAIM_JUDGE_SYSTEM).toContain('The letter is never evidence of the person\'s stance.');
    expect(CLAIM_JUDGE_SYSTEM).toContain('"Count me out" is "oppose" even if the letter says "I am not sure I want to be counted in"'.replace('"Count me out" is', 'a person who wrote "Count me out" is'));
    expect(CLAIM_JUDGE_SYSTEM.indexOf('FIRST, before you read the letter')).toBeLessThan(CLAIM_JUDGE_SYSTEM.indexOf('List sentences of the letter'));
  });
  it('lists a doubt the letter states for a person who said yes or no, and sets stance_ok false', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('A doubt that the LETTER states ("I am not sure...", "I have mixed feelings...", "I lean toward...") for a person whose own words said no, or said yes, is unsupported: list that sentence, and set "stance_ok" to false.');
  });
  it('the JSON lists person_stance first', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('Return only JSON: {"person_stance":"support" or "oppose" or "mixed_or_unsure" or "none","unsupported":');
  });
  it('the drafter is told never to turn a plain refusal or a plain yes into a doubt', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/lib/core-draft.ts', 'utf8'));
    expect(src).toContain('Never turn a plain refusal or a plain yes into a doubt.');
  });
});
