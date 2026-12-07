import { describe, it, expect } from 'vitest';
import { looksSpanishText } from '../spanish-detect';
import { looksSpanish } from '../interview-handoff';
import { classifyAnswer as engineClassify } from '../guide-engine/answer';
import { classifyAnswer as storyClassify } from '../copy/storyteller';
import { isPureHedge } from '../contact-guide-guards';
import { joinOriginalTurns, formatOriginalWordsBlock } from '../language';
import { langOf } from '../story-guide-guards';

describe('one Spanish detector for the chats', () => {
  it.each([
    'no tenemos agua caliente desde enero',
    'mi mama usa oxigeno',
    'Arreglen la calle Wells',
    'quiero que arreglen la renta',
    'necesito ayuda con mi renta',
    'soy maestra y estoy cansada',
    'Mi hijo no tiene seguro medico',
  ])('reads %s as Spanish', (t) => {
    expect(looksSpanishText(t)).toBe(true);
    expect(looksSpanish(t)).toBe(true);
  });
  it.each([
    'no',
    'me too',
    'mi casa restaurant on Wells closed',
    'que sera',
    'my son lost his job',
    'I want the city to fix the road',
    'Pros and cons of the new bill',
    'no way, my mom is sick',
    'hay bales for the farm',
  ])('does not read %s as Spanish', (t) => {
    expect(looksSpanishText(t)).toBe(false);
  });
  it('story langOf follows unaccented Spanish', () => {
    expect(langOf(null, [{ role: 'user', content: 'mi mama usa oxigeno' }])).toBe('es');
    expect(langOf(null, [{ role: 'user', content: 'me too' }])).toBe('en');
  });
});

describe('Spanish declines and write-it, both classifiers', () => {
  const declines = ['ya dije todo', 'es todo', 'eso es todo', 'Eso es todo.', 'no tengo nada mas que decir', 'no tengo nada más que decir', 'nada mas', 'nada más'];
  const writeIt = ['escribelo tu', 'escríbelo tú', 'escríbalo usted', 'escribalo usted'];
  it.each(declines)('engine: %s is not an answer', (t) => {
    expect(engineClassify(t)).not.toBe('answer');
  });
  it.each(declines)('story: %s is a decline', (t) => {
    expect(storyClassify(t)).toBe('decline');
  });
  it.each(writeIt)('engine: %s is just_write', (t) => {
    expect(engineClassify(t)).toBe('just_write');
  });
  it.each(writeIt)('story: %s is write_it', (t) => {
    expect(storyClassify(t)).toBe('write_it');
  });
  it('a phrase inside a longer sentence is an answer', () => {
    expect(engineClassify('es todo lo que tengo para mis hijos')).toBe('answer');
    expect(storyClassify('es todo lo que tengo para mis hijos')).not.toBe('decline');
    expect(storyClassify('es todo lo que tengo para mis hijos y no alcanza para la renta este mes')).not.toBe('decline');
    expect(engineClassify('Dije todo eso porque mi hijo no tiene seguro y la clinica queda lejos')).toBe('answer');
    expect(storyClassify('mi mama dice que escribelo todo en una carta larga para el alcalde porque nadie escucha')).not.toBe('write_it');
  });
  it('isPureHedge takes the short Spanish declines, not a sentence that holds one', () => {
    for (const t of ['ya dije todo', 'eso es todo', 'nada mas', 'no tengo nada mas que decir', 'escribelo tu']) expect(isPureHedge(t)).toBe(true);
    expect(isPureHedge('es todo lo que tengo para mis hijos')).toBe(false);
  });
});

describe('original words block', () => {
  it('ends each turn as its own sentence without changing words', () => {
    const text = joinOriginalTurns(['quieren cobrar 40 por el limite no', 'los $40 es mucho.', 'ayuden  ']);
    expect(text).toBe('quieren cobrar 40 por el limite no.\nlos $40 es mucho.\nayuden.');
    expect(formatOriginalWordsBlock({ language: 'es', text })).toContain('limite no.\nlos $40');
  });
  it('keeps question and exclamation marks and skips empty turns', () => {
    expect(joinOriginalTurns(['¿por qué?', '', 'no me alcanza!'])).toBe('¿por qué?\nno me alcanza!');
  });
});
