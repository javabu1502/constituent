import { describe, it, expect } from 'vitest';
import { detectIssueCategory, detectSpecificIssue } from '../interview-detect';

/**
 * These decide what a conversation is about. The category matcher was a
 * substring matcher over a keyword table, which works until one word appears
 * inside another: "Nevada " contained "va " and "parent" contained "rent".
 * It now matches whole words and reads only the person's own turns.
 */

const user = (...contents: string[]) => contents.map((content) => ({ role: 'user', content }));

describe('detectIssueCategory', () => {
  it('returns null when nothing civic is mentioned', () => {
    expect(detectIssueCategory(user('hello', 'are you there'))).toBeNull();
  });

  it('picks the category with the most keyword hits, not the first rule listed', () => {
    // 'reform' belongs to Criminal Justice, but 'education' and 'school' both
    // belong to Education, so the stronger signal has to win.
    expect(detectIssueCategory(user('we need education reform in our schools'))).toBe('Education');
  });

  it('reads the student loan conversation as Education', () => {
    expect(
      detectIssueCategory(
        user(
          'I want to do something about student loans',
          'I make a good income but work side hustles',
          'full forgiveness for everyone',
        ),
      ),
    ).toBe('Education');
  });

  it.each([
    ['I care about criminal justice reform and sentencing', 'Criminal Justice'],
    ['prescription drug prices are too high', 'Healthcare'],
    ['I am a veteran and the va is failing me', 'Veterans'],
    ['I am worried about ai and privacy', 'Technology'],
    ['rent is too high and I am facing eviction', 'Housing'],
  ])('%s -> %s', (text, expected) => {
    expect(detectIssueCategory(user(text))).toBe(expected);
  });

  // The window is deliberate: by message six the subject is settled, and a
  // later aside should not redirect the research.
  it('only reads the first six messages', () => {
    const msgs = [
      ...user('a', 'b', 'c', 'd', 'e', 'f'),
      ...user('actually this is all about gun violence and background checks'),
    ];
    expect(detectIssueCategory(msgs)).toBeNull();
  });

  it('reads only the person, never the guide', () => {
    const msgs = [
      { role: 'user', content: 'it is the thing I mentioned' },
      { role: 'assistant', content: 'You mean the climate and emissions rules?' },
    ];
    expect(detectIssueCategory(msgs)).toBeNull();
  });

  // Substring matching read these as Veterans and Housing.
  it.each([
    ['I live in Nevada and nothing here works', null],
    ['I am a parent and the playground is unsafe', null],
    ['my apparent problem is the fairway', null],
    ['I maintain that the mountain trail needs work', null],
    ['our schools need more teachers', 'Education'],
    ['taxes keep going up', 'Economy'],
    ['the va lost my paperwork', 'Veterans'],
    ['ai is writing my kid\'s homework', 'Technology'],
  ])('matches whole words only: %s -> %s', (text, expected) => {
    expect(detectIssueCategory(user(text))).toBe(expected);
  });
});

describe('detectSpecificIssue', () => {
  it('takes the first substantive user message', () => {
    expect(detectSpecificIssue(user('hi', 'I want to talk about student loan forgiveness'))).toBe(
      'I want to talk about student loan forgiveness',
    );
  });

  it('skips messages of ten characters or fewer', () => {
    expect(detectSpecificIssue(user('yes', 'ok', 'potholes on my street have wrecked my car'))).toBe(
      'potholes on my street have wrecked my car',
    );
  });

  it('ignores assistant messages', () => {
    const msgs = [
      { role: 'assistant', content: 'What is on your mind today? I can help with that.' },
      { role: 'user', content: 'Medicaid cuts are going to hurt my family badly' },
    ];
    expect(detectSpecificIssue(msgs)).toBe('Medicaid cuts are going to hurt my family badly');
  });

  it('caps at 200 characters', () => {
    const long = 'student loans '.repeat(40);
    expect(detectSpecificIssue(user(long))).toHaveLength(200);
  });

  it('returns an empty string when there is nothing substantive', () => {
    expect(detectSpecificIssue(user('ok', 'yes'))).toBe('');
  });
});
