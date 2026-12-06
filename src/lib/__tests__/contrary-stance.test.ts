/**
 * A person whose clear view is the opposite of a fixed-position campaign gets one
 * neutral line, no questions and no letter. The owner's live transcript on
 * "Pass H.R. 2184" is the model case. Only the model is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prompts: { system: string; user: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      prompts.push({ system, user });
      return JSON.stringify({
        body: 'I support H.R. 2184 and I want it to pass. School meal reimbursement rates have not kept up with what a meal costs, and that matters to families I know in my town every school day.',
        subject: 'School meals and H.R. 2184', opening: 'I am writing as your constituent about school meals.', ask: 'Please vote yes on H.R. 2184.',
        jurisdiction: { federal: 2, state: 0, local: 0 }, jurisdiction_reason: 'Congress.', federal_chamber: 'both',
      });
    }),
  };
});

import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '@/lib/campaign-guide-turn';
import { canDraftFromGuide, contraryLine, campaignGuideCtx, isContraryToCampaign } from '@/lib/campaign-guide-state';
import { resolveCampaignStance } from '@/lib/campaign-stance';
import { draftCoreMessage } from '@/lib/core-draft';
import { stanceIn, generateQuestion, deriveState, type QuestionPlan } from '@/lib/guide-engine';
import { campaignGuideDef } from '@/lib/campaign-guide-state';
import { parseTalkingPoints } from '@/lib/talking-points';

const GREETING = 'Hi. To start: when it comes to school meal reimbursements, how does it affect you or people you know? Where you live, what you have seen, what it would change.';
const FIRST = "I don't think we should do school meals it's a waste of money";
const camp = (over: Partial<CampaignGuideCampaign> = {}): CampaignGuideCampaign => ({
  headline: 'Pass H.R. 2184: Modernize School Meals Nationwide', description: 'Ask Congress to pass H.R. 2184.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'H.R. 2184', bill_title: null, campaign_type: 'advocacy', story_prompt: null, ...over,
});
const turn = (campaign: CampaignGuideCampaign, messages: Transcript[], surface?: 'page' | 'embed' | 'custom', topic = 'school meal reimbursements') => {
  let calls = 0;
  return campaignGuideTurn({ campaign, stance: null, topic, messages, surface, complete: async () => { calls++; return 'What would change for you?'; } }).then((r) => ({ ...r, calls }));
};
const msgs = (...u: string[]): Transcript[] => [{ role: 'assistant', content: GREETING }, ...u.map((c) => ({ role: 'user' as const, content: c }))];

describe('clear opposition and support are read from markers only', () => {
  it.each([
    [FIRST, 'oppose'],
    ["I'm against it", 'oppose'],
    ['this is a waste of money', 'oppose'],
    ['I do not support this bill', 'oppose'],
    ['no creo que debamos hacerlo, es un desperdicio de dinero', 'oppose'],
    ['estoy en contra', 'oppose'],
    ['I support this bill', 'support'],
    ['apoyo esta ley', 'support'],
    ["I'm not sure about this", null],
    ['it costs a lot', null],
    ["I don't think we should wait any longer", null],
    ['ending it would be a waste of money', null],
    ['no estoy segura', null],
  ] as const)('%s -> %s', (text, want) => { expect(stanceIn(text)).toBe(want); });
});

describe('one helper decides whose position the letter carries', () => {
  const m = (t: string) => [{ role: 'user', content: t }];
  it.each([
    ['fixed support, nothing said', { is_official: false, direction: 'support' }, [], 'campaign', 'support'],
    ['fixed support, supports', { is_official: false, direction: 'support' }, m('I support this bill'), 'campaign', 'support'],
    ['fixed support, opposes (the owner)', { is_official: false, direction: 'support' }, m(FIRST), 'contrary', 'oppose'],
    ['fixed support, flagged official too', { is_official: true, direction: 'support' }, m(FIRST), 'contrary', 'oppose'],
    ['fixed oppose, supports', { is_official: false, direction: 'oppose' }, m('I support this'), 'contrary', 'support'],
    ['fixed oppose, mild doubt', { is_official: false, direction: 'oppose' }, m("I'm not sure about this"), 'campaign', 'oppose'],
    ['open, stated view', { is_official: true, direction: null }, m(FIRST), 'person', 'oppose'],
    ['open, declined', { is_official: true, direction: null }, m("I'd rather not say"), 'none', null],
    ['open, nothing said', { is_official: true, direction: null }, [], 'none', null],
  ] as const)('%s', (_n, c, said, kind, stance) => {
    const r = resolveCampaignStance(c, said as never);
    expect(r.kind).toBe(kind);
    expect(r.stance).toBe(stance);
  });
  it('the latest explicit statement wins, so a person can come round', () => {
    const c = { is_official: false, direction: 'support' };
    expect(resolveCampaignStance(c, [{ role: 'user', content: FIRST }, { role: 'user', content: 'actually I support it after all' }]).kind).toBe('campaign');
  });
});

describe("the owner's live transcript", () => {
  it('sends one fixed line, no model call, and offers no draft', async () => {
    const t = await turn(camp(), msgs(FIRST));
    expect(t).toMatchObject({ kind: 'say', calls: 0, fixed: 'contrary' });
    expect(t.reply).toBe('This campaign is for people who support H.R. 2184. To share a different view, write to your officials from the Write to Your Officials page.');
    expect(t.reply).not.toMatch(/\?|waste|why|what makes you/i);
    expect(canDraftFromGuide(msgs(FIRST), { contrary: true })).toBe(false);
  });
  it('stays on the line for every later message while the view stands', async () => {
    const all = [...msgs(FIRST), { role: 'assistant' as const, content: (await turn(camp(), msgs(FIRST))).reply }, { role: 'user' as const, content: 'Rich kids get it' }];
    const t = await turn(camp(), all);
    expect(t).toMatchObject({ kind: 'say', calls: 0 });
    expect(t.reply).toMatch(/^This campaign is for people who support H\.R\. 2184\./);
  });
  it('resumes normally when they say they support it after all', async () => {
    const all = [...msgs(FIRST), { role: 'assistant' as const, content: 'This campaign is for people who support H.R. 2184.' }, { role: 'user' as const, content: 'I support it after all, my kid eats at school' }];
    expect(isContraryToCampaign(all, camp())).toBe(false);
    expect((await turn(camp(), all)).kind).toBe('question');
  });
  it('mild disagreement is not contrary: the guide carries on', async () => {
    expect((await turn(camp(), msgs("I'm not sure about this, it costs a lot"))).kind).toBe('question');
  });
  it('an open weigh-in is unaffected: the view is theirs', async () => {
    const t = await turn(camp({ is_official: true, direction: null }), msgs(FIRST));
    expect(t.kind).toBe('question');
  });
  it('an organization that OPPOSES reads the other way, and Spanish uses usted', async () => {
    expect((await turn(camp({ direction: 'oppose' }), msgs('I support this bill'))).reply).toMatch(/^This campaign is for people who oppose H\.R\. 2184\./);
    const es = await turn(camp({ language: 'es' }), msgs('no creo que debamos hacerlo, es un desperdicio de dinero'));
    expect(es.reply).toBe('Esta campaña es para personas que apoyan H.R. 2184. Para compartir otra opinión, escriba a sus funcionarios desde la página Escriba a sus funcionarios.');
  });
});

describe('where the guide runs decides the second sentence', () => {
  const ctx = (lang: 'en' | 'es') => campaignGuideCtx({ lang, subject: 'school meals', ref: 'H.R. 2184', flags: {} });
  it.each([
    ['page', 'en', 'This campaign is for people who support H.R. 2184. To share a different view, write to your officials from the Write to Your Officials page.'],
    ['embed', 'en', 'This campaign is for people who support H.R. 2184.'],
    ['custom', 'en', 'This campaign is for people who support H.R. 2184.'],
    ['page', 'es', 'Esta campaña es para personas que apoyan H.R. 2184. Para compartir otra opinión, escriba a sus funcionarios desde la página Escriba a sus funcionarios.'],
    ['embed', 'es', 'Esta campaña es para personas que apoyan H.R. 2184.'],
    ['custom', 'es', 'Esta campaña es para personas que apoyan H.R. 2184.'],
  ] as const)('%s %s', (surface, lang, want) => { expect(contraryLine(ctx(lang), false, surface)).toBe(want); });
  it.each(['embed', 'custom'] as const)('the chat route path sends only the first sentence on %s, with no page named', async (surface) => {
    const t = await turn(camp(), msgs(FIRST), surface);
    expect(t.reply).toBe('This campaign is for people who support H.R. 2184.');
    expect(t.reply).not.toMatch(/Write to Your Officials|contact/i);
  });
  it('with no bill, names the proposal in the headline, never the bare topic phrase', async () => {
    const t = await turn(camp({ bill_ref: null, headline: 'Pass H.R. 2184: Modernize School Meals' }), msgs(FIRST), 'embed');
    expect(t.reply).toBe('This campaign is for people who support this proposal: Pass H.R. 2184: Modernize School Meals.');
    expect(t.reply).not.toMatch(/support school meal reimbursements/);
  });
});

describe('the line for someone on the other side names what the campaign asks for', () => {
  const lb = (lang: 'en' | 'es', over: { headline?: string | null; org?: string | null; ref?: string | null } = {}) =>
    campaignGuideCtx({ lang, subject: 'gas leaf blowers in residential areas', ref: over.ref ?? null, headline: 'headline' in over ? over.headline : 'Phase out gas leaf blowers', org: 'org' in over ? over.org : 'Quiet Reno', flags: {} });
  it('leaf blowers, owner case: never "support gas leaf blowers"', () => {
    expect(contraryLine(lb('en'), false, 'embed')).toBe('This campaign is for people who support this proposal: Phase out gas leaf blowers.');
    expect(contraryLine(lb('en'), false, 'page')).toBe('This campaign is for people who support this proposal: Phase out gas leaf blowers. To share a different view, write to your officials from the Write to Your Officials page.');
    expect(contraryLine(lb('en'), false, 'embed')).not.toMatch(/support gas leaf blowers/);
  });
  it('a support-bill campaign names the bill', () => { expect(contraryLine(lb('en', { ref: 'H.R. 2184' }), false, 'embed')).toBe('This campaign is for people who support H.R. 2184.'); });
  it('an oppose-bill campaign names the bill in its own direction', () => { expect(contraryLine(lb('en', { ref: 'SB 190' }), true, 'custom')).toBe('This campaign is for people who oppose SB 190.'); });
  it('a headline over 80 characters, or none, names the organization instead', () => {
    const long = 'Phase out gas-powered leaf blowers across every residential neighborhood in the city by the end of next year';
    expect(contraryLine(lb('en', { headline: long }), false, 'embed')).toBe('This campaign is for people who support what Quiet Reno is asking for here.');
    expect(contraryLine(lb('en', { headline: null }), false, 'embed')).toBe('This campaign is for people who support what Quiet Reno is asking for here.');
    expect(contraryLine(lb('en', { headline: null, org: null }), false, 'embed')).toBe('This campaign is for people who support what this campaign is asking for here.');
  });
  it('a campaign against something with no bill does not say "support" its headline', () => {
    expect(contraryLine(lb('en', { headline: 'Stop the landfill' }), true, 'embed')).toBe('This campaign is for people who support what Quiet Reno is asking for here.');
  });
  it('Spanish, with usted, on the page and in an embed', () => {
    expect(contraryLine(lb('es'), false, 'embed')).toBe('Esta campaña es para personas que apoyan esta propuesta: Phase out gas leaf blowers.');
    expect(contraryLine(lb('es', { headline: null }), false, 'embed')).toBe('Esta campaña es para personas que apoyan lo que Quiet Reno pide aquí.');
    expect(contraryLine(lb('es', { ref: 'SB 190' }), true, 'page')).toMatch(/^Esta campaña es para personas que se oponen a SB 190\. Para compartir otra opinión, escriba a sus funcionarios/);
  });
  it('the route path: an opposer on the leaf-blower campaign gets the proposal, both surfaces', async () => {
    const c = camp({ bill_ref: null, headline: 'Phase out gas leaf blowers', org_name: 'Quiet Reno' });
    const page = await turn(c, msgs("I'm against it, I run a landscaping crew and need my blowers"), 'page', 'gas leaf blowers in residential areas');
    expect(page.reply).toMatch(/^This campaign is for people who support this proposal: Phase out gas leaf blowers\. To share a different view/);
    const embed = await turn(c, msgs("I'm against it, I run a landscaping crew and need my blowers"), 'embed', 'gas leaf blowers in residential areas');
    expect(embed.reply).toBe('This campaign is for people who support this proposal: Phase out gas leaf blowers.');
  });
});

describe('the stance is read against the campaign direction', () => {
  const against = { direction: 'oppose' as const };
  const m = (t: string) => [{ role: 'assistant', content: GREETING }, { role: 'user', content: t }];
  it.each([
    ['I oppose this bill, we have a little girl in a 1948 house', 'campaign'],
    ["I'm against it", 'campaign'],
    ['I support what you are doing here', 'campaign'],
    ['I support this campaign', 'campaign'],
    ['I support this bill', 'contrary'],
    ["I don't support what you are doing", 'contrary'],
    ["I wouldn't say I'm against it, I just worry about emergencies", 'campaign'],
    ["Part of me thinks it's a bad idea to take them away completely", 'campaign'],
  ] as const)('oppose-bill campaign: %s -> %s', (text, kind) => { expect(resolveCampaignStance(against, m(text)).kind).toBe(kind); });
  it.each([
    ['I support what you are doing here', 'campaign'],
    ['I oppose this bill', 'contrary'],
    ["I'm against this campaign", 'contrary'],
    ["I wouldn't say I'm against it", 'campaign'],
  ] as const)('support-bill campaign: %s -> %s', (text, kind) => { expect(resolveCampaignStance({ direction: 'support' }, m(text)).kind).toBe(kind); });
});

describe('the generator never sends a noun in a fixed frame (owner transcript)', () => {
  const ctx = campaignGuideCtx({ lang: 'en', subject: 'school meal reimbursements', flags: {} });
  const plan = (piece: string, target = ''): QuestionPlan => ({ kind: 'question', piece, target, fixed: false, about: null });
  it('"Rich kids get it" yields no "what is happening with" line for any piece or target', () => {
    const state = deriveState(campaignGuideDef, ctx, [{ role: 'assistant', content: GREETING }, { role: 'user', content: FIRST }, { role: 'assistant', content: 'x?' }, { role: 'user', content: 'Rich kids get it' }]);
    for (const piece of ['connection', 'detail', 'change', 'view', 'officials_know']) {
      for (const target of ['', 'self', 'current']) {
        const q = generateQuestion(campaignGuideDef, ctx, plan(piece, target), state);
        expect(q ?? '').not.toMatch(/what is happening with|what happens right now|seen or been told about|seen as a/i);
      }
    }
    expect(generateQuestion(campaignGuideDef, ctx, plan('detail', 'self'), state)).toBeNull();
  });
  it('builds a frequency question only from a noun and verb they used together', () => {
    const st = (t: string) => deriveState(campaignGuideDef, ctx, [{ role: 'assistant', content: GREETING }, { role: 'user', content: t }]);
    expect(generateQuestion(campaignGuideDef, ctx, plan('detail', 'self'), st('the vans they use break down a lot'))).toBe('How often do the vans break down?');
    expect(generateQuestion(campaignGuideDef, ctx, plan('detail', 'self'), st('my kids are hungry'))).toBeNull();
  });
});

describe('the drafting function refuses, and never writes a no-position letter on a fixed campaign', () => {
  beforeEach(() => { prompts.length = 0; });
  const fixed = (over = {}) => ({
    headline: 'Pass H.R. 2184: Modernize School Meals Nationwide', description: 'Ask Congress to pass H.R. 2184.', direction: 'support', message_template: 'School meal reimbursement rates have not been updated in a decade.\nNutrition directors say current reimbursements no longer cover the cost of a meal.',
    ask: 'Cosponsor H.R. 2184.', is_official: true, bill_ref: 'H.R. 2184', bill_title: null, stage_goal: 'cosponsor', bill_level: 'federal', target_level: 'federal', talking_points_coverage: 'all', ...over,
  } as never);
  const interview = (...u: string[]) => u.flatMap((c, i) => [{ role: 'assistant' as const, content: i === 0 ? GREETING : 'What have you seen?' }, { role: 'user' as const, content: c }]);
  const CONTRARY = 'This campaign is for people who support H.R. 2184. To share a different view, write to your officials from the Write to Your Officials page.';
  it('returns not available when the guide sent the contrary line and only "just write it" follows, with no model call', async () => {
    const iv = [...interview(FIRST), { role: 'assistant' as const, content: CONTRARY }, { role: 'user' as const, content: 'Just write it.' }];
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: FIRST, interview: iv } as never, fixed());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'not_available', reason: 'contrary_stance' });
    expect(prompts).toHaveLength(0);
  });
  it('a marker alone does not refuse the draft: the guide and its judge decide who is turned away', async () => {
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: `${FIRST} Rich kids get it`, interview: interview(FIRST, 'Rich kids get it') } as never, fixed());
    expect(res.status).not.toBe(409);
  });
  it('a person who answers after the contrary line with a real message is not refused', async () => {
    const iv = [...interview(FIRST), { role: 'assistant' as const, content: CONTRARY }, { role: 'user' as const, content: 'Actually I support it. My kids need these meals.' }];
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'Actually I support it. My kids need these meals.', interview: iv } as never, fixed());
    expect(res.status).not.toBe(409);
  });
  it('a supporter on the same campaign gets the campaign position, never "has not taken a position"', async () => {
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'My kid eats lunch at school and I support this bill', interview: interview('My kid eats lunch at school and I support this bill') } as never, fixed());
    const user = prompts.filter((p) => /^CAMPAIGN:/.test(p.user)).pop()!.user;
    expect(user).toMatch(/This campaign asks officials to SUPPORT it/);
    expect(user).not.toMatch(/not stated a position|answered (YES|NO)/);
  });
  it('talking points are never attached to a contrary person, including on an open weigh-in where they stated the other side', async () => {
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: FIRST, interview: interview(FIRST) } as never, fixed({ direction: null }));
    const user = prompts.filter((p) => /^CAMPAIGN:/.test(p.user)).pop()!.user;
    expect(user).toMatch(/answered NO/);
    expect(user).toMatch(/Treat them as the other side/);
    expect(user).not.toMatch(/make every one/);
  });
});

describe('negative fixture: the owner\'s draft', () => {
  const BAD = 'I have not taken a position on H.R. 2184, the school meal modernization bill. School meal reimbursement rates have not been updated in a decade, and nutrition directors in all 50 states report that current reimbursements no longer cover what it costs to serve a meal.';
  it('is what a fixed campaign must never produce: no-position wording belongs to open campaigns only', () => {
    expect(BAD).toMatch(/have not taken a position/);
    // the only code path that writes "no position" is the open weigh-in branch; a fixed campaign never takes it
    expect(resolveCampaignStance({ is_official: true, direction: 'support' }, [{ role: 'user', content: FIRST }]).kind).toBe('contrary');
    expect(resolveCampaignStance({ is_official: true, direction: 'support' }, []).kind).toBe('campaign');
    expect(parseTalkingPoints('H.R. 2184 modernizes school meals. Directors say reimbursements fall short.')).toHaveLength(2);
  });
});
