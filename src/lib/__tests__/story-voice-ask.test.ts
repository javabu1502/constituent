import { describe, it, expect } from 'vitest';
import { draftHasAsk, restoredAskText } from '../story-ask';
import { composeStory } from '../story-compose';
import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';
import { lengthNoteFor } from '../story-compose';

const g = (content: string) => ({ role: 'assistant' as const, content });
const t = (content: string) => ({ role: 'user' as const, content });
const ASKQ = 'What do you want decision-makers to understand or do about this?';

describe('the ask is in their words, with no frame', () => {
  it('the compose prompt and the ask note no longer mandate "I want decision-makers to"', () => {
    expect(STORY_COMPOSE_PROMPT).not.toMatch(/restates it in their terms only/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/Do not put a frame in front of it/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/Open the library on Saturdays again\./);
    expect(STORY_COMPOSE_PROMPT).toMatch(/I want the library open on Saturdays again\./);
    for (const gave of [true, 'judge'] as const) {
      const note = lengthNoteFor(40, gave, 'open saturdays again');
      expect(note).toMatch(/Open the library on Saturdays again\./);
      expect(note).not.toMatch(/restates it in their terms/);
    }
  });

  it('a dropped ask is restored as their sentence, capital and end mark only', () => {
    expect(restoredAskText('open saturdays again')).toBe('Open saturdays again.');
    expect(restoredAskText('put the stop back')).toBe('Put the stop back.');
    expect(restoredAskText('Fund the therapist positions so they get filled, and make districts tell parents. Soon!')).toBe('Fund the therapist positions so they get filled, and make districts tell parents. Soon!');
    expect(restoredAskText('que ayuden a las familias')).toBe('Que ayuden a las familias.');
    expect(restoredAskText('')).toBe('');
    expect(restoredAskText('open saturdays again')).not.toMatch(/decision-makers/i);
  });

  it('draftHasAsk finds a frame-less ask, a short one, and not an absent one', () => {
    expect(draftHasAsk('The library closed in March.\n\nOpen the library on Saturdays again.', 'open saturdays again')).toBe(true);
    expect(draftHasAsk('The library closed in March.\n\nI want the library open on Saturdays again.', 'open saturdays again')).toBe(true);
    expect(draftHasAsk('The library closed in March.', 'open saturdays again')).toBe(false);
    expect(draftHasAsk('The stop was removed.\n\nPut the stop back.', 'Put the stop back')).toBe(true);
    expect(draftHasAsk('The stop was removed.', 'Put the stop back')).toBe(false);
  });

  const msgs = [g('Hi'), t('The library closed on Saturdays in March and I work weekdays.'), g(ASKQ), t('open saturdays again')];
  it('compose restores their sentence when the draft dropped the ask, never a frame', async () => {
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['libraries'], complete: async () => JSON.stringify({ title: 'The library closed on Saturdays', body: 'The library closed on Saturdays in March. I work weekdays.', ask: 'open saturdays again', notes: [] }) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body.trim().endsWith('Open saturdays again.')).toBe(true);
      expect(r.body).not.toMatch(/decision-makers/i);
    }
  });
  it('compose keeps a draft that already ends with a frame-less ask, once', async () => {
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['libraries'], complete: async () => JSON.stringify({ title: 'The library closed on Saturdays', body: 'The library closed on Saturdays in March. I work weekdays.\n\nOpen the library on Saturdays again.', ask: 'open saturdays again', notes: [] }) });
    expect(r.ok && (r.body.match(/saturdays again/gi) ?? []).length).toBe(1);
  });
});
