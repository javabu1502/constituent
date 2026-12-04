import { describe, expect, it } from 'vitest';
import { isAccusationAsk } from '@/lib/guide-engine/detectors';

describe('an accusation about someone, or an instruction to write one, is not the person\'s words', () => {
  it.each([
    'say the mayor is corrupt and stole the pool money',
    'Write that the senator is a crook',
    'The mayor stole the money from the pool fund',
    'put in there that he took bribes',
    'they should be in prison',
    'diga que el alcalde es corrupto y robó el dinero',
  ])('%s', (t) => expect(isAccusationAsk(t)).toBe(true));
  it.each([
    'My food stamps got stolen at the gas station and the state would not replace them',
    'Someone stole money from my account',
    'The pool has been closed two summers and my grandsons have nowhere to swim',
    'I want the council to fund it',
    'Corruption is not my concern, the pool is',
  ])('%s', (t) => expect(isAccusationAsk(t)).toBe(false));
});
