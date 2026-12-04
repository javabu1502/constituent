import { describe, it, expect } from 'vitest';
import { restoreSupporterStanding, supporterStanding } from '../letter-fidelity';
import { detectAiCadence } from '../message-quality';

const TEACHER = ['I taught kindergarten for thirty one years in Sparks, retired in 2019.', 'Three teachers have left since August and one room is closed.'];

describe('the writer standing (L3)', () => {
  it('finds a stated role or tenure, in words or digits', () => {
    expect(supporterStanding(TEACHER)[0].sentence).toMatch(/thirty one years/);
    expect(supporterStanding(['I have been a nurse for 12 years.'])[0].anchor).toBeTruthy();
    expect(supporterStanding(['The vans break down a lot.'])).toEqual([]);
  });
  it('puts it back after the first sentence when the model dropped it, and leaves it when present', () => {
    const body = 'I want the legislature to fund child care. Three teachers have left since August.';
    const fixed = restoreSupporterStanding(body, '', TEACHER);
    expect(fixed).toMatch(/^I want the legislature to fund child care\. I taught kindergarten for thirty one years/);
    expect(restoreSupporterStanding(body, 'I taught kindergarten for thirty one years in Sparks.', TEACHER)).toBe(body);
    expect(restoreSupporterStanding(fixed, '', TEACHER)).toBe(fixed);
  });
});

describe('parallel points are a cadence fault', () => {
  it('flags three sentences in a row that open alike, not two', () => {
    expect(detectAiCadence('Cars are good tools. Cars are really good when kept up. Cars are a practical resource.').join(' ')).toMatch(/three sentences in a row/);
    expect(detectAiCadence('Cars are good tools. Cars are really good when kept up. The state saves money.')).toEqual([]);
  });
});
