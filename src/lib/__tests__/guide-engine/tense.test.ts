/**
 * A generated question follows the tense of their last answer: after "I was a
 * child that was hungry", the change question is "have changed ... then", not
 * "would change for you".
 */
import { describe, it, expect } from 'vitest';
import { aboutThePast, classifyQuestion, deriveState, generateQuestion, type GuideCtx, type Msg, type QuestionPlan } from '@/lib/guide-engine';
import { campaignGuideCtx, campaignGuideDef } from '@/lib/campaign-guide-state';

const ctxFor = (lang: 'en' | 'es' = 'en'): GuideCtx => campaignGuideCtx({ lang, subject: 'free school breakfast', flags: { positionOpen: false, openingQuestion: false } });
const plan: QuestionPlan = { kind: 'question', piece: 'change', target: '', fixed: false };
const talk = (...user: string[]): Msg[] => {
  const out: Msg[] = [{ role: 'assistant', content: 'Hi.' }];
  user.forEach((u) => out.push({ role: 'user', content: u }));
  return out;
};

describe('tense of the generated change question', () => {
  it('uses the past after a past-tense disclosure', () => {
    const ctx = ctxFor();
    const state = deriveState(campaignGuideDef, ctx, talk('I was a child that was hungry'));
    const q = generateQuestion(campaignGuideDef, ctx, plan, state);
    expect(q).toBe('What would free school breakfast have changed for you then?');
    expect(classifyQuestion(campaignGuideDef, q!)?.piece).toBe('change');
  });
  it('keeps the present after a present-tense answer', () => {
    const ctx = ctxFor();
    const state = deriveState(campaignGuideDef, ctx, talk('My son eats breakfast at school every day'));
    expect(generateQuestion(campaignGuideDef, ctx, plan, state)).toBe('What would free school breakfast change for your son?');
    const own = deriveState(campaignGuideDef, ctx, talk('I skip breakfast at school every day'));
    expect(generateQuestion(campaignGuideDef, ctx, plan, own)).toBe('What would free school breakfast change for you?');
  });
  it('follows the same rule in Spanish', () => {
    const ctx = ctxFor('es');
    const state = deriveState(campaignGuideDef, ctx, talk('Cuando era niña mi escuela no tenía desayuno gratis'));
    const q = generateQuestion(campaignGuideDef, ctx, plan, state);
    expect(q).toMatch(/habría cambiado/);
    expect(q).not.toMatch(/\b(tu|tus|te)\b/i);
  });
  it('reads the markers', () => {
    expect(aboutThePast('When I was a kid we had no breakfast', 'en')).toBe(true);
    expect(aboutThePast('We go every Saturday', 'en')).toBe(false);
    expect(aboutThePast(null, 'en')).toBe(false);
  });
});
