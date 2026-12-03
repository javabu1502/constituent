import { describe, it, expect } from 'vitest';
import { counted, noun } from '../plural';

describe('plural', () => {
  it('uses the singular only for exactly one', () => {
    expect(counted(1, 'letter')).toBe('1 letter');
    expect(counted(0, 'letter')).toBe('0 letters');
    expect(counted(2, 'letter')).toBe('2 letters');
    expect(counted(1, 'person', 'people')).toBe('1 person');
    expect(counted(1200, 'person', 'people')).toBe('1,200 people');
    expect(counted(1, 'story', 'stories')).toBe('1 story');
    expect(noun(3, 'hour')).toBe('hours');
  });
});
