import { describe, it, expect } from 'vitest';
import { actionSummary, listIntro } from '@/lib/topic-open-actions';

const CAMPAIGN = 'H.R. 2184 updates federal school meal reimbursements and cuts paperwork so every district can serve every kid. We are following it through Congress step by step.';

describe('the line under an action on the public campaign page', () => {
  it('shows nothing under a row whose description only repeats its title', () => {
    expect(actionSummary(
      'Ask your Representative to cosponsor H.R. 2184',
      'Ask your Representative to cosponsor H.R. 2184. A stage of the H.R. 2184 campaign.',
      CAMPAIGN,
    )).toBeNull();
  });
  it('says what the bill is once, above the list', () => {
    expect(listIntro(CAMPAIGN)).toBe('H.R. 2184 updates federal school meal reimbursements and cuts paperwork so every district can serve every kid.');
  });
  it('uses the action description when it adds something', () => {
    expect(actionSummary(
      'Share your story',
      'Tell us how the cost of school lunch has affected your family this year.',
      CAMPAIGN,
    )).toBe('Tell us how the cost of school lunch has affected your family this year.');
  });
  it('shows nothing when neither says anything', () => {
    expect(actionSummary('Sign the letter', '', null)).toBeNull();
  });
});
