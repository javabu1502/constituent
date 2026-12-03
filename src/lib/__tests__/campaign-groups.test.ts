import { describe, it, expect } from 'vitest';
import { splitFinished, isFinishedCampaign, clipAtWord } from '../campaign-groups';

describe('splitFinished', () => {
  it('keeps live campaigns first and moves closed and decided ones to finished', () => {
    const rows = [
      { id: 'a', status: 'active', outcome: null },
      { id: 'b', status: 'paused', outcome: null },
      { id: 'c', status: 'active', outcome: 'passed' },
      { id: 'd', status: 'active', outcome: 'failed' },
      { id: 'e', status: 'active', outcome: 'died_committee' },
      { id: 'f', status: null, outcome: null },
    ];
    const { live, finished } = splitFinished(rows);
    expect(live.map((r) => r.id)).toEqual(['a', 'f']);
    expect(finished.map((r) => r.id)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('treats a campaign with no outcome and an active status as live', () => {
    expect(isFinishedCampaign({ status: 'active', outcome: null })).toBe(false);
  });

  it('returns empty groups for no campaigns', () => {
    expect(splitFinished([])).toEqual({ live: [], finished: [] });
  });
});

describe('clipAtWord', () => {
  it('leaves short text alone', () => {
    expect(clipAtWord('Fund child care', 40)).toBe('Fund child care');
  });

  it('cuts on a word boundary and never mid-word', () => {
    const out = clipAtWord('Raise Nevada child care subsidy rates for working families', 30);
    expect(out).toBe('Raise Nevada child care…');
    expect(out.endsWith('subsi…')).toBe(false);
  });

  it('falls back to a hard cut for one long word', () => {
    expect(clipAtWord('Supercalifragilisticexpialidocious', 10)).toBe('Supercalif…');
  });
});
