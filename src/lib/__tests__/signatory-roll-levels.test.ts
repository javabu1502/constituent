import { describe, it, expect } from 'vitest';
import { rollLevelsFor } from '@/components/campaign/SignatoryRolls';

describe('chambers offered for a sign-on letter', () => {
  it('offers only state chambers for a state campaign', () => {
    expect(rollLevelsFor('state')).toEqual(['state_upper', 'state_lower']);
  });
  it('offers only the US House for a federal campaign', () => {
    expect(rollLevelsFor('federal')).toEqual(['federal']);
  });
  it('offers all three when the campaign targets both or is unset', () => {
    expect(rollLevelsFor('both')).toHaveLength(3);
    expect(rollLevelsFor(null)).toHaveLength(3);
  });
});
