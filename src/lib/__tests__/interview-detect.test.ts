import { describe, it, expect } from 'vitest';
import { detectIssueCategory, detectSpecificIssue } from '../interview-detect';

/**
 * The guided interview enriches its prompt with real legislative data once a
 * category emerges, and these two functions decide what it looks up. They had
 * no coverage. A miscategorised conversation quietly researches the wrong
 * subject and the person never learns why the bills they were shown were
 * unrelated.
 *
 * Both are substring matchers over a keyword table, which is the kind of
 * thing that works until one word appears inside another.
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

  it('reads assistant turns too, since the assistant names the issue back', () => {
    const msgs = [
      { role: 'user', content: 'it is the thing I mentioned' },
      { role: 'assistant', content: 'You mean the climate and emissions rules?' },
    ];
    expect(detectIssueCategory(msgs)).toBe('Environment');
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
