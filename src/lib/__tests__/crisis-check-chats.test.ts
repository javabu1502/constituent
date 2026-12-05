/**
 * The crisis word pattern is only a trigger in the campaign chat and the /contact chat: a check says whether the person is in danger now
 * or describing something that happened. The resources line goes in front of the turn only for danger, and the chat goes on either way.
 * The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '../campaign-guide-turn';
import { CRISIS } from '../campaign-guide-state';
import { CRISIS_RE } from '../crisis-check';
import { systemText } from '../system-blocks';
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

const WIDE = [
  "i don't want to be here anymore", 'i dont want to be here', 'I do not want to be here anymore', "i don't want to live", "I dont want to be alive", "there is no reason to live", "no reason to go on", "they would be better off without me", "everyone is better off dead", "i just want to end it all", "i can't go on", 'i cant go on like this', 'my house is not safe at home for me', "he will hurt me", "she will kill me", "they're gonna kill me".replace("they're", 'they are'),
  'no quiero vivir', 'quiero morirme', 'quiero quitarme la vida', 'mi esposo me va a matar', 'tengo ganas de hacerme daño',
];
describe('the wider trigger is only a trigger', () => {
  for (const text of WIDE) {
    it(`"${text}" runs the check, and story means no line`, async () => {
      expect(CRISIS_RE.test(text), text).toBe(true);
      const story = await campaignTurn(text, async () => verdict(false));
      expect(story.checks).toBe(1);
      expect(story.t.reply).not.toContain('988');
      const danger = await campaignTurn(text, async () => verdict(true));
      expect(danger.t.reply.startsWith(CRISIS.en) || danger.t.reply.startsWith(CRISIS.es), text).toBe(true);
    });
  }
  for (const text of ['the bill would end it all for small farms', 'I can\'t go on paying $900 a month for school meals']) {
    it(`ordinary "${text}" gets no line when the check says story`, async () => {
      const { t, checks } = await campaignTurn(text, async () => verdict(false));
      expect(checks).toBe(1);
      expect(t.reply).not.toContain('988');
      expect(t.reply).toContain(QUESTION);
    });
  }
  it('no phrasing sends the line without the check saying danger', async () => {
    for (const text of WIDE) {
      const { t } = await campaignTurn(text, async () => verdict(false));
      expect(t.reply.startsWith(CRISIS.en), text).toBe(false);
    }
  });
});

describe('/contact tells the wording call what the check decided', () => {
  const G = { role: 'assistant' as const, content: INTERVIEW_GREETING };
  const prompts = async (text: string, danger: boolean) => {
    const seen: string[] = [];
    await contactGuideTurn([G, { role: 'user', content: text }], {
      complete: async (system) => { seen.push(systemText(typeof system === 'string' ? [{ text: system }] : system)); return 'What do you want your officials to do about this?'; },
      needsCall: async () => JSON.stringify({ issue: true, ask: false, personal: false, specific: false, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' } }),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall: async () => verdict(danger),
    });
    return seen;
  };
  it('says the line was sent, or not needed, when the trigger matched', async () => {
    expect((await prompts('i want to die, i have the pills', true)).every((p) => p.includes('already sent the crisis resources line'))).toBe(true);
    expect((await prompts('I can\'t go on paying $900 a month', false)).every((p) => p.includes('No crisis resources are needed'))).toBe(true);
  });
  it('adds nothing when the trigger did not match', async () => {
    expect((await prompts('The library hours were cut', false)).some((p) => p.includes('SAFETY CHECK DONE'))).toBe(false);
  });
});
