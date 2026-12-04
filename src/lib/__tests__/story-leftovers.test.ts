import { describe, it, expect } from 'vitest';
import {
  addedStatusPhrases,
  cadencePhrases,
  draftProblemDetails,
  hasRhetoricalCadence,
  plainTitleFromTeller,
  repairDraft,
} from '../story-draft-check';

const FIRST = "I've been working and am struggling to make ends meet. child care is just too much";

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
    const probs = draftProblemDetails('We pay about $10,000 a year for child care.', tellerText, 200, { title: 'Working full time but child care takes almost all of my pay' });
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
