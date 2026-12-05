/**
 * The letter carries the person's own position. The judge's view on a fixed-position campaign takes the same
 * path as an explicit "I oppose", and an unsure person's letter states no stance. Only the model is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prompts: { system: string; user: string }[] = [];
let nextAsk = 'Please weigh the tax concern I raised before you vote on AB 77.';
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'point-check') return 'NO';
      prompts.push({ system, user });
      return JSON.stringify({
        body: 'I do not know yet if AB 77 is a good thing. I like the wage part and I do not like the tax. I run a small shop in Reno and the tax would reach us.',
        subject: 'My questions about AB 77', opening: 'I am writing as your constituent about AB 77.', ask: nextAsk,
        jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'State bill.', federal_chamber: 'both',
      });
    }),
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
const verdict = (view: 'support' | 'oppose' | null, enough = true) => JSON.stringify({ enough, missing: null, next: null, why: 'x', view });
async function turn(campaign: CampaignGuideCampaign, messages: Transcript[], judgeJson: string) {
  let wording = 0;
  const t = await campaignGuideTurn({ campaign, stance: null, topic: 'the minimum wage', messages, complete: async () => { wording++; return '{"question":"What would change for you?","assumes":null}'; }, judge: async () => judgeJson });
  return { ...t, wording };
}
const LAID_OFF = 'Raising it to $15 would get me laid off.';

describe("the judge's view against a fixed campaign takes the contrary path", () => {
  it('support campaign, judge says oppose: the contrary line, no draft, no wording call', async () => {
    const r = await turn(camp(), msgs(LAID_OFF), verdict('oppose'));
    expect(r.fixed).toBe('contrary');
    expect(r.kind).toBe('say');
    expect(r.closeReason).toBe('contrary');
    expect(r.wording).toBe(0);
    expect(r.reply).toMatch(/^This campaign is for people who support AB 77\./);
    expect(r.reply).toMatch(/To share a different view, write to your officials/);
  });
  it('oppose campaign, judge says support: the same path in the other direction', async () => {
    const r = await turn(camp({ direction: 'oppose' }), msgs('This would keep my shop open and I want it.'), verdict('support'));
    expect(r).toMatchObject({ fixed: 'contrary', kind: 'say' });
    expect(r.reply).toMatch(/^This campaign is for people who oppose AB 77\./);
  });
  it('oppose campaign, judge says oppose: the person agrees with the campaign and the interview goes on', async () => {
    const r = await turn(camp({ direction: 'oppose' }), msgs('It would cost my shop too much.'), verdict('oppose', false));
    expect(r.fixed).not.toBe('contrary');
    expect(r.kind).toBe('question');
  });
  it('unsure or mixed (view null) continues', async () => {
    const r = await turn(camp(), msgs('I like part of it but not the tax.'), verdict(null, false));
    expect(r.fixed).not.toBe('contrary');
    expect(r.kind).toBe('question');
  });
  it('a support campaign with the judge agreeing continues', async () => {
    const r = await turn(camp(), msgs('My pay has not moved in four years.'), verdict('support', false));
    expect(r.fixed).not.toBe('contrary');
  });
  it('Spanish uses the existing Spanish contrary line', async () => {
    const r = await turn(camp({ language: 'es' }), msgs('Subirlo a $15 me haría perder el empleo.'), verdict('oppose'));
    expect(r.fixed).toBe('contrary');
    expect(r.reply).toMatch(/otra opini[oó]n|diferente|punto de vista/i);
  });
  it('an open weigh-in is never made contrary by the judge view', async () => {
    const r = await turn(camp({ direction: null, is_official: true }), msgs(LAID_OFF), verdict('oppose'));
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
    const r = await turn(camp(), msgs(MARKER_SUPPORTER), verdict('support', false));
    expect(r.fixed).not.toBe('contrary');
  });
  it('marker fires, judge says the opposite side: the contrary line', async () => {
    const r = await turn(camp(), msgs("I don't think we should do this, it's a waste of money."), verdict('oppose'));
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
    const r = await turn(camp(), m2, verdict('support'));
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
  it('the judge prompt says a general dislike and a firm partial rejection are null', async () => {
    const { CAMPAIGN_JUDGE_SYSTEM } = await import('@/lib/campaign-interview-prompt');
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain('A general dislike of taxes, cost, government or programs, with nothing said about this proposal, is null.');
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain('good idea, wrong funding');
  });
});
