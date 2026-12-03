import { describe, it, expect } from 'vitest';
import { storyGuideReply } from '../story-guide-turn';
import { CLOSING_EN } from '../story-interview-prompt';
import { bannedQuestionShape, isRepeatQuestion, askAnswered } from '../story-guide-questions';
import { tellerWordCount } from '../copy/storyteller';

const campaign = {
  headline: 'Child care',
  description: 'Stories about child care.',
  story_prompt: 'Tell us what child care actually looks like for your family. What did it change about your work, your family, or your plans?',
  usage_statement: null,
  language: 'en' as const,
};
const ASK = 'What do you want decision-makers to understand or do about child care costs?';
const t = (content: string) => ({ role: 'user', content });
const g = (content: string) => ({ role: 'assistant', content });
const transcript = [
  g('Tell us about child care.'),
  t("I've been working and am struggling to make ends meet. child care is just too much"),
  g('When you think about child care and work, is there a time that stands out?'),
  t("Just that when I go to work almost all of my salary goes to child care. I'm almost thinking of leaving my job and staying home. At least then I'll be with my kids. And just have my husband work"),
  g('Walk me through what happened when you looked at the numbers on child care costs.'),
  t("We're paying about 10k a year"),
  g('When did you realize that amount was going to change things for your work or your family?'),
  t("It's just costing us a lot"),
  g(ASK),
  t("That I want to work but it doesn't make financia sense"),
];

describe('story guide never repeats a question', () => {
  it('real transcript: the ask was answered, so the repeated ask becomes the closing sentence', async () => {
    const calls: string[] = [];
    // The cheap ask check says NO; the guide model keeps returning the repeated ask.
    const complete = async (_s: string, _m: unknown, max: number) => {
      calls.push(String(max));
      return max === 5 ? 'NO' : ASK;
    };
    expect(tellerWordCount(transcript)).toBeGreaterThanOrEqual(40);
    const turn = await storyGuideReply(campaign, transcript, complete);
    expect(turn.reply).toBe(CLOSING_EN);
    expect(turn.reply).not.toBe(ASK);
  });

  it('a repeat is detected normalised and by intent', () => {
    expect(isRepeatQuestion(ASK.toLowerCase().replace('?', ''), [g('hi'), g(ASK)] as never)).toBe(false);
    expect(isRepeatQuestion('What do you want decision-makers to do about it?', transcript)).toBe(true);
    expect(isRepeatQuestion(ASK.toUpperCase(), transcript)).toBe(true);
    expect(askAnswered(transcript)).toBe(true);
  });

  it('banned openers and presupposing shapes are caught', () => {
    const m = transcript.slice(0, 4);
    expect(bannedQuestionShape('Walk me through what happened.', m)).toBe(true);
    expect(bannedQuestionShape('Tell me more about the costs.', m)).toBe(true);
    expect(bannedQuestionShape('When did you realize that amount would change things?', m)).toBe(true);
    expect(bannedQuestionShape('Is there a time that stands out?', m)).toBe(true);
    expect(bannedQuestionShape('What happened that made you feel that way?', m)).toBe(true);
    expect(bannedQuestionShape('When did that become clear to you?', m)).toBe(true);
    expect(bannedQuestionShape('How many days a week are your kids in care?', m)).toBe(false);
  });

  it('retries a banned opener once, then keeps a plain question', async () => {
    const m = transcript.slice(0, 6);
    const seen: string[] = [];
    const complete = async (system: string, _m: unknown, max: number) => {
      if (max === 5) return 'NO';
      seen.push(system);
      return seen.length === 1 ? 'Walk me through what you pay each month.' : 'About how much of your pay does that take?';
    };
    const turn = await storyGuideReply(campaign, m, complete);
    expect(turn.reply).toBe('About how much of your pay does that take?');
    expect(seen).toHaveLength(2);
  });
});
