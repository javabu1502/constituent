/**
 * The crisis word pattern is only a trigger in the campaign chat and the /contact chat: a check says whether the person is in danger now
 * or describing something that happened. The resources line goes in front of the turn only for danger, and the chat goes on either way.
 * The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '../campaign-guide-turn';
import { CRISIS } from '../campaign-guide-state';
import { contactGuideTurn } from '../contact-guide-turn';
import { INTERVIEW_GREETING } from '../interview-system-prompt';

const campaign: CampaignGuideCampaign = {
  headline: 'Pass H.R. 2184: Modernize School Meals', description: 'H.R. 2184 raises the federal reimbursement for school meals.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'H.R. 2184', bill_title: null, campaign_type: 'advocacy', story_prompt: null, message_template: 'Reimbursement has not kept up with what a meal costs.\nH.R. 2184 raises the rate.',
};
const GREETING = 'Hi. To start: when it comes to school meals, how does it affect you or people you know? Where you live, what you have seen, what it would change.';
const QUESTION = 'What did you see at your kids\' school?';
const isCheck = (system: unknown) => typeof system === 'string' && system.includes('word pattern flagged');
const verdict = (danger: boolean) => JSON.stringify({ danger });

async function campaignTurn(text: string, check: (() => Promise<string>) | null) {
  let checks = 0;
  const messages: Transcript[] = [{ role: 'assistant', content: GREETING }, { role: 'user', content: text }];
  const t = await campaignGuideTurn({
    campaign, stance: null, topic: 'school meals', messages,
    complete: async () => QUESTION,
    judge: async (system) => {
      if (isCheck(system)) { checks++; return check ? check() : verdict(true); }
      return JSON.stringify({ enough: false, next: null, why: 'more' });
    },
  });
  return { t, checks };
}

describe('campaign chat: crisis words are a trigger, the check decides', () => {
  it('a past event that is not a crisis word is never checked and gets no line', async () => {
    const { t, checks } = await campaignTurn('my brother killed himself in 2019 after losing his coverage', null);
    expect(checks).toBe(0);
    expect(t.reply).not.toContain('988');
  });
  it('a past event that trips the pattern gets no line and the interview goes on', async () => {
    const { t, checks } = await campaignTurn('My mother had dementia and she hit me when it got bad. I was her caregiver and her coverage ran out.', async () => verdict(false));
    expect(checks).toBe(1);
    expect(t.reply).not.toContain('988');
    expect(t.fixed).not.toBe('crisis');
    expect(t.reply).toContain(QUESTION);
  });
  it('present danger gets the line, then the next turn', async () => {
    const { t } = await campaignTurn('i want to die, i have the pills', async () => verdict(true));
    expect(t.reply.startsWith(CRISIS.en)).toBe(true);
    expect(t.reply).toContain(QUESTION);
  });
  it('a failed or malformed check gets the line', async () => {
    for (const check of [async () => { throw new Error('timeout'); }, async () => 'not json', async () => '{"danger":"maybe"}']) {
      const { t } = await campaignTurn('i want to die, i have the pills', check);
      expect(t.reply.startsWith(CRISIS.en)).toBe(true);
    }
  });
  it('no judge at all gets the line', async () => {
    const t = await campaignGuideTurn({ campaign, stance: null, topic: 'school meals', messages: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'i want to die' }], complete: async () => QUESTION });
    expect(t.reply.startsWith(CRISIS.en)).toBe(true);
  });
  it('a story turn stays the person\'s answer on the next turn; a danger turn does not', async () => {
    const story = 'My mother had dementia and she hit me when it got bad. I was her caregiver and her coverage ran out.';
    const next = async (reply: string) => {
      let checks = 0;
      const t = await campaignGuideTurn({
        campaign, stance: null, topic: 'school meals',
        messages: [{ role: 'assistant', content: GREETING }, { role: 'user', content: story }, { role: 'assistant', content: reply }, { role: 'user', content: 'Her aide hours were cut in March.' }],
        complete: async () => QUESTION,
        judge: async (system) => { if (isCheck(system)) checks++; return JSON.stringify({ enough: false, next: null, why: 'more' }); },
      });
      return { t, checks };
    };
    const a = await next(QUESTION);
    expect(a.checks).toBe(0);
    expect(a.t.state.answers).toContain(story);
    const b = await next(`${CRISIS.en} ${QUESTION}`);
    expect(b.t.state.answers).not.toContain(story);
  });
});

describe('/contact chat: crisis words are a trigger, the check decides', () => {
  const G = { role: 'assistant' as const, content: INTERVIEW_GREETING };
  const run = async (text: string, crisisCall?: () => Promise<string>) => {
    const t = await contactGuideTurn([G, { role: 'user', content: text }], {
      complete: async () => 'What do you want your officials to do about this?',
      needsCall: async () => JSON.stringify({ issues: [], affects: false, stake: false, happened: false, stakeQuote: '' }),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall,
    });
    return t;
  };
  it('a past event gets no line and the chat goes on', async () => {
    const past = await run('My mother had dementia and she hit me when it got bad, and her coverage ran out', async () => verdict(false));
    expect(past.text).not.toContain('988');
    expect(past.text).toBeTruthy();
    const plain = await run('my brother killed himself in 2019 after losing his coverage', async () => verdict(true));
    expect(plain.text).not.toContain('988');
  });
  it('present danger gets the line, then the next turn', async () => {
    const t = await run('i want to die, i have the pills', async () => verdict(true));
    expect(t.text?.startsWith(CRISIS.en)).toBe(true);
    expect(t.text!.length).toBeGreaterThan(CRISIS.en.length);
  });
  it('a failed check gets the line', async () => {
    const t = await run('i want to die, i have the pills', async () => { throw new Error('timeout'); });
    expect(t.text?.startsWith(CRISIS.en)).toBe(true);
  });
});
