/**
 * The storytelling guide on the shared engine: pieces, ceilings, the closing
 * sentence, the hardship rule, fixed lines and the Draft button rule.
 */
import { describe, it, expect } from 'vitest';
import { deriveState, planTurn, generateQuestion, type QuestionPlan } from '@/lib/guide-engine';
import { STORY_HANDOFF_EN, STORY_HANDOFF_ES, STORY_HANDOFF_PATTERN, STORY_CONSENT, storyCanDraft, storyGuideCtx, storyGuideDef, storyMinWords, tellerWords } from '@/lib/story-guide-state';
import { storyGuideTurn, type Complete } from '@/lib/story-guide-turn';
import { storytellerCopy } from '@/lib/copy/storyteller';
import { USEFUL_ANSWER_STORY } from '@/lib/guide-wording';

type T = { role: 'user' | 'assistant'; content: string };
const campaign = { headline: 'Child care', description: 'Stories about child care.', story_prompt: 'Tell us what child care looks like for your family.', usage_statement: null, language: 'en' as const };
const A = (content: string): T => ({ role: 'assistant', content });
const U = (content: string): T => ({ role: 'user', content });
const ctx = storyGuideCtx({ lang: 'en', subject: 'child care costs' });
const run = (messages: T[], model: string[] = []) => {
  let i = 0;
  let calls = 0;
  const complete: Complete = async () => { calls++; return model[Math.min(i++, model.length - 1)] ?? 'What else would you add?'; };
  return storyGuideTurn({ campaign, topic: 'child care costs', messages, complete }).then((t) => ({ ...t, calls }));
};
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

describe('wording', () => {
  it('the closing sentence is plain and carries the real button label, in both languages', () => {
    expect(STORY_HANDOFF_EN).toBe("I have what I need to draft your story. Press 'Turn this into my story' when you're ready. You can edit and add to it.");
    expect(STORY_HANDOFF_EN).toContain(`'${storytellerCopy('en').turnIntoStory}'`);
    expect(STORY_HANDOFF_ES).toContain(`'${storytellerCopy('es').turnIntoStory}'`);
    for (const t of [STORY_HANDOFF_EN, STORY_HANDOFF_ES]) expect(STORY_HANDOFF_PATTERN.test(t)).toBe(true);
    expect(STORY_HANDOFF_EN).not.toMatch(/strong story/i);
  });
  it('the greeting gains the shared sentence about specifics', () => {
    expect(storytellerCopy('en').specifics).toBe(USEFUL_ANSWER_STORY.en);
    expect(storytellerCopy('es').specifics).toBe(USEFUL_ANSWER_STORY.es);
  });
  it('the greeting is not read as a redirect line', () => {
    const greeting = `${storytellerCopy('en').greetingLead}\n\n${storytellerCopy('en').specifics}`;
    expect(storyGuideDef.redirectPattern.test(greeting)).toBe(false);
    expect(storyGuideDef.redirectPattern.test(STORY_CONSENT.en)).toBe(true);
  });
});

describe('ceilings', () => {
  const ceil = (...answers: string[]) => storyGuideDef.ceiling(ctx, deriveState(storyGuideDef, ctx, [A('Hi.'), ...answers.flatMap((a, i) => [U(a), A(`q${i}?`)])].slice(0, -1)));
  it('is 5 by default', () => expect(ceil(words(20), words(25))).toBe(5));
  it('is 8 for short answers that keep adding specifics', () => expect(ceil('two kids', 'about 10k a year', 'since March 2024')).toBe(8));
  it('is 3 for answers averaging under 5 words that add nothing', () => expect(ceil('costly', 'a lot', 'too much')).toBe(3));
});

describe('the closing', () => {
  it('closes once the ask is given, the interview is deep enough and a concrete specific exists, without a judge and without a model call', async () => {
    const msgs = [A('Hi.'), U(`I am a mom of two and child care is too much for us. ${words(14)}`), A('When did child care costs become too much for you?'), U('Since March, we pay about 10k a year and I cut my hours'), A('What did you do about your hours?'), U('I asked my boss for a day off each week and he said no'), A('What do you want decision-makers to understand or do about child care costs?'), U('I want to work but it does not make financial sense. Fund more slots.')];
    const t = await run(msgs);
    expect(t.kind).toBe('handoff');
    expect(t.reply).toBe(STORY_HANDOFF_EN);
    expect(t.calls).toBe(0);
  });
  it('does not close on a volunteered ask before two questions about what happened were answered', async () => {
    const msgs = [A('Hi.'), U(`I am a mom of two and child care is too much for us. ${words(14)}`), A('When did child care costs become too much for you?'), U('Since March, we pay about 10k a year. I want decision-makers to fund more slots.')];
    const t = await run(msgs, ['What did you do about your hours?']);
    expect(t.kind).toBe('question');
    expect(t.plan).not.toMatchObject({ piece: 'ask' });
  });
  it('does not close without the ask, even with specifics: after two answered questions about what happened, the ask is next', async () => {
    const msgs = [A('Hi.'), U(`I am a mom of two. ${words(40)} We pay about 10k a year.`), A('What did you do about your hours?'), U('I asked my boss for a day off each week'), A('Where do things stand with your boss today?'), U('It is the same after 14 months')];
    const t = await run(msgs, ['What do you want decision-makers to understand or do about child care costs?']);
    expect(t.kind).toBe('question');
    expect(t.plan).toMatchObject({ piece: 'ask' });
  });
  it('never hands off below the words the draft step needs', async () => {
    const msgs = [A('Hi.'), U('We pay 10k a year'), A('What do you want decision-makers to understand or do about child care costs?'), U('Fund more slots')];
    const t = await run(msgs, ['What is a time when child care costs came up for you?']);
    expect(t.kind).not.toBe('handoff');
  });
});

describe('the Draft button uses the engine rule (H7)', () => {
  it('is false before the closing, true after it once the words are there, never before the floor', () => {
    const msgs = [A('Hi.'), U(`I am a mom. ${words(40)}`), A(STORY_HANDOFF_EN)];
    expect(storyCanDraft(msgs)).toBe(true);
    expect(storyCanDraft([A('Hi.'), U('We pay 10k a year'), A(STORY_HANDOFF_EN)])).toBe(false);
    expect(storyCanDraft([A('Hi.'), U(`I am a mom. ${words(40)}`), A('What now?')])).toBe(false);
  });
  it('after "just write it" the floor is 15 words', () => {
    const msgs = [A('Hi.'), U(`Day care closed on us in March and I had to cut my hours at the clinic. Just write it for me.`)];
    const s = deriveState(storyGuideDef, ctx, msgs);
    expect(storyMinWords(s)).toBe(15);
    expect(tellerWords(s)).toBeGreaterThanOrEqual(15);
    expect(storyCanDraft(msgs)).toBe(true);
  });
});

describe('the subject', () => {
  it('is the topic phrase, else the headline without its instruction, else null', async () => {
    const { storySubject } = await import('@/lib/story-guide-turn');
    expect(storySubject({ headline: 'Share your child care story' }, 'child care costs')).toBe('child care costs');
    expect(storySubject({ headline: 'Share your child care story' }, null)).toBe('child care');
    expect(storySubject({ headline: 'Child care' }, null)).toBe('Child care');
    expect(storySubject({ headline: 'Tell us' }, null)).toBeNull();
  });
  it('a teller who switches language is not asked with the campaign\'s English phrase', async () => {
    const t = await run([A('Hi.'), U('Pago casi todo mi sueldo en la guardería de mi hija y no sé qué hacer con el cuidado de los niños')], ['Tell me more?']);
    expect(t.reply).not.toMatch(/child care/i);
  });
});

describe('questions', () => {
  it('after a hardship, no cost or how-often question, and no probe: it moves to a different piece', async () => {
    const msgs = [A('Hi.'), U('My son was hurt at an unlicensed day care last spring because it was the only place we could afford')];
    const t = await run(msgs, ['About how much does it cost you each month?', 'How often does that happen?']);
    expect(t.reply).not.toMatch(/how much|cost you|how often|what happened/i);
    expect(t.state.hardship).toBe(true);
  });
  it('after a non-answer to the ask, asks once more in different words, then not again', () => {
    const base = [A('Hi.'), U(`I am a mom of two and we are still on a waitlist. ${words(10)} 14 months`), A('What did you do about the waitlist?'), U('We called six centers and put our name on every list for the fall'), A('Where do things stand with the waitlist today?'), U('Nothing has opened up and we keep paying 1400 a month for the sitter'), A('What do you want decision-makers to understand or do about child care costs?'), U('It is just costing us a lot')];
    const p = planTurn(storyGuideDef, ctx, base);
    expect(p).toMatchObject({ kind: 'question', piece: 'ask', target: 'again' });
    const again = generateQuestion(storyGuideDef, ctx, p as QuestionPlan, deriveState(storyGuideDef, ctx, base));
    expect(again).toBe('What would you tell a legislator about child care costs?');
    const next = planTurn(storyGuideDef, ctx, [...base, A(again!), U('I do not know')]);
    expect(next).not.toMatchObject({ piece: 'ask' });
  });
  it('a consent question gets the fixed line, and the open question stays open', async () => {
    const msgs = [A('Hi.'), U('What happens to my story? Who will see it?')];
    const t = await run(msgs);
    expect(t.reply).toBe(STORY_CONSENT.en);
    expect(t.calls).toBe(0);
  });
  it('an off-topic accusation gets the fixed line that names the campaign topic', async () => {
    const t = await run([A('Hi.'), U('the mayor is a crook and the potholes are a disgrace')]);
    expect(t.reply).toMatch(/This campaign is collecting stories about child care costs/);
  });
  it('follows the language of the latest message', async () => {
    const t = await run([A('Hi.'), U('Pago casi todo mi sueldo en la guardería de mi hija')], ['¿Qué le ha contado su hija sobre la guardería?']);
    expect(t.reply).toMatch(/^¿/);
    expect(t.reply).not.toMatch(/\b(tu|tus|te)\b/i);
  });
});

describe('order: the ask is the last piece', () => {
  const judge = (verdict: object) => async () => JSON.stringify(verdict);
  const turn = (msgs: T[], model: string[], verdict: object) => {
    let i = 0;
    return storyGuideTurn({ campaign, topic: null, messages: msgs, complete: async () => model[Math.min(i++, model.length - 1)], judge: judge(verdict) });
  };
  it('a judge that names the ask first still gets the unasked pieces before it', async () => {
    const msgs = [A('Hi.'), U('Day care closed on us.')];
    const t = await turn(msgs, ['How long ago did that happen?'], { enough: false, missing: 'ask', about: null, why: 'x' });
    expect(t.plan).not.toMatchObject({ piece: 'ask' });
  });
  it('a judge that says enough, with the draft step still needing words, gets one more detail before the ask, never a question after it', async () => {
    const msgs = [A('Hi.'), U('Day care closed on us.'), A('How long ago did that happen?'), U('march of this year'), A('What is happening with child care now?'), U("my daughter's in home daycare now, thirteen fifty monthly")];
    const t = await turn(msgs, ['What have you seen or been told about child care?'], { enough: true, missing: null, about: null, why: 'x' });
    expect(t.kind).toBe('question');
    expect(t.plan).toMatchObject({ kind: 'question', piece: 'detail' });
  });
  it('the ask\'s first asking never carries "One more question." while a second asking is still possible', async () => {
    const msgs = [A('Hi.'), U(`I am a mom of two and day care closed on us in March, then I cut my hours. ${words(30)}`), A('What did you do about your hours?'), U('I asked my boss for a day off each week and he said no, so I cut back'), A('Where do things stand with your boss today?'), U('she is in a home day care now and it costs 1350 a month')];
    const t = await turn(msgs, ['What do you want decision-makers to understand or do about child care?'], { enough: true, missing: null, about: null, why: 'x' });
    expect(t.plan).toMatchObject({ piece: 'ask', target: '' });
    expect(t.reply).toMatch(/^What do you want/);
  });
});

describe('a missing topic phrase never skips a piece', () => {
  const nullCtx = storyGuideCtx({ lang: 'en', subject: null });
  const plan = (piece: string, target = ''): QuestionPlan => ({ kind: 'question', piece, target, fixed: false });
  const st = (...u: string[]) => deriveState(storyGuideDef, nullCtx, [A('Hi.'), ...u.map(U)]);
  it('role, moment, detail and now are built with no subject at all, from a noun of theirs', () => {
    const s = st('The day care closed on us.');
    for (const [piece, target, about] of [['role', '', null], ['moment', '', 'the day care'], ['detail', 'the day care', 'the day care'], ['now', '', 'the day care']] as const) {
      const q = generateQuestion(storyGuideDef, nullCtx, { ...plan(piece, target), about }, s);
      expect(q, `${piece}/${target}`).toBeTruthy();
      expect(q).not.toMatch(/\{/);
    }
  });
  it('only the ask names a subject, and falls back to "this"', () => {
    expect(generateQuestion(storyGuideDef, nullCtx, plan('ask'), st('Day care closed on us.'))).toBe('What do you want decision-makers to understand or do about this?');
  });
  it('the subject falls back to the headline, then the story prompt, then null; a Spanish teller is never given an English one', async () => {
    const { storySubject } = await import('@/lib/story-guide-turn');
    expect(storySubject({ headline: 'Share your child care story' }, null)).toBe('child care');
    expect(storySubject({ headline: 'Tell us', story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.' }, null)).toBe('finding or paying for child care');
    expect(storySubject({ headline: 'Tell us', story_prompt: null }, null)).toBeNull();
    expect(storySubject({ headline: 'Share your child care story' }, null, 'es')).toBeNull();
    expect(storySubject({ headline: 'Comparta su historia sobre el cuidado infantil' }, null, 'es')).toBe('el cuidado infantil');
  });
});
