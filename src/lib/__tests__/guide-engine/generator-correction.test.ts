import { describe, expect, it } from 'vitest';
import { campaignGuideCtx, campaignGuideDef } from '@/lib/campaign-guide-state';
import { cleanPhrase, correctionFor, deriveState, generateQuestion, runTurn, validateQuestion, type Msg, type QuestionPlan } from '@/lib/guide-engine';

const G: Msg = { role: 'assistant', content: 'Welcome. What connection do you have to library funding?' };
const ctx = campaignGuideCtx({ lang: 'en', subject: 'library funding', flags: { positionOpen: false, openingQuestion: false } });
const plan = (piece: string, target = '', about: string | null = null): QuestionPlan => ({ kind: 'question', piece, target, fixed: false, about });

describe('retry correction', () => {
  it('quotes the failed wording and the exact words, and says what to do instead', async () => {
    const msgs: Msg[] = [G, { role: 'user', content: 'I go to the library every Saturday for eleven years' }];
    const seen: (string | null)[] = [];
    const r = await runTurn({
      def: campaignGuideDef,
      ctx,
      messages: msgs,
      complete: async (req) => {
        seen.push(req.correction);
        return req.attempt === 0 ? 'If the library closed on Saturdays, what would change for you?' : 'What would library funding change for you?';
      },
    });
    expect(seen[0]).toBeNull();
    expect(seen[1]).toContain('Your last wording was: "If the library closed on Saturdays, what would change for you?"');
    expect(seen[1]).toContain('These exact words broke the rule:');
    expect(seen[1]).toContain('library closed on Saturdays');
    expect(seen[1]).toMatch(/Ask again without it/);
    expect(r.source).toBe('retry');
    expect(r.reply).toBe('What would library funding change for you?');
    expect(correctionFor({ code: 'filler', detail: 'x', wording: 'I understand. What?' }, plan('detail'), deriveState(campaignGuideDef, ctx, msgs))).toContain('"I understand. What?"');
  });
});

describe('generator', () => {
  it('builds on the judge noun phrase of theirs and never on a clause', () => {
    expect(cleanPhrase('the vans')).toBe('the vans');
    expect(cleanPhrase('the department of corrections')).toBe('the department of corrections');
    expect(cleanPhrase('her copay jumped to two-ten')).toBeNull();
    expect(cleanPhrase('the vans they use')).toBeNull();
    expect(cleanPhrase('needs insulin')).toBeNull();
    expect(cleanPhrase('every Saturday for eleven years')).toBeNull();
  });

  it('uses the phrase in the question, in a form that passes every validator', () => {
    const msgs: Msg[] = [G, { role: 'user', content: 'my dad drives the vans and they break down a lot' }];
    const s = deriveState(campaignGuideDef, ctx, msgs);
    const q = generateQuestion(campaignGuideDef, ctx, plan('detail', 'current', 'the vans'), s);
    expect(q).toBe('How often do the vans break down?');
    expect(validateQuestion(q!, { def: campaignGuideDef, ctx, plan: plan('detail', 'current', 'the vans'), state: s })).toBeNull();
    const c = generateQuestion(campaignGuideDef, ctx, plan('change', '', 'the vans'), s);
    expect(c).toBe('What would change for your dad when it comes to library funding?');
  });

  it('opens with their own fact (the one acknowledgement) when the phrase is a duration', () => {
    const msgs: Msg[] = [G, { role: 'user', content: 'I have been going to the library every Saturday for eleven years' }];
    const s = deriveState(campaignGuideDef, ctx, msgs);
    const p = plan('change', '', 'every Saturday for eleven years');
    expect(generateQuestion(campaignGuideDef, ctx, p, s, true)).toBe('Every Saturday for eleven years. What would change for you when it comes to library funding?');
    expect(generateQuestion(campaignGuideDef, ctx, p, s, false)).toBe('What would change for you when it comes to library funding?');
  });

  it('never asks from a family role ("as a mom")', () => {
    const msgs: Msg[] = [G, { role: 'user', content: 'I am a mom on the child care waitlist' }];
    const s = deriveState(campaignGuideDef, ctx, msgs);
    expect(generateQuestion(campaignGuideDef, ctx, plan('detail', 'self'), s)).toBeNull();
  });
});
