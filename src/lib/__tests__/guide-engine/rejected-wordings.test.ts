/**
 * Every real wording the 2026-12-03 live runs rejected, labelled by hand
 * (keep or reject). The validators must agree with each label, so a fix for a
 * good wording that was rejected cannot loosen the validators for a bad one.
 */
import { describe, expect, it } from 'vitest';
import { deriveState, validateQuestion, type Msg, type QuestionPlan } from '@/lib/guide-engine';
import { contactGuideCtx, contactMode } from '@/lib/contact-guide-state';
import table from './rejected-wordings.json';

interface Row { guide: 'contact'; lang: 'en' | 'es'; subject?: string | null; first?: string; turns: string[]; plan: [string, string]; question: string; label: 'keep' | 'reject'; code?: string; was: string }

const G: Msg = { role: 'assistant', content: 'Hi.' };

function run(r: Row) {
  const users = [r.first!, ...r.turns];
  // The guide's earlier questions are not needed: the state reads answers and the asked log, and the asked log is empty.
  const messages: Msg[] = [G];
  users.forEach((u, i) => { if (i > 0) messages.push({ role: 'assistant', content: 'What else?' }); messages.push({ role: 'user', content: u }); });
  const plan: QuestionPlan = { kind: 'question', piece: r.plan[0], target: r.plan[1], fixed: false };
  const mode = contactMode(users, () => 'x');
  const ctx = contactGuideCtx({ lang: r.lang, mode });
  return validateQuestion(r.question, { def: mode.def, ctx, plan, state: deriveState(mode.def, ctx, messages) });
}

describe('rejected wordings from the live runs', () => {
  for (const r of table.cases as Row[]) {
    it(`${r.guide} ${r.lang} ${r.label}: ${r.question}`, () => {
      const f = run(r);
      if (r.label === 'keep') expect(f, `${r.was}: ${JSON.stringify(f)}`).toBeNull();
      else expect(f?.code, r.was).toBe(r.code);
    });
  }
});
