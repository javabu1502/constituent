import { describe, expect, it } from 'vitest';
import { campaignGuideCtx, campaignGuideDef, canDraftFromGuide, HANDOFF_EN, HANDOFF_ES, LAST_QUESTION, USEFUL_ANSWER } from '@/lib/campaign-guide-state';
import { participateCopy } from '@/lib/copy/participate';
import { ackAllowed, cleanQuestion, deriveState, planTurn, runTurn, type GuideDef, type Msg } from '@/lib/guide-engine';

const engineDef: GuideDef = { ...campaignGuideDef, ceiling: () => 3 };
describe('owner-approved wording', () => {
  it('has the exact final strings in both languages', () => {
    expect(HANDOFF_EN).toBe("I have what I need to draft your letter. Press 'Draft my letter' when you're ready. You can edit every word.");
    expect(HANDOFF_ES).toBe("Tengo lo que necesito para redactar su carta. Pulse 'Redactar mi carta' cuando quiera. Puede editar cada palabra.");
    expect(LAST_QUESTION).toEqual({ en: 'One more question.', es: 'Una pregunta más.' });
    expect(USEFUL_ANSWER.en).toBe('Specifics help your officials understand: a number, a date, what you have seen. Share only what you want to.');
    expect(USEFUL_ANSWER.es).toBe('Los detalles ayudan a sus funcionarios a entender: un número, una fecha, lo que ha visto. Comparta solo lo que quiera.');
    expect(participateCopy('en').draftMyMessage).toBe('Draft my letter');
    expect(participateCopy('es').draftMyMessage).toBe('Redactar mi carta');
  });

  it('puts the useful-answer paragraph before the opening question, keeping every fallback', () => {
    const en = participateCopy('en').guideGreeting('free school breakfast');
    expect(en.indexOf(USEFUL_ANSWER.en)).toBeGreaterThan(en.indexOf('There is no rush'));
    expect(en.indexOf(USEFUL_ANSWER.en)).toBeLessThan(en.indexOf('To start:'));
    expect(participateCopy('en').guideGreeting(null, { openingQuestion: 'How has the clinic helped your family?' })).toContain('To start: How has the clinic helped your family?');
    const es = participateCopy('es').guideGreeting(null, { billRef: 'AB1' });
    expect(es.indexOf(USEFUL_ANSWER.es)).toBeLessThan(es.indexOf('Para empezar:'));
  });

  it('the hand-off sentence is read as handed off by the client and the engine', () => {
    for (const h of [HANDOFF_EN, HANDOFF_ES]) {
      expect(engineDef.handoffPattern.test(h)).toBe(true);
      expect(canDraftFromGuide([{ role: 'assistant', content: 'hi' }, { role: 'user', content: 'x y z' }, { role: 'assistant', content: h }])).toBe(true);
    }
  });
});

const ctxFor = (lang: 'en' | 'es') => campaignGuideCtx({ lang, subject: lang === 'en' ? 'free school breakfast' : 'el desayuno escolar', flags: { positionOpen: false, openingQuestion: false } });
const G: Msg = { role: 'assistant', content: 'Hi. To start: how does it affect you or people you know?' };

describe('"One more question."', () => {
  it('opens the question that reaches the ceiling, in both languages, with exactly one question after it', async () => {
    for (const [lang, a1, q1, a2, q2, a3, q3, want] of [
      ['en', 'yes', 'What connection do you have to free school breakfast?', 'teacher', 'What have you seen in your classroom?', 'kids are tired', 'How many students come in without breakfast?', 'One more question. '],
      ['es', 'sí', '¿Qué relación tiene usted con el desayuno escolar?', 'maestra', '¿Qué ha visto en su salón?', 'tienen sueño', '¿Cuántos estudiantes llegan sin desayuno?', 'Una pregunta más. '],
    ] as const) {
      const ctx = ctxFor(lang);
      const m1: Msg[] = [G, { role: 'user', content: a1 }, { role: 'assistant', content: q1 }, { role: 'user', content: a2 }, { role: 'assistant', content: q2 }, { role: 'user', content: a3 }];
      const r = await runTurn({ def: engineDef, ctx, messages: m1, complete: async () => q3 });
      expect(r.plan.kind === 'question' && r.plan.last).toBe(true);
      expect(r.reply.startsWith(want)).toBe(true);
      expect((r.reply.match(/\?/g) ?? []).length).toBe(1);
      // never twice: the state reads the prefix back, and the next plan is the hand-off at the ceiling
      const m2: Msg[] = [...m1, { role: 'assistant', content: r.reply }, { role: 'user', content: lang === 'en' ? 'not sure' : 'no sé' }];
      expect(planTurn(engineDef, ctx, m2).kind).toBe('handoff');
      expect(deriveState(engineDef, ctx, m2).asked.filter((x) => x.lastSaid)).toHaveLength(1);
    }
  });

  it('is never sent when more questions can follow, and the model cannot add it itself', async () => {
    const ctx = ctxFor('en');
    const r = await runTurn({ def: engineDef, ctx, messages: [G, { role: 'user', content: 'My son is in the second grade at Smith Elementary' }], complete: async () => 'One more question. What has he told you about breakfast at school?' });
    expect(r.reply).not.toMatch(/^One more question/);
    expect(cleanQuestion('One more question. What has he said?')).toBe('What has he said?');
  });

  it('does not use up the acknowledgement', () => {
    const ctx = ctxFor('en');
    const msgs: Msg[] = [G, { role: 'user', content: 'I have been a teacher for 9 years' }, { role: 'assistant', content: 'One more question. What have you seen in your classroom?' }, { role: 'user', content: 'I have 22 students' }];
    expect(ackAllowed(engineDef, deriveState(engineDef, ctx, msgs), msgs)).toBe(true);
  });
});
