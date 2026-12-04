import { describe, expect, it } from 'vitest';
import { buildFallbackMessage } from '@/components/contact/MessageStep';

const rep = { name: 'Jordan Reyes', lastName: 'Reyes', title: 'Senator' } as never;
const base = { contactMethod: 'email', ask: 'que el distrito contrate un maestro', personalWhy: '', userName: 'Pat', address: null } as never;

describe('fallback letter from a Spanish label', () => {
  it('keeps the label, never a generic line', () => {
    const m = buildFallbackMessage(rep, { ...(base as object), issue: 'falta de maestro de matemáticas en la escuela' } as never);
    expect(m.subject).toBe('From your constituent: falta de maestro de matemáticas en la escuela');
    expect(m.body).toContain('I am writing about falta de maestro de matemáticas en la escuela.');
    expect(m.subject).not.toMatch(/A letter from your constituent/);
    expect(m.body).not.toContain('this issue');
  });
});
