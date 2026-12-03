import { describe, it, expect } from 'vitest';
import { storyGuideReply } from '../story-guide-turn';
import { bannedQuestionShape, nextConcreteQuestion, isRepeatQuestion, earlierGuideQuestions } from '../story-guide-questions';
import { askedMoreThanOne } from '../story-interview-prompt';
import {
  addedStatusPhrases,
  cadencePhrases,
  draftProblemDetails,
  hasRhetoricalCadence,
  plainTitleFromTeller,
  repairDraft,
} from '../story-draft-check';

const campaign = {
  headline: 'Share your child care story',
  description: 'Stories about child care.',
  story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.',
  usage_statement: null,
  language: 'en' as const,
};
const t = (content: string) => ({ role: 'user', content });
const g = (content: string) => ({ role: 'assistant', content });
const FIRST = "I've been working and am struggling to make ends meet. child care is just too much";
const afterFirst = [g('Hi. To start: tell us about a time.'), t(FIRST)];

describe('item 1: the first follow-up is one concrete thing, never an event', () => {
  it('bans the exact phrasings from the live runs in the first follow-up', () => {
    for (const q of [
      'What happened at a particular time that showed you this was a problem?',
      'What happened that made you think about child care and work together?',
      'What happened that made you see child care costs as the main problem?',
    ]) {
      expect(bannedQuestionShape(q, afterFirst)).toBe(true);
    }
    expect(bannedQuestionShape('About how much does child care cost you each month?', afterFirst)).toBe(false);
    expect(bannedQuestionShape('How many days a week are your kids in care?', afterFirst)).toBe(false);
  });

  it('the new phrasings are only banned for the first follow-up', () => {
    const later = [...afterFirst, g('About how much does that cost you each month?'), t('About 800')];
    expect(bannedQuestionShape('What happened with the price?', later)).toBe(false);
  });

  it('retries once, then falls back to the next concrete detail question the code builds', async () => {
    let calls = 0;
    const complete = async (_s: string, _m: unknown, max: number) => {
      if (max === 5) return 'NO';
      calls++;
      return calls === 1 ? 'What happened at a particular time that showed you this was a problem?' : 'What happened that made you see child care costs as the main problem?';
    };
    const turn = await storyGuideReply(campaign, afterFirst, complete);
    expect(calls).toBe(2);
    expect(turn.reply).toBe('About how much does that cost you each month?');
    expect(turn.reply.match(/\?/g)).toHaveLength(1);
  });

  it('keeps the model question when the retry is concrete', async () => {
    let calls = 0;
    const complete = async (_s: string, _m: unknown, max: number) => {
      if (max === 5) return 'NO';
      calls++;
      return calls === 1 ? 'What happened that made you think about child care and work together?' : 'About how much does child care cost you each month?';
    };
    const turn = await storyGuideReply(campaign, afterFirst, complete);
    expect(turn.reply).toBe('About how much does child care cost you each month?');
  });

  it('the fallback list is keyed by what is missing and names nothing they did not say', () => {
    expect(nextConcreteQuestion(afterFirst, false)).toBe('About how much does that cost you each month?');
    // Cost said: next is how often.
    const costSaid = [...afterFirst, g('About how much does that cost you each month?'), t('About 800')];
    expect(nextConcreteQuestion(costSaid, false)).toBe('How often does that come up?');
    // Never a question already asked.
    const asked = [...afterFirst, g('About how much does that cost you each month?'), t('a lot')];
    expect(nextConcreteQuestion(asked, false)).not.toBe('About how much does that cost you each month?');
    // Work question only when they mentioned work.
    expect(nextConcreteQuestion([g('hi'), t('it is hard')], false)).not.toContain('work');
    expect(nextConcreteQuestion([g('hi'), t('it costs $900, every week, for two years, for my kids. I work nights')], false)).toBe('What has changed at work because of this?');
    expect(nextConcreteQuestion([g('hi'), t('child care is too much')], true)).toMatch(/^¿/);
  });
});

describe('the guide never sends two questions and never repeats one', () => {
  it('two questions twice: only the first question is sent', async () => {
    const complete = async (_s: string, _m: unknown, max: number) => (max === 5 ? 'NO' : 'How much does it cost? And how many days a week are the kids in care?');
    const turn = await storyGuideReply(campaign, afterFirst, complete);
    expect(askedMoreThanOne(turn.reply)).toBe(false);
    expect(turn.reply.match(/[?]/g)).toHaveLength(1);
  });

  it('two questions then one: asks again and uses the single question', async () => {
    let calls = 0;
    const complete = async (_s: string, _m: unknown, max: number) => {
      if (max === 5) return 'NO';
      calls++;
      return calls === 1 ? 'How much is it, and how often do you pay?' : 'How often do you pay?';
    };
    const turn = await storyGuideReply(campaign, afterFirst, complete);
    expect(turn.reply).toBe('How often do you pay?');
  });

  it('a repeat of an earlier question is never sent', async () => {
    const msgs = [...afterFirst, g('About how much does that cost you each month?'), t('a lot'), ];
    const complete = async (_s: string, _m: unknown, max: number) => (max === 5 ? 'NO' : 'About how much does that cost you each month?');
    const turn = await storyGuideReply(campaign, msgs, complete);
    expect(isRepeatQuestion(turn.reply, msgs)).toBe(false);
    expect(earlierGuideQuestions(msgs)).toHaveLength(1);
  });
});

describe('item 2: no invented status in the title or the body', () => {
  const teller = [FIRST, "Just that when I go to work almost all of my salary goes to child care. I'm almost thinking of leaving my job and staying home. At least then I'll be with my kids. And just have my husband work", "We're paying about 10k a year"];
  const tellerText = teller.join('\n');

  it('flags the live title and the husband sentence', () => {
    expect(addedStatusPhrases('Working full time but child care takes almost all of my pay', tellerText)).toEqual(['full time']);
    expect(addedStatusPhrases('My husband works too.', tellerText)).toEqual(['husband works']);
  });

  it('leaves a hypothetical a hypothetical', () => {
    expect(addedStatusPhrases("If I leave my job, we would live on my husband's pay alone.", tellerText)).toEqual([]);
    expect(addedStatusPhrases('I want to work but it does not make financial sense.', tellerText)).toEqual([]);
  });

  it('flags status, frequency and duration words the teller never used, and allows ones they did', () => {
    for (const s of ['I work part time.', 'I have two jobs.', 'I am a single mother.', 'I do this alone.', 'It happens every day.', 'It costs this each month.', 'This has gone on for years.', 'This has gone on for months.']) {
      expect(addedStatusPhrases(s, tellerText), s).toHaveLength(1);
    }
    expect(addedStatusPhrases('I work full time.', 'I work full time and it is hard')).toEqual([]);
    expect(addedStatusPhrases('It costs $800 each month.', 'It costs $800 a month')).toEqual([]);
  });

  it('checks the title as well as the body and names the phrase for the retry', () => {
    const probs = draftProblemDetails('We pay about $10,000 a year for child care.', tellerText, 200, null, { title: 'Working full time but child care takes almost all of my pay' });
    const p = probs.find((x) => x.code === 'added_status');
    expect(p?.message).toContain('"full time" (in the title)');
    expect(p?.message).toContain('hypothetical');
    // Body hit.
    const body = draftProblemDetails('My husband works too. We pay about $10,000 a year.', tellerText, 200).find((x) => x.code === 'added_status');
    expect(body?.message).toContain('"husband works"');
  });

  it('removes the sentence, and swaps a flagged title for one in their own words', () => {
    const fixed = repairDraft(
      'Working full time but child care takes almost all of my pay',
      'I am a working parent. My husband works too. We pay about $10,000 a year for child care.',
      teller,
    );
    expect(fixed.body).not.toMatch(/husband works/);
    expect(fixed.body).toContain('$10,000');
    expect(fixed.removed).toEqual(['My husband works too.']);
    expect(fixed.titleReplaced).toBe(true);
    expect(fixed.title).toBe('Child care is just too much');
    expect(plainTitleFromTeller(teller)).toBe('Child care is just too much');
  });

  it('never removes a sentence that holds the only copy of a number', () => {
    const fixed = repairDraft('Child care costs a lot', 'I work part time and we pay $10,000 a year.', teller);
    expect(fixed.body).toContain('$10,000');
  });
});

describe('item 3: colon reveals and "That is the X I am Y"', () => {
  const sentence = 'That is the choice I am weighing: keep working and have almost nothing left from my salary, or leave my job and have my husband be the only one bringing in income.';
  it('catches the exact sentence that got through', () => {
    expect(hasRhetoricalCadence(sentence)).toBe(true);
    expect(hasRhetoricalCadence('That is the choice I am weighing, so I keep thinking.')).toBe(true);
  });
  it('catches the other shapes', () => {
    for (const s of ['That is the question.', 'That is what I want people to see.', 'Here is the problem.', "Here's what happened.", 'That is the trade-off I face.', 'Two things: rent and child care.', 'I have two choices: work or stay home.']) {
      expect(hasRhetoricalCadence(s), s).toBe(true);
    }
    expect(hasRhetoricalCadence('If I keep working, almost all of my salary goes to child care. If I leave my job, we would live on my husband\'s pay.')).toBe(false);
    expect(hasRhetoricalCadence('We leave at 3:30 and pay about $10,000 a year.')).toBe(false);
  });
  it('the retry line names the phrase to avoid', () => {
    const p = draftProblemDetails(sentence, 'keep working leave my job husband', 200).find((x) => x.code === 'cadence');
    expect(p).toBeDefined();
    expect(p?.message).toContain('"That is the choice"');
    expect(p?.detail).toContain('That is the choice');
    expect(cadencePhrases(sentence).length).toBeGreaterThan(0);
  });
  it('a sentence that survives the retry is removed when it loses no number', () => {
    const fixed = repairDraft('Child care costs a lot', `I want to work. ${sentence} I want decision-makers to understand that working does not make financial sense.`, [FIRST]);
    expect(fixed.body).not.toContain('That is the choice');
    expect(fixed.body).toContain('I want to work.');
  });
});
