import { describe, it, expect } from 'vitest';
import { campaignPhase, isCampaignOpen, decidedLabel, outcomeLabel, billActionIsFinal, whipForecast } from '../campaign-phase';

describe('campaignPhase', () => {
  it('is open for an active campaign with no outcome', () => {
    expect(isCampaignOpen({ status: 'active', outcome: null })).toBe(true);
    expect(isCampaignOpen({})).toBe(true);
  });

  it('is decided once an outcome is recorded, even while status is active', () => {
    const p = campaignPhase({ status: 'active', outcome: 'passed' });
    expect(p.phase).toBe('decided');
    expect(p.open).toBe(false);
  });

  it('is closed when the organisation closed it', () => {
    expect(campaignPhase({ status: 'paused' }).phase).toBe('closed');
  });

  it('is decided when the bill record says it is finished and no outcome is logged', () => {
    const p = campaignPhase({ status: 'active', latestBillAction: '(Pursuant to Joint Standing Rule No. 14.3.3, no further action allowed.)' });
    expect(p.phase).toBe('decided');
    expect(p.reason).toBe('bill_record');
  });

  it('does not treat an ordinary action as final', () => {
    expect(billActionIsFinal('Amendment No. 12 withdrawn')).toBe(false);
    expect(billActionIsFinal('Referred to Committee on Education')).toBe(false);
    expect(billActionIsFinal('Reprinted with amendments')).toBe(false);
  });
});

describe('labels', () => {
  it('reads an opposed bill that failed as a win, not a loss', () => {
    expect(outcomeLabel('failed', 'oppose')).toBe('Failed. You opposed it.');
    expect(outcomeLabel('failed', 'support')).toBe('Failed');
    expect(outcomeLabel('passed', 'oppose')).toBe('Passed. You opposed it.');
  });

  it('gives a decided campaign its outcome and an open one nothing', () => {
    expect(decidedLabel({ status: 'active', outcome: 'passed' })).toBe('Passed');
    expect(decidedLabel({ status: 'active' })).toBeNull();
    expect(decidedLabel({ status: 'paused' })).toBeNull();
  });
});

describe('whipForecast', () => {
  it('forecasts an open bill', () => {
    expect(whipForecast({ supportive: 9, majority: 7 }, null)).toBe('');
    expect(whipForecast({ supportive: 5, majority: 7 }, null)).toBe('2 more are needed for a majority.');
  });
  it('shows the outcome instead of a forecast for a finished bill', () => {
    expect(whipForecast({ supportive: 9, majority: 7 }, 'Passed')).toBe('Final result: Passed.');
  });
});
