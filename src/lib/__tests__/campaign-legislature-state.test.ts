import { describe, it, expect } from 'vitest';
import { campaignLegislatureState } from '../campaign-actions';
import { listStateCommittees } from '../state-committees';

describe('which legislature a campaign writes to', () => {
  it('a state bill campaign: its state', () => {
    expect(campaignLegislatureState({ bill_level: 'state', bill_state: 'nv', target_level: 'state' })).toBe('NV');
  });

  it('a campaign to a state legislature with no bill: its state', () => {
    // The Wisconsin child care campaign: no bill, so bill_level is null.
    expect(campaignLegislatureState({ bill_level: null, bill_state: 'WI', target_level: 'state' })).toBe('WI');
  });

  it('a campaign to Congress: none', () => {
    expect(campaignLegislatureState({ bill_level: 'federal', bill_state: null, target_level: 'federal' })).toBeNull();
    expect(campaignLegislatureState({ bill_level: null, bill_state: null, target_level: 'federal' })).toBeNull();
  });

  it('a federal bill is never treated as a state campaign, whatever else is set', () => {
    expect(campaignLegislatureState({ bill_level: 'federal', bill_state: 'WI', target_level: 'state' })).toBeNull();
  });

  it('a state campaign with no state on file: none', () => {
    expect(campaignLegislatureState({ bill_level: null, bill_state: null, target_level: 'state' })).toBeNull();
  });

  it('Wisconsin and Georgia have committees to offer', () => {
    expect(listStateCommittees('WI').length).toBeGreaterThan(10);
    expect(listStateCommittees('GA').length).toBeGreaterThan(10);
  });
});
