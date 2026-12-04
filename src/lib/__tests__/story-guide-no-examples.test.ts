import { describe, it, expect } from 'vitest';
import { buildStoryInterviewPrompt, storyClosingAllowed, storyTurnDirective } from '../story-interview-prompt';
import { questionRetryDirective, bannedQuestionShape, askAnswered } from '../story-guide-questions';
import { storyGuideReply } from '../story-guide-turn';

const housing = {
  headline: 'Share your housing story',
  description: 'Stories about rent and eviction.',
  story_prompt: 'Tell us about a time rent or eviction affected your family.',
  usage_statement: null,
  language: 'en' as const,
};

const STOCK = [
  'About how much does that cost you each month?',
  'How many days a week is that?',
  'About how much of your pay does that take?',
  'What would leaving your job mean for your family?',
  'What do you want decision-makers to understand or do about child care costs?',
];

describe('the story guide prompt has no quotable example questions', () => {
  const msgs = [{ role: 'assistant', content: 'Hi. Tell us.' }, { role: 'user', content: 'Rent went up and I am behind.' }];
  it('recites none of the stock questions, in the rules or the per-turn instruction', () => {
    for (const turn of [1, 2]) {
      const prompt = buildStoryInterviewPrompt(housing, turn, 40, msgs, false);
      for (const q of STOCK) expect(prompt).not.toContain(q);
      expect(prompt).not.toMatch(/child care/i);
    }
    const first = storyTurnDirective({ userTurns: 1, tellerWords: 12 });
    for (const q of STOCK) expect(first).not.toContain(q);
    const retry = questionRetryDirective(msgs, { repeat: false, banned: true });
    for (const q of STOCK) expect(retry).not.toContain(q);
  });
  it('does not suggest day-a-week logistics', () => {
    expect(buildStoryInterviewPrompt(housing, 2, 40, msgs, false)).toMatch(/Do not ask how many days or hours a week/);
  });
  it('the ask question takes its subject from the campaign', () => {
    const d = storyTurnDirective({ userTurns: 3, tellerWords: 50, hasAsk: false, subject: housing.story_prompt });
    expect(d).toContain(housing.story_prompt);
    const prompt = buildStoryInterviewPrompt(housing, 3, 50, msgs, false);
    expect(prompt).toContain(housing.story_prompt);
    expect(prompt).not.toMatch(/child care costs/i);
  });
});

describe('banned "what has that meant" shapes, in English and Spanish', () => {
  const m = [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: 'I cut back my hours.' }, { role: 'assistant', content: 'About how many hours?' }, { role: 'user', content: 'Ten.' }];
  const banned = [
    'What has that meant for you or your family over these two years?',
    'What has this meant for your family?',
    'What has paying for child care meant for your budget?',
    'What does it mean for your family?',
    'What does paying for child care mean you have had to do or give up?',
    'What would it mean for your family if you couldn\'t work those hours?',
    'What would leaving your job mean for your family?',
    'What would it mean if you lost the care?',
    'What did that mean for your work?',
    '¿Qué ha significado esto para su familia?',
    '¿Qué significa eso para usted?',
    '¿Qué significaría para su familia si dejara su trabajo?',
    '¿Qué ha supuesto esto para usted?',
  ];
  for (const q of banned) it(`bans: ${q}`, () => expect(bannedQuestionShape(q, m)).toBe(true));
  for (const q of ['What do you mean by the 10 hours?', 'How many hours did you cut?', 'What did you do after the day care closed?', '¿Cuántas horas recortó?']) {
    it(`allows: ${q}`, () => expect(bannedQuestionShape(q, m)).toBe(false));
  }
});

describe('the ask is detected in code, and asked once more only when the reply was not an ask', () => {
  const ASKQ = 'What do you want decision-makers to understand or do about this?';
  const base = [
    { role: 'assistant', content: 'Hi. Tell us.' },
    { role: 'user', content: 'I am raising my two grandkids. Day care is 900 a month for the little one.' },
    { role: 'assistant', content: 'How long have you had them?' },
    { role: 'user', content: 'Two years. I went back to work part time at 67.' },
  ];
  const never = async () => {
    throw new Error('the model must not be called');
  };
  it('does not ask the ask question when they just volunteered one', async () => {
    const msgs = [...base, { role: 'assistant', content: 'Anything else?' }, { role: 'user', content: 'Help for grandparents like me. We do not qualify for much.' }];
    expect(askAnswered(msgs)).toBe(true);
    const turn = await storyGuideReply(housing, msgs, async (_s, _m, _t, feature) => (feature === 'story-ask-check' ? 'NO' : 'Is there anything else you want to add?'));
    expect(turn.reply).not.toMatch(/decision-makers/i);
  });
  it('asks once more in other words when the reply was not an ask', async () => {
    const msgs = [...base, { role: 'assistant', content: ASKQ }, { role: 'user', content: 'We still have the room sitting empty. I have 23 families on the waitlist.' }];
    expect(askAnswered(msgs)).toBe(false);
    const turn = await storyGuideReply(housing, msgs, never);
    expect(turn.reply).toBe('What would you want a legislator to do about this?');
  });
  it('closes with no ask after the second ask, whatever the reply', async () => {
    const msgs = [
      ...base,
      { role: 'assistant', content: ASKQ },
      { role: 'user', content: 'We still have the room sitting empty. I have 23 families on the waitlist.' },
      { role: 'assistant', content: 'What would you want a legislator to do about this?' },
      { role: 'user', content: 'no that is it' },
    ];
    expect(storyClosingAllowed(msgs, false)).toBe(true);
    expect(askAnswered(msgs)).toBe(true);
  });
});

describe('the guide closes once the ask is given or declined and one detail exists, whatever the word count', () => {
  const m = (ask: string) => [
    { role: 'assistant', content: 'Hi.' },
    { role: 'user', content: 'Day care closed on us. We pay thirteen fifty monthly.' },
    { role: 'assistant', content: 'What do you want decision-makers to do about this?' },
    { role: 'user', content: ask },
  ];
  it('closes at the compose floor, not the 70-word bar', () => {
    const msgs = m('More slots so nobody waits.');
    // 14 words in all: under the 40-word compose floor, so not yet.
    expect(storyClosingAllowed(msgs, true)).toBe(false);
    const longer = [...m('Fund more slots so that nobody waits a year for care, and make the cost of it something a working family can actually plan around.')];
    expect(storyClosingAllowed(longer, true)).toBe(false); // about 33 words
    const forty = [...m('Fund more slots so that nobody waits a year for care, and make the cost of it something a working family can actually plan around. My sister watched her for six weeks and I used all my vacation days that month.')];
    expect(storyClosingAllowed(forty, true)).toBe(true);
  });
  it('still waits when no concrete detail was given', () => {
    const msgs = [
      { role: 'assistant', content: 'Hi.' },
      { role: 'user', content: 'Child care is really expensive for my family and it has been very hard on all of us for a long while now, honestly.' },
      { role: 'assistant', content: 'What do you want decision-makers to do about this?' },
      { role: 'user', content: 'They should fund it so that families like mine can finally breathe again and stop falling behind each month.' },
    ];
    expect(storyClosingAllowed(msgs, true)).toBe(false);
  });
});
