/**
 * The letter carries the person's own position. The judge's view on a fixed-position campaign takes the same
 * path as an explicit "I oppose", and an unsure person's letter states no stance. Only the model is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prompts: { system: string; user: string }[] = [];
let judgeOut: Record<string, unknown> = { unsupported: [], stance_ok: true };
let coreCalls = 0;
let stanceFail = false;
let proseFirst = false;
let judgeCalls = 0;
let stanceCalls = 0;
let nextAsk = 'Please weigh the tax concern I raised before you vote on AB 77.';
// The stance call is its own mocked call. `person_stance` in judgeOut keeps the old toward-the-bill labels; they are turned into with/against the campaign here.
const stanceFor = (label: string | undefined, input: string): string => {
  if (!label) return '{}';
  const dir = /^This campaign is AGAINST/.test(input) ? 'oppose' : 'support';
  const st = label === 'mixed_or_unsure' || label === 'none' ? label : label === dir ? 'with_campaign' : 'against_campaign';
  return JSON.stringify({ stance: st });
};
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn((globalThis as unknown as { __ownPosBase: (...a: never[]) => Promise<string> }).__ownPosBase = (async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      if (opts.feature === 'person-stance') { stanceCalls++; if (stanceFail) throw new Error('stance call failed'); return stanceFor(judgeOut.person_stance as string | undefined, user); }
      if (opts.feature === 'claim-judge') { judgeCalls++; return JSON.stringify(judgeOut); }
      if (proseFirst) { proseFirst = false; coreCalls++; return 'I understand the person does not want this, so I will not write the letter.'; }
      coreCalls++;
      prompts.push({ system, user });
      return JSON.stringify({
        body: 'I do not know yet if AB 77 is a good thing. AB 77 raises the wage. I like the wage part and I do not like the tax. I run a small shop in Reno and the tax would reach us.',
        subject: 'My questions about AB 77', opening: 'I am writing as your constituent about AB 77.', ask: nextAsk,
        jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'State bill.', federal_chamber: 'both',
      });
    }) as never),
  };
});

import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '@/lib/campaign-guide-turn';
import { draftCoreMessage } from '@/lib/core-draft';

const GREETING = 'Hi. To start: how does the minimum wage affect you or people you know?';
const camp = (over: Partial<CampaignGuideCampaign> = {}): CampaignGuideCampaign => ({
  headline: 'Pass AB 77', description: 'AB 77 raises the minimum wage.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'AB 77', bill_title: null, campaign_type: 'advocacy', story_prompt: null, ...over,
});
const msgs = (...u: string[]): Transcript[] => [{ role: 'assistant', content: GREETING }, ...u.map((c) => ({ role: 'user' as const, content: c }))];
const verdict = (stance: 'with_campaign' | 'against_campaign' | 'mixed_or_unsure' | 'none' | null, enough = true) => JSON.stringify({ enough, missing: null, next: null, why: 'x', view: null, stance });
const weighIn = (view: 'support' | 'oppose' | null) => JSON.stringify({ enough: true, missing: null, next: null, why: 'x', view, stance: null });
async function turn(campaign: CampaignGuideCampaign, messages: Transcript[], judgeJson: string) {
  let wording = 0;
  const t = await campaignGuideTurn({ campaign, stance: null, topic: 'the minimum wage', messages, complete: async () => { wording++; return '{"question":"What would change for you?","assumes":null}'; }, judge: async () => judgeJson });
  return { ...t, wording };
}
const LAID_OFF = 'Raising it to $15 would get me laid off.';

describe("the judge's view against a fixed campaign takes the contrary path", () => {
  it('support campaign, judge says oppose: the contrary line, no draft, no wording call', async () => {
    const r = await turn(camp(), msgs('My shop is small.', 'What would change for you?', LAID_OFF), verdict('against_campaign'));
    expect(r.fixed).toBe('contrary');
    expect(r.kind).toBe('say');
    expect(r.closeReason).toBe('contrary');
    expect(r.wording).toBe(0);
    expect(r.reply).toMatch(/^This campaign is for people who support AB 77\./);
    expect(r.reply).toMatch(/To share a different view, write to your officials/);
  });
  it('oppose campaign, judge says support: the same path in the other direction', async () => {
    const r = await turn(camp({ direction: 'oppose' }), msgs('My shop is small.', 'What would change for you?', 'This would keep my shop open and I want it.'), verdict('against_campaign'));
    expect(r).toMatchObject({ fixed: 'contrary', kind: 'say' });
    expect(r.reply).toMatch(/^This campaign is for people who oppose AB 77\./);
  });
  it('oppose campaign, judge says oppose: the person agrees with the campaign and the interview goes on', async () => {
    const r = await turn(camp({ direction: 'oppose' }), msgs('It would cost my shop too much.'), verdict('with_campaign', false));
    expect(r.fixed).not.toBe('contrary');
    expect(r.kind).toBe('question');
  });
  it('unsure or mixed (view null) continues', async () => {
    const r = await turn(camp(), msgs('I like part of it but not the tax.'), verdict(null, false));
    expect(r.fixed).not.toBe('contrary');
    expect(r.kind).toBe('question');
  });
  it('a support campaign with the judge agreeing continues', async () => {
    const r = await turn(camp(), msgs('My pay has not moved in four years.'), verdict('with_campaign', false));
    expect(r.fixed).not.toBe('contrary');
  });
  it('Spanish uses the existing Spanish contrary line', async () => {
    const r = await turn(camp({ language: 'es' }), msgs('Tengo una tienda pequeña.', 'Que cambiaria para usted?', 'Subirlo a $15 me haría perder el empleo.'), verdict('against_campaign'));
    expect(r.fixed).toBe('contrary');
    expect(r.reply).toMatch(/otra opini[oó]n|diferente|punto de vista/i);
  });
  it('an open weigh-in is never made contrary by the judge view', async () => {
    const r = await turn(camp({ direction: null, is_official: true }), msgs(LAID_OFF), weighIn('oppose'));
    expect(r.fixed).not.toBe('contrary');
  });
});

describe('the drafter gets one unconditional rule and the model reads the person\'s words', () => {
  beforeEach(() => { prompts.length = 0; nextAsk = 'Please weigh the tax concern I raised before you vote on AB 77.'; });
  const campaign = (direction: string, over = {}) => ({
    headline: 'Pass AB 77', description: 'AB 77 raises the minimum wage.', direction, message_template: 'AB 77 raises the wage.', ask: null,
    is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all', ...over,
  } as never);
  const interview = (...u: string[]) => u.flatMap((c, i) => [{ role: 'assistant' as const, content: i === 0 ? GREETING : 'What have you seen?' }, { role: 'user' as const, content: c }]);
  const draft = async (said: string, dir = 'support') => {
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, interview: interview(said) } as never, campaign(dir));
    return res.json();
  };
  const FD1 = "I support AB 77. I'm not sure how we will pay for daycare if this does not pass.";
  const FD2 = 'I like it. The daycare part helps us, but I worry about who pays.';
  for (const dir of ['support', 'oppose']) {
    for (const said of ["I still don't know if it is a good thing. I run a shop in Reno.", 'I like part of it but not the tax. I run a shop in Reno.', FD1, FD2]) {
      it(`${dir} campaign, "${said.slice(0, 28)}": same unconditional rule, direction-neutral, vote ask instruction kept`, async () => {
        await draft(said, dir);
        const user = prompts[0].user;
        expect(user).toMatch(new RegExp(`asks officials to ${dir === 'oppose' ? 'OPPOSE' : 'SUPPORT'} it\\. That is the organization's position`));
        expect(user).toContain('When they said they support or oppose it, say so in their words and ask for the vote');
        expect(user).toContain('never write "I support", "I oppose" or "I lean toward" for them');
        expect(user).toContain('weigh the concern they raised before voting');
        expect(user).toContain('is not "Please vote yes" or "Please vote no"');
        expect(user).toMatch(/THE ASK SENTENCE MUST/);
        expect(user).not.toMatch(/I lean toward supporting it|would help"|is not certain/);
      });
    }
  }
  it('the claim judge is told to list a stance the person did not state', async () => {
    const { CLAIM_JUDGE_SYSTEM } = await import('@/lib/claim-judge');
    expect(CLAIM_JUDGE_SYSTEM).toMatch(/I lean toward supporting X.{0,40}unsupported when the person's own words show they are unsure/);
  });

  describe('fallback ask when the model gives none', () => {
    beforeEach(() => { nextAsk = ''; });
    it.each([
      ['unsure, no side stated', "I still don't know if it is a good thing. I run a shop in Reno.", 'Please weigh the concern I raised before you vote on AB 77.'],
      ['partial agreement the regex does not read: stock ask (the model\'s own ask is accepted before this ever runs)', 'I like part of it but not the tax. I run a shop in Reno.', 'Please vote yes on AB 77.'],
      ['states the campaign side and a worry (fd1)', FD1, 'Please vote yes on AB 77.'],
      ['no doubt, no side', 'My pay has not moved in four years and I run a shop in Reno.', 'Please vote yes on AB 77.'],
    ])('%s', async (_n, said, want) => {
      const out = await draft(said);
      expect(out.ask).toBe(want);
      if (want.startsWith('Please weigh')) expect(out.subject_personal).toBeTruthy();
      expect(out.subject_personal ?? '').not.toMatch(/^Please (support|oppose)|I support/i);
    });
    it('oppose campaign, person opposes and has a worry: stock oppose ask', async () => {
      const out = await draft("I oppose AB 77. I'm not sure the shop can stay open if this passes.", 'oppose');
      expect(out.ask).toBe('Please vote no on AB 77.');
    });
  });

  it('validateCampaignAsk takes an ask in the person\'s words that names the bill and does not contradict the side', async () => {
    const { validateCampaignAsk } = await import('@/lib/envelope');
    expect(validateCampaignAsk('Please weigh the tax concern I raised before you vote on AB 77.', 'AB 77', 'support', null)).toBe(true);
    expect(validateCampaignAsk('Please vote no on AB 77.', 'AB 77', 'support', null)).toBe(false);
    expect(validateCampaignAsk('Please weigh my concern.', 'AB 77', 'support', null)).toBe(false);
    expect(validateCampaignAsk('Please vote yes on AB 77.', 'AB 77', 'oppose', null)).toBe(false);
  });
});

describe('the marker needs the judge, and the contrary line sticks', () => {
  const MARKER_SUPPORTER = 'I was against this until my mom got sick last spring. I thought it was just another tax.';
  it('marker fires, judge says null: the interview continues', async () => {
    const r = await turn(camp(), msgs(MARKER_SUPPORTER), verdict(null, false));
    expect(r.fixed).not.toBe('contrary');
    expect(r.kind).toBe('question');
  });
  it('marker fires, judge says the campaign\'s side: continues', async () => {
    const r = await turn(camp(), msgs(MARKER_SUPPORTER), verdict('with_campaign', false));
    expect(r.fixed).not.toBe('contrary');
  });
  it('marker fires, judge says the opposite side: the contrary line', async () => {
    const r = await turn(camp(), msgs("I don't think we should do this, it's a waste of money."), verdict('against_campaign'));
    expect(r).toMatchObject({ fixed: 'contrary', kind: 'say' });
  });
  const CONTRARY = 'This campaign is for people who support AB 77. To share a different view, write to your officials from the Write to Your Officials page.';
  it('"Just write it." right after the contrary line does not hand off', async () => {
    const m2: Transcript[] = [...msgs(LAID_OFF), { role: 'assistant', content: CONTRARY }, { role: 'user', content: 'Just write it.' }];
    const r = await turn(camp(), m2, verdict(null, true));
    expect(r).toMatchObject({ fixed: 'contrary', kind: 'say' });
    expect(r.kind).not.toBe('handoff');
  });
  it('after the contrary line, a person who says they support it is read again by the judge', async () => {
    const m2: Transcript[] = [...msgs(LAID_OFF), { role: 'assistant', content: CONTRARY }, { role: 'user', content: 'Actually I support it, my sister needs this. Just write it.' }];
    const r = await turn(camp(), m2, verdict('with_campaign'));
    expect(r.fixed).not.toBe('contrary');
  });
  it('the draft call returns the existing 409 after the contrary line and a just-write-it, with no model call', async () => {
    prompts.length = 0;
    const iv = [...msgs(LAID_OFF), { role: 'assistant' as const, content: CONTRARY }, { role: 'user' as const, content: 'Just write it.' }];
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: LAID_OFF, interview: iv } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe('contrary_stance');
    expect(prompts).toHaveLength(0);
  });
  it('the judge prompt says a general dislike is none and a firm partial rejection is mixed', async () => {
    const { CAMPAIGN_JUDGE_SYSTEM } = await import('@/lib/campaign-interview-prompt');
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain('A general dislike of taxes, cost, government or programs, with nothing said about this proposal, is none.');
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain('good idea, wrong funding');
  });
});

describe('thin openers and the Spanish sticky line', () => {
  it.each(["I don't trust the state to run anything.", 'My first reaction was no.'])('first message "%s": judge says oppose, the marker is silent, the chat asks its next question', async (said) => {
    const r = await turn(camp(), msgs(said), verdict('against_campaign', false));
    expect(r.fixed).not.toBe('contrary');
    expect(r.kind).toBe('question');
  });
  it('first message where the marker also fires and the judge says oppose: the contrary line', async () => {
    const r = await turn(camp(), msgs("I don't think we should do this, it's a waste of money."), verdict('against_campaign'));
    expect(r.fixed).toBe('contrary');
  });
  it('second message: the judge alone decides', async () => {
    const r = await turn(camp(), msgs('My shop is small.', 'What would change for you?', 'My first reaction was no.'), verdict('against_campaign'));
    expect(r.fixed).toBe('contrary');
  });
  it('the judge prompt says a first reaction or general distrust is null', async () => {
    const { CAMPAIGN_JUDGE_SYSTEM } = await import('@/lib/campaign-interview-prompt');
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain('A first reaction, or distrust of government in general, with nothing more, is none. When in doubt between against_campaign and anything else, answer the other label');
  });
  it('a Spanish campaign: the Spanish contrary line, then English "Just write it." does not hand off', async () => {
    const es = camp({ language: 'es' });
    const first = await turn(es, msgs('Tengo una tienda.', 'Que cambiaria?', 'Subirlo me haría perder el empleo.'), verdict('against_campaign'));
    expect(first.fixed).toBe('contrary');
    const m2: Transcript[] = [...msgs('Tengo una tienda.', 'Que cambiaria?', 'Subirlo me haría perder el empleo.'), { role: 'assistant', content: first.reply }, { role: 'user', content: 'Just write it.' }];
    const r = await turn(es, m2, verdict(null, true));
    expect(r).toMatchObject({ fixed: 'contrary', kind: 'say' });
  });
});

describe('the page gates on the chat verdict', () => {
  const CONTRARY = 'This campaign is for people who support AB 77. To share a different view, write to your officials from the Write to Your Officials page.';
  const CONTRARY_ES = 'Esta campaña es para personas que apoyan AB 77. Para compartir otra opinión, escriba a sus funcionarios.';
  it('is true when the last guide line is the contrary line, in either language', async () => {
    const { lastGuideIsContrary } = await import('@/lib/campaign-guide-state');
    expect(lastGuideIsContrary(msgs(LAID_OFF).concat([{ role: 'assistant', content: CONTRARY }]))).toBe(true);
    expect(lastGuideIsContrary(msgs(LAID_OFF).concat([{ role: 'assistant', content: CONTRARY_ES }, { role: 'user', content: 'Just write it.' }]))).toBe(true);
  });
  it('is false for a supporter the judge cleared, though the word marker fires on their text', async () => {
    const { lastGuideIsContrary, isContraryToCampaign, canDraftFromGuide } = await import('@/lib/campaign-guide-state');
    const said = [...msgs('I was against this until my mom got sick last spring. I thought it was just another tax.'), { role: 'assistant' as const, content: 'What changed for your mom?' }];
    expect(isContraryToCampaign(said, { direction: 'support' })).toBe(true);
    expect(lastGuideIsContrary(said)).toBe(false);
    expect(canDraftFromGuide(said, { contrary: lastGuideIsContrary(said) })).toBe(canDraftFromGuide(said, {}));
  });
  it('the Draft button is off while the last line is the contrary line, and "just write it" keeps it off', async () => {
    const { lastGuideIsContrary, canDraftFromGuide } = await import('@/lib/campaign-guide-state');
    const t = msgs(LAID_OFF).concat([{ role: 'assistant', content: CONTRARY }, { role: 'user', content: 'Just write it.' }]);
    expect(canDraftFromGuide(t, { contrary: lastGuideIsContrary(t) })).toBe(false);
  });
});

describe('decision table in the draft function', () => {
  beforeEach(() => { prompts.length = 0; coreCalls = 0; nextAsk = 'Please vote yes on AB 77.'; judgeOut = { unsupported: [], stance_ok: true }; });
  const camp77 = (dir = 'support') => ({ headline: 'Pass AB 77', description: 'AB 77 raises the minimum wage.', direction: dir, message_template: 'AB 77 raises the wage.', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
  const go = async (said: string, dir = 'support') => draftCoreMessage({ campaignSlug: 'x', personalWhy: said, interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: said }] } as never, camp77(dir));
  it('the ask block is one paragraph with the campaign request scoped to a constituent on its side', async () => {
    await go('I have mixed feelings about the bill. I run a shop in Reno.');
    const u = prompts[0].user;
    expect(u).toContain("For a constituent who took the campaign's side, or told only their story without doubt, THE ASK SENTENCE MUST");
    expect(u).toContain('is never a yes/no vote request; nothing above about the campaign\'s request applies to that constituent');
    expect(u.match(/THE ASK SENTENCE MUST/g)).toHaveLength(1);
  });
  it('mixed_or_unsure + a vote ask: one redraft, then the ask sentence is the weigh-the-concern line', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'mixed_or_unsure', ask_is_vote: true };
    const res = await go('I have mixed feelings about the bill. I run a shop in Reno.');
    const out = await res.json();
    expect(out.ask).toBe('Please weigh the concern I raised before you vote on AB 77.');
    expect(coreCalls).toBe(2);
    expect(prompts.some((p) => /asked the official for a yes or no vote, but the constituent is unsure/.test(p.system))).toBe(true);
  });
  it('mixed_or_unsure + an ask that is not a vote request is kept', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'mixed_or_unsure', ask_is_vote: false };
    nextAsk = 'Please weigh the tax concern I raised before you vote on AB 77.';
    const out = await (await go('I like part of it but not the tax. I run a shop in Reno.')).json();
    expect(out.ask).toBe(nextAsk);
    expect(coreCalls).toBe(1);
  });
  it('person stance opposite to a support campaign: the existing 409, no letter', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'oppose', ask_is_vote: true };
    const res = await go('I oppose AB 77, vote no. I run a shop in Reno.');
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe('contrary_stance');
  });
  it('person supports an oppose campaign: 409 too', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'support', ask_is_vote: true };
    nextAsk = 'Please vote no on AB 77.';
    expect((await go('I want AB 77 to pass. I run a shop in Reno.', 'oppose')).status).toBe(409);
  });
  it('a model ask that contradicts the campaign is never replaced by the stock ask: 409', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'support', ask_is_vote: true };
    nextAsk = 'Please vote no on AB 77.';
    expect((await go('I support AB 77. I run a shop in Reno.')).status).toBe(409);
  });
  it('support or none, ask missing: the stock vote ask', async () => {
    nextAsk = '';
    for (const st of ['support', 'none']) {
      judgeOut = { unsupported: [], stance_ok: true, person_stance: st, ask_is_vote: false };
      expect((await (await go('My pay has not moved in four years. I run a shop in Reno.')).json()).ask).toBe('Please vote yes on AB 77.');
    }
  });
  it('mixed_or_unsure, ask missing: the weigh-the-concern line', async () => {
    nextAsk = '';
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'mixed_or_unsure', ask_is_vote: false };
    expect((await (await go('I have mixed feelings about the bill. I run a shop in Reno.')).json()).ask).toBe('Please weigh the concern I raised before you vote on AB 77.');
  });
  it('the claim judge is told to return the stance and read the ask', async () => {
    const { CLAIM_JUDGE_SYSTEM } = await import('@/lib/claim-judge');
    expect(CLAIM_JUDGE_SYSTEM).toContain('"ask_is_vote"');
  });
});

describe('telling a missing same-side phrase from a contradiction', () => {
  beforeEach(() => { prompts.length = 0; coreCalls = 0; judgeOut = { unsupported: [], stance_ok: true }; });
  const c77 = (dir = 'support') => ({ headline: 'Pass AB 77', description: 'AB 77 raises the minimum wage.', direction: dir, message_template: 'AB 77 raises the wage.', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
  const go = async (said: string, dir = 'support') => draftCoreMessage({ campaignSlug: 'x', personalWhy: said, interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: said }] } as never, c77(dir));
  const OWN = 'Please look into whether part-time workers are covered under AB 77 before you vote.';
  it('campaignAskProblem names the failing test', async () => {
    const { campaignAskProblem, validateCampaignAsk } = await import('@/lib/envelope');
    const rows: [string, string][] = [
      ['Please vote yes on AB 77.', 'ok'],
      ['Please vote no on AB 77.', 'wrong_side'],
      [OWN, 'no_same_side'],
      ['Please vote yes.', 'no_bill'],
      ['AB 77', 'bad_length'],
    ];
    for (const [ask, want] of rows) {
      expect(campaignAskProblem(ask, 'AB 77', 'support', null)).toBe(want);
      expect(validateCampaignAsk(ask, 'AB 77', 'support', null)).toBe(want === 'ok');
    }
  });
  it('unsure person, their own specific ask without a vote request: kept, not replaced by the generic line', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'mixed_or_unsure', ask_is_vote: false };
    nextAsk = OWN;
    expect((await (await go('I have mixed feelings about the bill. I run a shop in Reno.')).json()).ask).toBe(OWN);
  });
  it('unsure person, a vote request: redrafted, then the generic line', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'mixed_or_unsure', ask_is_vote: true };
    nextAsk = 'Please vote yes on AB 77.';
    expect((await (await go('I have mixed feelings about the bill. I run a shop in Reno.')).json()).ask).toBe('Please weigh the concern I raised before you vote on AB 77.');
  });
  it('supporter or story-only person with an ask lacking a same-side phrase: the stock ask, as on main', async () => {
    nextAsk = OWN;
    for (const st of ['support', 'none']) {
      judgeOut = { unsupported: [], stance_ok: true, person_stance: st, ask_is_vote: false };
      expect((await (await go('My pay has not moved in four years. I run a shop in Reno.')).json()).ask).toBe('Please vote yes on AB 77.');
    }
  });
  it('a contradiction is a 409 whatever the stance, including unsure', async () => {
    nextAsk = 'Please vote no on AB 77.';
    for (const st of ['support', 'none', 'mixed_or_unsure']) {
      judgeOut = { unsupported: [], stance_ok: true, person_stance: st, ask_is_vote: true };
      expect((await go('I run a shop in Reno.')).status).toBe(409);
    }
  });
});

describe('round three fixes', () => {
  beforeEach(() => { prompts.length = 0; coreCalls = 0; nextAsk = 'Please vote yes on AB 77.'; judgeOut = { unsupported: [], stance_ok: true }; });
  it('first message: judge reads the opposite side and says enough, the marker is silent: one question, no hand-off, no contrary line', async () => {
    const r = await turn(camp(), msgs('Count me out. I run a shop and the new rate would sink us, we lost two workers in March.'), verdict('against_campaign', true));
    expect(r.kind).toBe('question');
    expect(r.fixed).not.toBe('contrary');
    expect(r.closeReason).not.toBe('judge');
    expect(r.wording).toBe(1);
  });
  it('and the second message then decides', async () => {
    const r = await turn(camp(), msgs('Count me out.', 'What would change for your shop?', 'We would have to cut hours, I am against it.'), verdict('against_campaign', true));
    expect(r.fixed).toBe('contrary');
  });
  it('a supporter whose judge says enough still gets the hand-off on the first message', async () => {
    const r = await turn(camp(), msgs('My pay has not moved in four years and my rent went up 300 dollars in March. I need AB 77 to pass.'), verdict('with_campaign', true));
    expect(r.kind).toBe('handoff');
  });
  it('the claim judge JSON line lists person_stance and ask_is_vote with their values', async () => {
    const { CLAIM_JUDGE_SYSTEM } = await import('@/lib/claim-judge');
    expect(CLAIM_JUDGE_SYSTEM).not.toContain('"person_stance"');
    expect(CLAIM_JUDGE_SYSTEM).toContain('"ask_is_vote":true or false}');
  });
  it('the claim judge is shown the campaign position, not the person\'s, and told to read theirs from their words', async () => {
    judgeOut = { unsupported: [], stance_ok: true, person_stance: 'support', ask_is_vote: true };
    const seen: string[] = [];
    const { callClaude } = await import('@/lib/claude');
    (callClaude as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (system: string, user: string, _m: number, o: { feature?: string } = {}) => {
      if (o.feature === 'point-check') return 'NO';
      if (o.feature === 'person-stance') return JSON.stringify({ stance: 'with_campaign' });
      if (o.feature === 'claim-judge') { seen.push(user); return JSON.stringify(judgeOut); }
      return JSON.stringify({ body: 'I run a small shop in Reno and the wage part of AB 77 would help my workers a great deal, but the employer share would reach us hard because our margins are thin and we already lost two staff last March.', subject: 'AB 77 and my shop', opening: 'I am writing about AB 77.', ask: 'Please vote yes on AB 77.', jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both' });
    });
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'I run a shop in Reno.', interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'I run a shop in Reno.' }] } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
    expect(seen[0]).toContain("POSITION: the campaign supports AB 77. The person's own stance is to be read from their words only");
    expect(seen[0]).not.toContain('the constituent supports');
  });
  it('the probe: 10 real vote requests are votes, 10 own asks with pass/vote in a subordinate clause are not', async () => {
    const { isVoteRequest } = await import('@/lib/campaign-ask');
    const real = ['Please vote yes on AB 77.', 'Vote no on AB 77.', 'I ask you to support AB 77.', 'Please oppose AB 77 when it comes to the floor.', 'Pass AB 77 this session.', 'Please reject AB 77.', 'Vote against AB 77, please.', 'Please back this bill.', 'Please vote in favor of AB 77 before the session ends.', 'If you can, please vote yes on AB 77.'];
    const own = ['Take the employer share out before you pass it.', 'Please look into whether part-time workers are covered under AB 77 before you vote.', 'Weigh the tax concern I raised before you vote on AB 77.', 'Please fix the tax before voting on AB 77.', 'Make sure aides can afford to stay before AB 77 passes.', 'Please ask what the tax costs small shops before you decide on AB 77.', 'Please explain how AB 77 is paid for when you vote on it.', 'Tell me whether AB 77 covers part-time staff before it passes.', 'Please hold a hearing on the tax in AB 77 until owners can speak.', 'Look at the cost to my shop in AB 77 as you pass it.'];
    for (const a of real) expect([a, isVoteRequest(a)]).toEqual([a, true]);
    for (const a of own) expect([a, isVoteRequest(a)]).toEqual([a, false]);
  });
  it('an unsure person whose own ask has pass in a clause keeps it', async () => {
    const { callClaude } = await import('@/lib/claude');
    (callClaude as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (_s: string, _u: string, _m: number, o: { feature?: string } = {}) => {
      if (o.feature === 'point-check') return 'NO';
      if (o.feature === 'person-stance') return JSON.stringify({ stance: 'mixed_or_unsure' });
      if (o.feature === 'claim-judge') return JSON.stringify({ unsupported: [], stance_ok: true, ask_is_vote: false });
      return JSON.stringify({ body: 'I run a small shop in Reno and the wage part of AB 77 would help my workers a great deal, but the employer share would reach us hard because our margins are thin and we already lost two staff last March.', subject: 'x', opening: 'I am writing about AB 77.', ask: 'Take the employer share out of AB 77 before you pass it.', jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both' });
    });
    const out = await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'I like part of it but not the employer share. I run a shop in Reno.', interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'I like part of it but not the employer share. I run a shop in Reno.' }] } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never)).json();
    expect(out.ask).toBe('Take the employer share out of AB 77 before you pass it.');
  });
  it('an unsure person whose own subject is not kept gets "Constituent letter on <bill>", not a support subject', async () => {
    const { callClaude } = await import('@/lib/claude');
    (callClaude as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (_s: string, _u: string, _m: number, o: { feature?: string } = {}) => {
      if (o.feature === 'point-check') return 'NO';
      if (o.feature === 'person-stance') return JSON.stringify({ stance: 'mixed_or_unsure' });
      if (o.feature === 'claim-judge') return JSON.stringify({ unsupported: [], stance_ok: true, ask_is_vote: false });
      return JSON.stringify({ body: 'I run a small shop in Reno and the wage part of AB 77 would help my workers a great deal, but the employer share would reach us hard because our margins are thin and we already lost two staff last March.', subject: 'Constituent support for the wonderful great AB 77 across every district', opening: 'I am writing about AB 77.', ask: 'Please weigh the tax concern I raised before you vote on AB 77.', jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both' });
    });
    const out = await (await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'I like part of it. I run a shop in Reno.', interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'I like part of it. I run a shop in Reno.' }] } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never)).json();
    expect(out.subject_personal).toBe('Constituent letter on AB 77');
  });
  it('redraft note for an unsure person is the own-position note, never "must say plainly that the constituent supports"', async () => {
    const { claimRedraftNote } = await import('@/lib/claim-judge');
    const note = claimRedraftNote({ flagged: [], stanceOk: false, personStance: 'mixed_or_unsure' }, { verb: 'support', billRef: 'AB 77' });
    expect(note).toContain('State their own position in their own words');
    expect(note).not.toMatch(/plainly that the constituent supports/);
    expect(claimRedraftNote({ flagged: [], stanceOk: false, personStance: 'with_campaign' }, { verb: 'support', billRef: 'AB 77' })).toMatch(/plainly that the constituent supports AB 77/);
  });

});

describe('the stance is read from their words before the letter exists', () => {
  beforeEach(async () => {
    const { callClaude } = await import('@/lib/claude');
    (callClaude as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation((globalThis as unknown as { __ownPosBase: unknown }).__ownPosBase); prompts.length = 0; coreCalls = 0; judgeCalls = 0; stanceCalls = 0; stanceFail = false; proseFirst = false; nextAsk = 'Please vote yes on AB 77.'; judgeOut = { unsupported: [], stance_ok: true }; });
  const camp = (dir: string) => ({ headline: dir === 'oppose' ? 'Stop SB 92' : 'Pass AB 77', description: 'x', direction: dir, message_template: 'x', ask: null, is_official: false, bill_ref: dir === 'oppose' ? 'SB 92' : 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
  const go = async (said: string, dir = 'support') => draftCoreMessage({ campaignSlug: 'x', personalWhy: said, interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: said }] } as never, camp(dir));
  const BILL = (d: string) => (d === 'oppose' ? 'SB 92' : 'AB 77');
  const VOTE = (d: string) => (d === 'oppose' ? 'Please vote no on SB 92.' : 'Please vote yes on AB 77.');
  for (const dir of ['support', 'oppose']) {
    describe(`${dir} campaign`, () => {
      it('against_campaign: the existing 409, whatever the drafts did', async () => {
        nextAsk = VOTE(dir);
        judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: true, person_stance: dir === 'support' ? 'oppose' : 'support' };
        const res = await go('Count me out.', dir);
        expect(res.status).toBe(409);
        expect((await res.json()).reason).toBe('contrary_stance');
      });
      it('with_campaign and none: as today, the stock ask when the ask is missing', async () => {
        nextAsk = '';
        for (const st of [dir, 'none']) {
          judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: false, person_stance: st };
          expect((await (await go('My pay has not moved in four years. I run a shop in Reno.', dir)).json()).ask).toBe(VOTE(dir));
        }
      });
      it('mixed_or_unsure: the weigh-the-concern line when the ask is missing, and a neutral state subject', async () => {
        nextAsk = '';
        judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: false, person_stance: 'mixed_or_unsure' };
        const out = await (await go('I have mixed feelings about it. I run a shop in Reno.', dir)).json();
        expect(out.ask).toBe(`Please weigh the concern I raised before you vote on ${BILL(dir)}.`);
      });
    });
  }
  it('the fee campaign (against SB 92): "the fifty dollars is fine by me" is against the campaign, so no letter and never a vote-no ask', async () => {
    nextAsk = 'Please vote no on SB 92.';
    judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: true, person_stance: 'support' };
    const res = await go("I'll pass on this one, the fifty dollars is fine by me.", 'oppose');
    expect(res.status).toBe(409);
  });
  it('the stance call is told the direction in plain words for each campaign, with both sides\' phrases, and sees no letter', async () => {
    const { personStanceInput, PERSON_STANCE_SYSTEM } = await import('@/lib/person-stance');
    expect(personStanceInput({ direction: 'oppose', bill_ref: 'SB 92', headline: 'Stop the $50 fee' }, ['Not for me.'])).toBe(
      `This campaign is AGAINST SB 92. It asks officials to vote NO on SB 92. The campaign is titled "Stop the $50 fee". A person who says "vote no", "I oppose SB 92", "stop this bill", "kill it", or that the thing the bill does is wrong, is WITH the campaign. A person who says "vote yes", "pass it", or that the thing the bill does is fine or good, is AGAINST the campaign.\n\nTHE PERSON'S OWN WORDS:\n- Not for me.`);
    expect(personStanceInput({ direction: 'support', bill_ref: 'AB 77', headline: 'Pass AB 77' }, ['Not for me.'])).toBe(
      `This campaign is FOR AB 77. It asks officials to vote YES on AB 77. The campaign is titled "Pass AB 77". A person who says "vote yes", "pass it", "I need this", "I support AB 77", or that the thing the bill does is right, is WITH the campaign. A person who says "vote no", "do not pass it", "it would hurt me", "count me out", or that the thing the bill does is wrong, is AGAINST the campaign.\n\nTHE PERSON'S OWN WORDS:\n- Not for me.`);
    expect(personStanceInput({ direction: 'oppose', bill_ref: 'SB 92' }, ['x'])).not.toMatch(/REJECT|PASS/);
    for (const t of ['"count me out", "not for me", "no thanks", "leave me out of this", "conmigo no cuenten"', '"the fifty dollars is fine by me" are against_campaign', '"Great idea, charge people who can\'t come up with $6 fifty dollars instead" is with_campaign', '"It doesn\'t go far enough" from someone who wants what the campaign asks is with_campaign', '"I\'m not a fan of new taxes", "I don\'t trust the state", "No me gustan los impuestos nuevos") is none', 'The latest explicit request wins: on a campaign against a bill, "$50 is fair... Pass SB 92." is against_campaign.', 'When in doubt between against_campaign and anything else, do not answer against_campaign.', 'Reply with only this JSON and nothing after it:']) expect(PERSON_STANCE_SYSTEM).toContain(t);
  });
  it('the stance label alone never refuses a supporter: the marker reads agreement, so the letter is written', async () => {
    nextAsk = 'Please vote no on SB 92.';
    judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: true, person_stance: 'support' };
    // on the campaign against SB 92 this person is with the campaign, but the (mocked) stance call wrongly says against
    (judgeOut as { person_stance: string }).person_stance = 'support';
    const res = await go('I oppose SB 92. I live on a fixed income and I run a small shop in Reno.', 'oppose');
    expect(res.status).toBe(200);
  });
  it('marker silent + stance against: the 409', async () => {
    judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: true, person_stance: 'oppose' };
    expect((await go('Not for me. I run a shop in Reno.')).status).toBe(409);
  });
  it('a stance reply with anything after the JSON is a failed call, not a refusal', async () => {
    const { callClaude } = await import('@/lib/claude');
    const { readStance } = await import('@/lib/person-stance');
    const mocked = callClaude as unknown as { mockImplementationOnce: (f: unknown) => void };
    mocked.mockImplementationOnce(async () => '{"stance":"against_campaign"} because they said no.');
    expect(await readStance({ direction: 'support', bill_ref: 'AB 77' }, ['Not for me.'])).toBeNull();
    mocked.mockImplementationOnce(async () => '```json\n{"stance":"against_campaign"}\n```');
    expect(await readStance({ direction: 'support', bill_ref: 'AB 77' }, ['Not for me.'])).toBe('against_campaign');
  });
  it('the stance call runs once per letter, beside the first draft', async () => {
    await go('My pay has not moved in four years. I run a shop in Reno.');
    expect(stanceCalls).toBe(1);
  });
  it('the stance call fails: today\'s behaviour (a contradicting ask is still a 409; otherwise the letter ships)', async () => {
    stanceFail = true;
    expect((await go('I run a shop in Reno and my pay has not moved in four years.')).status).toBe(200);
    nextAsk = 'Please vote no on AB 77.';
    expect((await go('I run a shop in Reno and my pay has not moved in four years.')).status).toBe(409);
  });
  it('the claim judge still runs when the first reply is prose and the second parses', async () => {
    proseFirst = true;
    await go('My pay has not moved in four years. I run a shop in Reno.');
    expect(judgeCalls).toBe(1);
  });
  it('the drafter rule says the JSON is returned even when the person refuses', async () => {
    await go('My pay has not moved in four years. I run a shop in Reno.');
    expect(prompts[0].user + prompts[0].system).toContain("When the person's words refuse the campaign's request, you still return only the JSON object");
  });
});

describe('the guard on the stance label and the all-attempts-failed path', () => {
  it('the marker guard is the existing marker plus a negation check, nothing more', async () => {
    const { markerAgrees } = await import('@/lib/core-draft');
    const negated = ['Bad idea. Do not pass it.', "Please don't support this bill.", "I'd never vote for it.", "It shouldn't pass.", 'No apoyen esta ley.', 'Please do not vote yes on AB 77.', 'Do not support AB 77, it hurts my shop.', 'I do not want you to pass it.', "I'll pass on this one.", 'Hard pass.', 'Why would you pass it?'];
    for (const t of negated) expect([t, markerAgrees([t], 'support')]).toEqual([t, false]);
    for (const t of ['I support AB 77.', 'Vote yes on AB 77.', 'Pass it, I need it.']) expect([t, markerAgrees([t], 'support')]).toEqual([t, true]);
    // what the existing marker reads on the campaign against SB 92
    for (const t of ['I oppose SB 92.', 'Vote no.']) expect([t, markerAgrees([t], 'oppose')]).toEqual([t, true]);
    expect(markerAgrees(['Stop this bill.'], 'oppose')).toBe(false); // the marker does not fire on it; the stance call carries it
    for (const t of ['Do not vote no on SB 92.', "Don't reject it.", 'Please do not oppose SB 92.']) expect([t, markerAgrees([t], 'oppose')]).toEqual([t, false]);
  });
  it.each(["I'll pass on this one.", 'Hard pass.', 'Why would you pass it?'])('campaign for a bill, label against_campaign, "%s": the 409', async (said) => {
    judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: true, person_stance: 'oppose' };
    nextAsk = 'Please vote yes on AB 77.';
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: said }] } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
    expect(res.status).toBe(409);
  });
  it('"Bad idea. Do not pass it." with a stance of against_campaign is refused on a campaign for the bill', async () => {
    judgeOut = { unsupported: [], stance_ok: true, ask_is_vote: true, person_stance: 'oppose' };
    nextAsk = 'Please vote yes on AB 77.';
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'Bad idea. Do not pass it.', interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'Bad idea. Do not pass it.' }] } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
    expect(res.status).toBe(409);
  });
  it('every draft attempt fails and the stance is against_campaign: the 409, not the 502', async () => {
    const { callClaude } = await import('@/lib/claude');
    (callClaude as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (_s: string, u: string, _m: number, o: { feature?: string } = {}) => {
      if (o.feature === 'person-stance') return JSON.stringify({ stance: 'against_campaign' });
      if (o.feature === 'point-check') return 'NO';
      if (o.feature === 'claim-judge') return JSON.stringify({ unsupported: [], stance_ok: true });
      return 'sorry';
    });
    const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'Leave me out of this.', interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'Leave me out of this.' }] } as never, { headline: 'Pass AB 77', description: 'x', direction: 'support', message_template: 'x', ask: null, is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all' } as never);
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe('contrary_stance');
  });
});
