import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', 'core-draft.ts'), 'utf8');

describe('freeform drafter (no campaign)', () => {
  it('carries the guide-addressed and position-only rules only when there is no campaign', () => {
    expect(src).toContain("${campaign ? '' : FREEFORM_RULES}");
    expect(src).toContain('LINES ADDRESSED TO THE GUIDE ARE NOT LETTER MATERIAL');
    expect(src).toContain('THE LETTER IS THEIR POSITION AND THE ASK AND NOTHING ELSE');
    expect(src).toContain('A 5 cent gas tax increase hits everyone who drives to work');
    // placed with the output requirements, before the first-person bullet
    expect(src.indexOf("${campaign ? '' : FREEFORM_RULES}- First person")).toBeGreaterThan(0);
  });
  it('the stub floor is 25 words with a campaign and 10 without one, so a short position letter is not retried', () => {
    expect(src).toContain('stubWords < (campaign ? 25 : 10)');
    const ask = 'I oppose the tax break for the data center in Storey County. Please vote against it.';
    expect(ask.split(/\s+/).length).toBeGreaterThanOrEqual(10);
    expect(ask.split(/\s+/).length).toBeLessThan(25);
  });
  it('a drafted ask that fails its checks falls back to the hand-off ask as a plain request, never to nothing', () => {
    expect(src).toContain('if (!askFinal && !campaign && inputGoal)');
    expect(src).toContain("askFinal = `Please ${goal.charAt(0).toLowerCase()}${goal.slice(1)}.`");
  });
  it('the claim judge is told that any invented argument is listed, with the two lines as examples', async () => {
    const { CLAIM_JUDGE_SYSTEM } = await import('../claim-judge');
    expect(CLAIM_JUDGE_SYSTEM).toContain('gives a reason the person did not give is listed');
    expect(CLAIM_JUDGE_SYSTEM).toContain('Starting middle school classes at 8:30');
    expect(CLAIM_JUDGE_SYSTEM).toContain('A 5 cent gas tax increase hits everyone');
  });
  it('the position-only rule says the opening is the position sentence and nothing is said twice; a duplicate one-sentence body drops the opening, not the body', () => {
    expect(src).toContain('The position sentence goes in the BODY, and the opening is left empty.');
    expect(src).toContain('the opening and the one-sentence body were the same sentence, opening dropped');
  });
  it('the body may hold a one-line view they stated, and the opening-repeat redraft is gated off for a freeform body equal to the opening', () => {
    expect(src).toContain('including a one-line reason or view they stated in their own words');
    expect(src).toContain('!bodyIsOpening');
  });
});
