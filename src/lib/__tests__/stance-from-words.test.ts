import { describe, expect, it } from 'vitest';
import { CLAIM_JUDGE_SYSTEM } from '@/lib/claim-judge';

describe('the claim judge is given the stance as a fact and never reads it from the letter', () => {
  it('says the stance is given, already decided from the person\'s words, and the letter is never evidence', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain("THE PERSON'S STANCE is given in the input as a fact, already decided from their words alone. Use it as given. The letter is never evidence of it.");
  });
  it('lists a doubt the letter states for a person who said yes or no, and sets stance_ok false', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('A doubt that the LETTER states ("I am not sure...", "I have mixed feelings...", "I lean toward...") for a person whose own words said no, or said yes, is unsupported: list that sentence, and set "stance_ok" to false.');
  });
  it('no longer returns person_stance', () => {
    expect(CLAIM_JUDGE_SYSTEM).not.toContain('"person_stance"');
    expect(CLAIM_JUDGE_SYSTEM).toContain('"ask_is_vote":true or false}');
  });
  it('the drafter is told never to turn a plain refusal or a plain yes into a doubt', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/lib/core-draft.ts', 'utf8'));
    expect(src).toContain('Never turn a plain refusal or a plain yes into a doubt.');
  });
});
