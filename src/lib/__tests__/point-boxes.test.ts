import { describe, it, expect } from 'vitest';
import { templateToPointBoxes, pointBoxesToTemplate, parseTalkingPoints } from '../talking-points';
import { letterAnatomy } from '../letter-anatomy';
import { recipientsModePayload, COMMITTEE_ADDRESS_RULES } from '../committee-recipients';

describe('talking points, one box per point', () => {
  it('a stored template loads one box per line and saves back unchanged', () => {
    const stored = 'Child care costs more than rent\nProviders are closing\nFund the program';
    const boxes = templateToPointBoxes(stored);
    expect(boxes).toEqual(['Child care costs more than rent', 'Providers are closing', 'Fund the program']);
    expect(pointBoxesToTemplate(boxes)).toBe(stored);
  });

  it('keeps list markers and a single paragraph as they were stored', () => {
    for (const stored of ['- One point here\n- Another point here', 'One sentence. Another sentence.']) {
      expect(pointBoxesToTemplate(templateToPointBoxes(stored))).toBe(stored);
    }
  });

  it('downstream parsing reads the same points after a round trip', () => {
    const stored = 'Cars are good\r\n\r\nWe love Cars\n  Buses are fun  ';
    const saved = pointBoxesToTemplate(templateToPointBoxes(stored));
    expect(parseTalkingPoints(saved)).toEqual(parseTalkingPoints(stored));
  });

  it('a line break inside a box becomes a space, so one box is one point', () => {
    const saved = pointBoxesToTemplate(['A long point that\nwrapped onto a second line', '', '  Second point  ']);
    expect(saved).toBe('A long point that wrapped onto a second line\nSecond point');
    expect(parseTalkingPoints(saved)).toHaveLength(2);
  });

  it('nothing stored is no boxes, and empty boxes store nothing', () => {
    expect(templateToPointBoxes(null)).toEqual([]);
    expect(pointBoxesToTemplate(['', '  '])).toBe('');
  });
});

describe('the sample letter shows the organisation\'s points', () => {
  it('adds them exactly as written', () => {
    const parts = letterAnatomy({ level: 'federal', billRef: 'H.R. 1', talkingPoints: ['Point one.', 'Point two.'] });
    const points = parts.find((p) => p.label === 'Your points');
    expect(points?.source).toBe('org');
    expect(points?.sample).toBe('Point one.\nPoint two.');
  });

  it('keeps points apart even when they have no full stop', () => {
    const parts = letterAnatomy({ level: 'federal', talkingPoints: ['Child care costs more than rent', 'Providers are closing'] });
    expect(parts.find((p) => p.label === 'Your points')?.sample).toBe('Child care costs more than rent\nProviders are closing');
  });

  it('has no points part without points', () => {
    expect(letterAnatomy({ level: 'federal' }).some((p) => p.label === 'Your points')).toBe(false);
  });

  it('shows the typed ask as the organisation\'s', () => {
    const ask = letterAnatomy({ level: 'federal', ask: 'Cosponsor before Friday.' }).find((p) => p.label === 'The ask');
    expect(ask).toMatchObject({ source: 'org', sample: 'Cosponsor before Friday.' });
  });
});

describe('the committee address rule the form sends', () => {
  it('a committee action with an address sends the chosen rule, default first', () => {
    expect(COMMITTEE_ADDRESS_RULES[0][0]).toBe('when_no_member');
    expect(recipientsModePayload({ committeeAction: true, addressCount: 1, mode: 'when_no_member' })).toEqual({ recipients_mode: 'when_no_member' });
    expect(recipientsModePayload({ committeeAction: true, addressCount: 1, mode: 'always' })).toEqual({ recipients_mode: 'always' });
  });

  it('sends no rule without an address, or outside a committee action', () => {
    expect(recipientsModePayload({ committeeAction: true, addressCount: 0, mode: 'when_no_member' })).toEqual({});
    expect(recipientsModePayload({ committeeAction: false, addressCount: 2, mode: 'when_no_member' })).toEqual({});
  });
});
