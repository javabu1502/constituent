import { describe, expect, it } from 'vitest';
import { billOrigin, companionFor } from '@/lib/bill-chamber';
import { buildEnvelope, validateCampaignAsk } from '@/lib/envelope';
import type { Official } from '@/lib/types';

const off = (level: Official['level'], chamber: Official['chamber'], title: string): Official => ({ id: title, name: `${title} Smith`, title, level, chamber, party: 'D', state: 'NV' });
const rep = off('federal', 'house', 'Representative');
const sen = off('federal', 'senate', 'Senator');
const stSen = off('state', 'upper', 'State Senator');
const asm = off('state', 'lower', 'Assemblymember');
const env = (o: Official, billRef: string, ask: string, extra: object = {}) =>
  buildEnvelope('Core text.', o, { committeeName: null, verb: 'support', billRef, stageGoal: null, headline: 'h', senderName: 'A', city: 'Reno', stateCode: 'NV', zip: '89501', coreAsk: ask, ...extra });

describe('which chamber a bill is in', () => {
  it.each([['H.R. 2718', 'federal', 'house'], ['HR 3390', 'federal', 'house'], ['H.J.Res. 4', 'federal', 'house'], ['S. 1318', 'federal', 'senate'], ['S.J.Res. 9', 'federal', 'senate'], ['AB 164', 'state', 'lower'], ['SB 302', 'state', 'upper'], ['HB 12', 'state', 'lower'], ['AB1', 'state', 'lower']] as const)('%s', (ref, level, want) => {
    expect(billOrigin(ref, level)).toBe(want);
  });
});

describe('the cosponsor ask goes to the chamber the bill is in (round 2, B5)', () => {
  it('a House bill: Representatives are asked to cosponsor, Senators to support', () => {
    const r = env(rep, 'H.R. 2718', 'Please cosponsor H.R. 2718.');
    const s = env(sen, 'H.R. 2718', 'Please cosponsor H.R. 2718.');
    expect(r.body).toContain('Please cosponsor H.R. 2718.');
    expect(s.body).toContain('Please support H.R. 2718.');
    expect(s.body).not.toMatch(/cosponsor/i);
    expect(s.subject).toBe('Please support H.R. 2718');
  });
  it('the stage goal alone does the same', () => {
    const s = env(sen, 'H.R. 3390', 'Please cosponsor H.R. 3390.', { stageGoal: 'cosponsor' });
    expect(s.subject).toBe('Please support H.R. 3390');
    expect(s.body).not.toMatch(/cosponsor/i);
  });
  it('names a Senate companion when the campaign does', () => {
    const s = env(sen, 'H.R. 2718', 'Please cosponsor H.R. 2718.', { campaignText: 'The Senate companion is S. 1318.' });
    expect(s.body).toContain('Please support H.R. 2718, or its companion S. 1318.');
  });
  it('a Senate bill mirrors: Senators cosponsor, Representatives support', () => {
    expect(env(sen, 'S. 1318', 'Please cosponsor S. 1318.').body).toContain('Please cosponsor S. 1318.');
    expect(env(rep, 'S. 1318', 'Please cosponsor S. 1318.').body).toContain('Please support S. 1318.');
  });
  it('state: an Assembly bill is cosponsored by Assembly members, state senators are asked to support', () => {
    expect(env(asm, 'AB 164', 'Please cosponsor AB 164.').body).toContain('Please cosponsor AB 164.');
    const s = env(stSen, 'AB 164', 'Please cosponsor AB 164.');
    expect(s.body).toContain('Please support AB 164.');
    expect(s.body).not.toMatch(/cosponsor/i);
    expect(env(asm, 'SB 302', 'Please cosponsor SB 302.').body).toContain('Please support SB 302.');
  });
  it('a vote ask is left alone', () => {
    expect(env(sen, 'H.R. 2718', 'Please vote yes on H.R. 2718.').body).toContain('Please vote yes on H.R. 2718.');
  });
  it('companionFor finds only a bill from the official\'s own chamber', () => {
    expect(companionFor('Companion S. 1318 and H.R. 2718', 'H.R. 2718', sen)).toBe('S. 1318');
    expect(companionFor('Companion S. 1318', 'H.R. 2718', rep)).toBeNull();
  });
});

describe('the organization\'s own cosponsor ask is no longer thrown away', () => {
  it('"Please cosponsor H.R. 2718." passes for a support campaign with no stage goal', () => {
    expect(validateCampaignAsk('Please cosponsor H.R. 2718.', 'H.R. 2718', 'support', null)).toBe(true);
    expect(validateCampaignAsk('Please cosponsor H.R. 2718.', 'H.R. 2718', 'oppose', null)).toBe(false);
  });
});
