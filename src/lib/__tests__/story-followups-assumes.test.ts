import { describe, expect, it } from 'vitest';
import { assumesIsWhatIsAsked } from '@/lib/story-guide-guards';
import { buildGuideBlocks } from '@/lib/story-guide-prompt';

const Q = 'Después de pagar los $60 al vecino, ¿logró ir a la cita en Twin Falls?';
const Q_NO_MARK = 'Después de pagar los $60 al vecino, logró ir a la cita en Twin Falls?';

describe('the "assumes" waiver for an honest yes/no question', () => {
  it('waives a Spanish yes/no question whose note came back in English', () => {
    expect(assumesIsWhatIsAsked('that she paid the neighbor $60 and made it to the appointment', Q_NO_MARK, 'es')).toBe(true);
    expect(assumesIsWhatIsAsked('that she paid the neighbor $60', Q, 'es')).toBe(true);
  });
  it('waives when a Spanish note restates what the question asks, and not on words alone', () => {
    expect(assumesIsWhatIsAsked('que logró ir a la cita en Twin Falls', Q_NO_MARK, 'es')).toBe(true);
    expect(assumesIsWhatIsAsked('que pagó los $60 al vecino', Q_NO_MARK, 'es')).toBe(true);
  });
  it('still rejects a Spanish note about something the question does not ask', () => {
    expect(assumesIsWhatIsAsked('que perdió el empleo y se mudó de ciudad', Q_NO_MARK, 'es')).toBe(false);
  });
  it('an open question that presupposes is never waived, in either language', () => {
    expect(assumesIsWhatIsAsked('que pagó a un abogado', '¿Cuánto le costó el abogado?', 'es')).toBe(false);
    expect(assumesIsWhatIsAsked('that they were fired', 'How did you get by after you were fired?', 'en')).toBe(false);
  });
  it('English behaves as before', () => {
    expect(assumesIsWhatIsAsked('the AC is fixed and working', 'Is the AC working now?', 'en')).toBe(true);
  });
  it('the wording prompt asks for the note in the question\'s language', () => {
    const blocks = buildGuideBlocks({ headline: 'h', description: 'd', story_prompt: null } as never, { asked: [], declined: [], facts: [], words: 0, left: 3, terse: false, hardship: false, hint: null, kinds: [], gone: [], lang: 'es' } as never);
    expect(JSON.stringify(blocks)).toMatch(/same language as your question/);
  });
});
