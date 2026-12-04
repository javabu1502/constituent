import { describe, it, expect } from 'vitest';
import { buildEnvelope } from '@/lib/envelope';
import type { Official } from '@/lib/types';

const mayor = { id: 'm1', name: 'Kate Marshall', lastName: 'Marshall', title: 'Mayor', level: 'local', state: 'NV' } as unknown as Official;
const base = {
  committeeName: null, verb: null, stageGoal: null, headline: 'data centers',
  senderName: 'Test Person', city: 'Reno', stateCode: 'NV', zip: '89506-2933', signature: false,
} as const;

describe('the opening of a letter to a local official', () => {
  it('states only where they live when there is no bill to name', () => {
    const msg = buildEnvelope('I want elected officials to stop approving new data centers.', mayor, { ...base, billRef: null });
    expect(msg.body).not.toMatch(/this issue/);
    expect(msg.body).not.toMatch(/89506/);
    expect(msg.body).toMatch(/Reno, NV\./);
  });
  it('still names the bill when there is one', () => {
    const msg = buildEnvelope('Please reject it.', mayor, { ...base, billRef: 'Ordinance 24-17' });
    expect(msg.body).toMatch(/Ordinance 24-17/);
    expect(msg.body).not.toMatch(/89506-2933/);
  });
});
