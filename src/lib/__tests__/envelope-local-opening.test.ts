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

describe('one constituent line in a state letter', () => {
  const senator = { id: 's1', name: 'Pat Reyes', lastName: 'Reyes', title: 'Senator', level: 'state', chamber: 'upper', district: '15', state: 'NV' } as unknown as Official;
  const o = { committeeName: null, verb: 'support', stageGoal: null, headline: 'lot rent', billRef: 'SB 318', senderName: 'Test Person', city: 'Reno', stateCode: 'NV', zip: '89501' } as const;
  const count = (t: string) => (t.match(/constituent/gi) ?? []).length;
  it('keeps the district line when the opening does not say it', () => {
    const m = buildEnvelope('I support SB 318.', senator, { ...o, coreOpening: 'I live in Reno and I am writing about lot rent.' });
    expect(m.body).toContain('I am a constituent in Senate District 15.');
  });
  it('drops it when the opening already says the writer is a constituent', () => {
    const m = buildEnvelope('I support SB 318.', senator, { ...o, coreOpening: 'I am a constituent writing about mobile home lot rents.' });
    expect(count(m.body)).toBe(1);
    expect(m.body).toContain('I am a constituent writing about mobile home lot rents.');
    expect(m.body).not.toContain('Senate District 15');
  });
});

describe('a local letter opens with the sender\'s own first fact when it names their town', () => {
  const o = { committeeName: null, verb: 'support', stageGoal: null, headline: 'drugstore', billRef: null, senderName: 'Test Person', city: 'Lovelock', stateCode: 'NV', zip: '89419', signature: false } as const;
  it('uses the core opening instead of a stock local opener', () => {
    const m = buildEnvelope('Body.', mayor, { ...o, coreOpening: 'The drugstore here in Lovelock closed in March.' });
    expect(m.body).toContain('The drugstore here in Lovelock closed in March.');
  });
  it('keeps the place opener when the core opening does not name the town', () => {
    const m = buildEnvelope('Body.', mayor, { ...o, coreOpening: 'The drugstore closed in March.' });
    expect(m.body).toMatch(/Lovelock, NV/);
  });
});
