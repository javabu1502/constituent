import { describe, it, expect } from 'vitest';
import { interviewHandoffActions } from '../contact-handoff';
import { identityError, transcriptLanguage } from '../contact-identity';
import { congressChannel } from '../cwc-client';

const result = { issue: 'Rent', issueCategory: 'Housing', ask: 'Cap increases', personalWhy: 'My rent went up', suggestedTone: 'personal' } as never;

describe('interview handoff', () => {
  const actions = interviewHandoffActions(
    result,
    [
      { role: 'assistant', content: 'Hi' },
      { role: 'user', content: ' My rent went up ' },
    ],
    (t) => t,
  );
  it('goes straight to the address step with no confirmation action', () => {
    expect(actions[actions.length - 1]).toEqual({ type: 'GO_TO_STEP', payload: 'address' });
    expect(actions.filter((a) => a.type === 'GO_TO_STEP')).toHaveLength(1);
  });
  it('fills the story and keeps the transcript before advancing', () => {
    const types = actions.map((a) => a.type);
    expect(types.slice(0, 3)).toEqual(['SET_ISSUE', 'SET_ASK', 'SET_PERSONAL_WHY']);
    expect(types.indexOf('SET_INTERVIEW')).toBeLessThan(types.indexOf('GO_TO_STEP'));
  });
});

describe('details step validation', () => {
  const ok = { userName: 'Ana Lopez', userPrefix: 'Ms.', userEmail: 'ana@example.com' };
  it('requires a name', () => {
    expect(identityError({ ...ok, userName: ' ' }, false)).toMatch(/name/);
  });
  it('requires first and last name, title and email for Congress', () => {
    expect(identityError({ ...ok, userName: 'Ana' }, true)).toMatch(/first and last/);
    expect(identityError({ ...ok, userPrefix: '' }, true)).toMatch(/title/);
    expect(identityError({ ...ok, userEmail: '' }, true)).toMatch(/email/);
    expect(identityError(ok, true)).toBeNull();
  });
  it('makes title and email optional when Congress delivery is off', () => {
    expect(identityError({ userName: 'Ana', userPrefix: '', userEmail: '' }, false)).toBeNull();
  });
});

describe('language', () => {
  it('follows the language of the interview', () => {
    expect(transcriptLanguage(null)).toBe('en');
    expect(transcriptLanguage([{ role: 'user', content: 'quiero ayuda con la renta porque no es justa' }])).toBe('es');
  });
});

describe('review step channel', () => {
  it('is the shared decision: no congressional channel when CWC is off', () => {
    const offices = { loaded: true, codes: new Set<string>(), webformIds: new Set(['C001113']) };
    const o = { id: 'C001113', level: 'federal' } as never;
    expect(congressChannel(o, offices, { prefix: 'Ms.', email: 'a@b.co', street: '1 St', zip: '89501' })).toBeNull();
  });
});

import { initialComposeMode } from '../contact-handoff';
import { participateCopy } from '../copy/participate';

describe('back from the details step', () => {
  const chat = [
    { role: 'assistant' as const, content: 'Hi' },
    { role: 'user' as const, content: 'rent' },
  ];
  it('returns to the chat when the person came through it', () => {
    expect(initialComposeMode({ issue: 'Rent', ask: 'Cap', interviewTranscript: chat })).toBe('interview');
  });
  it('returns to the form when the person wrote it themselves', () => {
    expect(initialComposeMode({ issue: 'Rent', ask: 'Cap', interviewTranscript: null })).toBe('write');
  });
  it('starts on the chat when nothing is filled in', () => {
    expect(initialComposeMode({ issue: '', ask: '', interviewTranscript: null })).toBe('interview');
  });
});

describe('Spanish validation errors', () => {
  it('uses the Spanish strings', () => {
    expect(identityError({ userName: '', userPrefix: '', userEmail: '' }, false, 'es')).toBe(participateCopy('es').errName);
    expect(identityError({ userName: 'Ana', userPrefix: 'Ms.', userEmail: 'a@b.co' }, true, 'es')).toBe(participateCopy('es').errFullName);
    expect(participateCopy('es').errEmail).not.toBe(participateCopy('en').errEmail);
    expect(identityError({ userName: '', userPrefix: '', userEmail: '' }, false)).toBe('Please enter your name');
  });
});
