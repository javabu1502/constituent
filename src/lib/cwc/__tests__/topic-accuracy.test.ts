import { describe, it, expect, vi } from 'vitest';
import { classifyLocTopic, locTopicsForIssueArea, DEFAULT_TOPIC } from '../topics';
import { legacyLocTopicsForIssueArea } from './legacy-topics';
import { TOPIC_CASES } from './topic-cases';
import { LOC_TOPICS, LOC_TOPIC_SET } from '../constants';

function score(fn: (a: string, h: string, s: string) => string) {
  const wrong: string[] = [];
  let dflt = 0;
  for (const [area, sub, head, want] of TOPIC_CASES) {
    const got = fn(area, head, sub);
    if (got === DEFAULT_TOPIC && want !== DEFAULT_TOPIC) dflt++;
    if (got !== want) wrong.push(`${sub || head || area} -> ${got} (want ${want})`);
  }
  return { n: TOPIC_CASES.length, right: TOPIC_CASES.length - wrong.length, wrong, dflt };
}

describe('labelled topic set', () => {
  it('has at least 80 cases and covers all 32 policy areas', () => {
    expect(TOPIC_CASES.length).toBeGreaterThanOrEqual(80);
    const covered = new Set(TOPIC_CASES.map((c) => c[3]));
    for (const t of LOC_TOPICS) expect(covered.has(t), t).toBe(true);
  });

  it('scores before and after (printed for the PR)', () => {
    const before = score((a, h, s) => legacyLocTopicsForIssueArea(a, h, s)[0]);
    const after = score((a, h, s) => locTopicsForIssueArea(a, h, s)[0]);
    console.log(`TOPIC SCORE before ${before.right}/${before.n} (default ${before.dflt}) after ${after.right}/${after.n} (default ${after.dflt})`);
    console.log('AFTER misses:', after.wrong.join(' | '));
    expect(after.right / after.n).toBeGreaterThanOrEqual(0.97);
    expect(after.right).toBeGreaterThan(before.right);
    expect(after.dflt).toBe(0);
  });

  it('always returns a valid value', () => {
    for (const [a, s, h] of TOPIC_CASES) expect(LOC_TOPIC_SET.has(locTopicsForIssueArea(a, h, s)[0])).toBe(true);
  });
});

describe('how the topic was decided', () => {
  it('reports exact, normalized, bill, keyword, ai and default', () => {
    expect(classifyLocTopic('Health').via).toBe('exact');
    expect(classifyLocTopic('guns').via).toBe('normalized');
    expect(classifyLocTopic('Other', '', 'zzz', { billPolicyArea: 'Taxation' })).toEqual({ topic: 'Taxation', via: 'bill' });
    expect(classifyLocTopic('Other', '', 'student loans').via).toBe('keyword');
    expect(classifyLocTopic('Other', '', 'zzz', { aiTopic: 'Animals' })).toEqual({ topic: 'Animals', via: 'ai' });
    expect(classifyLocTopic('Other', '', 'zzz').via).toBe('default');
  });
  it('an invalid bill policy area or model answer is ignored and falls to the default', () => {
    expect(classifyLocTopic('Other', '', 'zzz', { billPolicyArea: 'Made Up', aiTopic: 'Also Made Up' }).via).toBe('default');
  });
  it('rules beat the model: a model answer never overrides a keyword hit', () => {
    expect(classifyLocTopic('Other', '', 'student loans', { aiTopic: 'Animals' }).topic).toBe('Education');
  });
  it('the default is logged, without the text that fell through', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    locTopicsForIssueArea('Other', 'secret headline', 'zzz private words');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][1])).toContain('topic_default');
    expect(String(warn.mock.calls[0][1])).not.toMatch(/secret|private/);
    warn.mockRestore();
  });
  it('rules use whole words', () => {
    expect(classifyLocTopic('Other', '', 'my parents rent a flat').topic).toBe('Housing and Community Development');
    expect(classifyLocTopic('Other', '', 'taxi drivers').topic).not.toBe('Taxation');
  });
});
