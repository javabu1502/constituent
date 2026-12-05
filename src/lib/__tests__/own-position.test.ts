/**
 * The letter carries the person's own position. The judge's view on a fixed-position campaign takes the same
 * path as an explicit "I oppose", and an unsure person's letter states no stance. Only the model is mocked.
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
        body: 'I do not know yet if AB 77 is a good thing. I like the wage part and I do not like the tax. I run a small shop in Reno and the tax would reach us.',
        subject: 'My questions about AB 77', opening: 'I am writing as your constituent about AB 77.', ask: 'Please weigh the tax concern I raised before you vote on AB 77.',
        jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'State bill.', federal_chamber: 'both',
      });
    }),
  };
});

import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '@/lib/campaign-guide-turn';
import { draftCoreMessage } from '@/lib/core-draft';
import { statedDoubt } from '@/lib/letter-fidelity';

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

describe('the doubt rule is the person\'s own position and direction-neutral', () => {
  beforeEach(() => { prompts.length = 0; });
  const campaign = (direction: string) => ({
    headline: 'Pass AB 77', description: 'AB 77 raises the minimum wage.', direction, message_template: 'AB 77 raises the wage.', ask: null,
    is_official: false, bill_ref: 'AB 77', bill_title: null, stage_goal: null, bill_level: 'state', target_level: 'state', talking_points_coverage: 'all',
  } as never);
  const interview = (...u: string[]) => u.flatMap((c, i) => [{ role: 'assistant' as const, content: i === 0 ? GREETING : 'What have you seen?' }, { role: 'user' as const, content: c }]);
  for (const dir of ['support', 'oppose']) {
    for (const said of ["I still don't know if it is a good thing. I run a shop in Reno.", 'I like part of it but not the tax. I run a shop in Reno.']) {
      it(`${dir} campaign, "${said.slice(0, 30)}": states no stance and never asks for a vote`, async () => {
        await draftCoreMessage({ campaignSlug: 'x', personalWhy: said, interview: interview(said) } as never, campaign(dir));
        const user = prompts[0].user;
        expect(user).toMatch(new RegExp(`asks officials to ${dir === 'oppose' ? 'OPPOSE' : 'SUPPORT'} it`));
        expect(user).toMatch(/organization's position, not the constituent's/);
        expect(user).toMatch(/Never write "I support", "I oppose", "I lean toward"/);
        expect(user).toMatch(/weigh the concern they raised before voting/);
        expect(user).toMatch(/Never write "Please vote yes" or "Please vote no"/);
        expect(user).not.toMatch(/Argue that side clearly|I lean toward supporting it|would help"/);
        expect(user).not.toMatch(/THE ASK SENTENCE MUST/);
      });
    }
  }
  it('a person with no doubt still gets the campaign position argued', async () => {
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'My pay has not moved in four years.', interview: interview('My pay has not moved in four years.') } as never, campaign('support'));
    expect(prompts[0].user).toMatch(/Argue that side clearly/);
  });
  it('partial agreement counts as a doubt', () => {
    expect(statedDoubt(['I like part of it but not the tax.'])).toBeTruthy();
    expect(statedDoubt(["I still don't know if it is a good thing."])).toBeTruthy();
    expect(statedDoubt(['I support this bill.'])).toBeNull();
  });
});
