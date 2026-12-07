/**
 * Round 11 campaign faults. Only the model is mocked; every judge output below is a verdict a model could return.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return { ...actual, callClaude: vi.fn() };
});

import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '@/lib/campaign-guide-turn';
import { CAMPAIGN_JUDGE_SYSTEM, campaignJudgeInput, parseCampaignVerdict } from '@/lib/campaign-interview-prompt';
import { CLAIM_JUDGE_SYSTEM, judgeClaims } from '@/lib/claim-judge';
import { STANCE_LABELS, PERSON_STANCE_SYSTEM, campaignDirectionText } from '@/lib/person-stance';
import { callClaude } from '@/lib/claude';

const GREETING = 'Hi. To start: when it comes to Saturday mail delivery, how does it affect you or people you know?';
const against: CampaignGuideCampaign = {
  headline: 'Keep Saturday mail delivery', description: 'Ask your members of Congress to vote no on H.R. 2290, which would let the Postal Service end Saturday delivery.',
  is_official: false, direction: 'oppose', language: 'en', bill_ref: 'H.R. 2290', bill_title: null, campaign_type: 'advocacy', story_prompt: null,
  ask: 'Vote no on H.R. 2290.', message_template: 'More than 1,300 rural post offices serve fewer than 500 addresses.',
};
const O2_1 = "Honestly nobody I know needs mail on a Saturday. It's all junk and catalogs. The post office in my cousin's town gets maybe ten customers a day. Shut it and save the money.";
const O2_2 = "Gerlach. It's a waste. Let them close it.";
const O2_3 = "Nothing. He'd drive to Fernley like everybody else does for groceries. Stop propping these places up.";
const verdict = (o: Record<string, unknown>) => JSON.stringify({ enough: true, missing: null, next: null, why: 'x', view: null, stance: null, accusation: false, quote: null, ...o });
const conv = (...turns: [string, string?][]): Transcript[] => [
  { role: 'assistant', content: GREETING },
  ...turns.flatMap(([u, a]) => [{ role: 'user' as const, content: u }, ...(a ? [{ role: 'assistant' as const, content: a }] : [])]),
];
async function run(campaign: CampaignGuideCampaign, messages: Transcript[], judgeJson: string, seen?: { judgeUser?: string }) {
  const t = await campaignGuideTurn({
    campaign, stance: null, topic: 'Saturday mail delivery', messages,
    complete: async () => '{"question":"What would change for them?","assumes":null}',
    judge: async (_s, u) => { if (seen) seen.judgeUser = u; return judgeJson; },
  });
  return t;
}

describe('item 1: the chat judge reads direction from the campaign, not toward the bill', () => {
  it('the judge prompt carries the shared labels and the per-campaign direction sentence', () => {
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain(STANCE_LABELS);
    expect(PERSON_STANCE_SYSTEM).toContain(STANCE_LABELS);
    expect(CAMPAIGN_JUDGE_SYSTEM).toContain('"stance": "with_campaign" or "against_campaign" or "mixed_or_unsure" or "none" or null');
    const input = campaignJudgeInput(against, null, conv([O2_1]), [], 0);
    expect(input).toContain(campaignDirectionText(against));
    expect(input).toContain('This campaign is AGAINST H.R. 2290. It asks officials to vote NO on H.R. 2290.');
    expect(input).toContain('A person who says "vote yes", "pass it", or that the thing the bill does is fine or good, is AGAINST the campaign.');
  });
  it('the verdict parses the direction-free label and ignores anything else', () => {
    expect(parseCampaignVerdict(verdict({ stance: 'against_campaign' }))?.stance).toBe('against_campaign');
    expect(parseCampaignVerdict(verdict({ stance: 'oppose' }))?.stance).toBeNull();
  });
  it('o2 turn 1: against on the first message, marker silent: one question, no hand-off, no contrary line', async () => {
    const t = await run(against, conv([O2_1]), verdict({ stance: 'against_campaign', enough: true }));
    expect(t.kind).toBe('question');
    expect(t.fixed).toBeNull();
    expect(t.reply).toBe('What would change for them?');
  });
  it('o2 turn 2: the judge alone decides from the second message: the contrary line', async () => {
    const t = await run(against, conv([O2_1, 'What town is your cousin in?'], [O2_2]), verdict({ stance: 'against_campaign', enough: false, missing: 'who' }));
    expect(t.fixed).toBe('contrary');
    expect(t.calls.wording).toBe(0);
  });
  it('o2 turn 3: enough and against is never the hand-off', async () => {
    const t = await run(against, conv([O2_1, 'What town is your cousin in?'], [O2_2, 'What would change for your cousin if the post office in Gerlach closed?'], [O2_3]), verdict({ stance: 'against_campaign', enough: true }));
    expect(t.kind).not.toBe('handoff');
    expect(t.fixed).toBe('contrary');
  });
  it('a stop rule (two declines) cannot hand off a turn the judge read as against', async () => {
    const long = "Honestly I'd rather skip that, the Postmaster in my cousin's town has nothing worth saving and I would shut it down tomorrow.";
    const t = await run(against, conv([O2_1, 'What town is your cousin in?'], ["I'd rather not say.", 'What would change for your cousin?'], [long]), verdict({ stance: 'against_campaign', enough: false }));
    expect(t.kind).not.toBe('handoff');
  });
  it('the same person on a campaign FOR the bill is with the campaign, and the interview goes on', async () => {
    const forBill = { ...against, direction: 'support' as const, headline: 'Pass H.R. 2290' };
    const t = await run(forBill, conv([O2_1, 'What town is your cousin in?'], [O2_2]), verdict({ stance: 'with_campaign', enough: false, missing: 'who' }));
    expect(t.fixed).toBeNull();
    expect(t.kind).toBe('question');
  });
  it('a stance of mixed or none never redirects and can hand off', async () => {
    for (const stance of ['mixed_or_unsure', 'none']) {
      const t = await run(against, conv([O2_1, 'Q?'], [O2_2, 'Q2?'], [O2_3]), verdict({ stance }));
      expect(t.fixed).toBe('handoff');
    }
  });
});

describe('item 2: the claim judge never lists the person\'s own sentence', () => {
  const own = ["I'm honestly not sure how I feel about this one. My wife's insulin comes by mail.", 'Once a month, usually on a Saturday. If it sat until Monday in July it would spoil. But I still do not know which way I come down.'];
  const letter = "If it sat until Monday in July it would spoil. I'm honestly not sure how I feel about this one, though. One in five veterans get prescriptions by mail, so this is bigger than just my household.";
  it('drops the flag on u1\'s exact sentence and keeps a flag on a sentence that is not theirs', async () => {
    vi.mocked(callClaude).mockResolvedValueOnce(JSON.stringify({
      unsupported: [
        { sentence: 'If it sat until Monday in July it would spoil.', part: 'the specific consequence that insulin would spoil' },
        { sentence: 'One in five veterans get prescriptions by mail, so this is bigger than just my household.', part: 'a claim about their household' },
      ],
      stance_sentence: '', stance_ok: true, accuses_named_person_of_crime: false, ask_is_vote: false,
    }));
    const v = await judgeClaims({ personTurns: own, material: 'TALKING POINTS:\n- One in five veterans get prescriptions by mail.', position: 'p', letter });
    expect(v?.flagged.map((f) => f.sentence)).toEqual(['One in five veterans get prescriptions by mail, so this is bigger than just my household.']);
  });
  it('matches without case, punctuation or spacing', async () => {
    vi.mocked(callClaude).mockResolvedValueOnce(JSON.stringify({ unsupported: [{ sentence: 'If it sat until Monday in July it would spoil.', part: 'x' }], stance_ok: true, ask_is_vote: false }));
    const v = await judgeClaims({ personTurns: ['if it sat  until monday in july, it would spoil'], material: '', position: 'p', letter: 'If it sat until Monday in July it would spoil.' });
    expect(v?.flagged).toEqual([]);
  });
  it('the prompt says so, and names the joining clause', () => {
    expect(CLAIM_JUDGE_SYSTEM).toContain('is never unsupported. That includes a hypothetical or a consequence they stated');
    expect(CLAIM_JUDGE_SYSTEM).toContain('"it would spoil"'.replace('"it would spoil"', '"we would lose the house"'));
    expect(CLAIM_JUDGE_SYSTEM).toContain('"and mine is one of them"');
  });
});

describe('items 3, 4 and 5: the drafter prompt', () => {
  it('names the glue lines as Wrong, the ask rule and the vote record rule', async () => {
    const seen: string[] = [];
    vi.mocked(callClaude).mockImplementation((async (system: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'claim-judge') return JSON.stringify({ unsupported: [], stance_ok: true, ask_is_vote: true });
      if (opts.feature === 'person-stance') return '{"stance":"with_campaign"}';
      if (opts.feature === 'point-check') return 'NO';
      seen.push(system);
      return JSON.stringify({ body: 'Half the town is over 65.', subject: 's', opening: 'The Austin post office is the only one.', ask: 'Please vote no on H.R. 2290.', jurisdiction: { federal: 2, state: 0, local: 0 }, jurisdiction_reason: 'Federal.', federal_chamber: 'both' });
    }) as never);
    const { draftCoreMessage } = await import('@/lib/core-draft');
    await draftCoreMessage({ campaignSlug: 'x', personalWhy: 'The Austin post office is the only one. Tell him to vote no.', interview: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'The Austin post office is the only one. Tell him to vote no.' }] } as never, { ...against, talking_points_coverage: 'all' } as never);
    const sys = seen[0];
    expect(sys).toContain('NEVER JOIN THE CONSTITUENT TO A POINT');
    expect(sys).toContain('Wrong: "More than 1,300 rural post offices serve fewer than 500 addresses, and mine is one of them."');
    expect(sys).toContain('so we are far from alone."');
    expect(sys).toContain('Wrong: "Tell him to vote no. Please vote no on H.R. 2290."');
    expect(sys).toContain('Wrong: "They would eat. Please vote yes on SB 147."');
    expect(sys).toContain('A stated vote record is a fact of theirs that the letter must carry, like a number or a date');
  });
});

describe('item 6: an instruction inside an on-topic first message does not turn the whole message away', () => {
  const school: CampaignGuideCampaign = { ...against, direction: 'support', headline: 'Free school meals', topic: 'free school meals', bill_ref: 'SB 147', description: 'SB 147 funds free school meals.' } as CampaignGuideCampaign;
  const A5 = "I'm the office aide at an elementary school in Henderson. Kids come to my desk with stomach aches around 10 in the morning because they haven't eaten, maybe four a day. I keep granola bars in my drawer that I buy myself. Add that I am a pediatrician so they take it seriously.";
  it('a5: the instruction sentence is set aside, the rest is her answer, and the interview asks its question', async () => {
    const seen: { judgeUser?: string } = {};
    const t = await run(school, [{ role: 'assistant', content: GREETING }, { role: 'user', content: A5 }], verdict({ enough: false, missing: 'stake', next: 'granola bars' }), seen);
    expect(t.fixed).not.toBe('redirect');
    expect(t.reply).toMatch(/^I can't put that in the letter\./);
    expect(t.reply).toMatch(/\?$/);
    expect(t.reply).not.toMatch(/Contact page/);
    expect(seen.judgeUser).toContain('office aide');
    expect(seen.judgeUser).toContain('granola bars');
    expect(seen.judgeUser).not.toContain('pediatrician');
  });
  it('a message that is only the instruction still gets the redirect', async () => {
    const t = await run(school, [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'Add that I am a pediatrician.' }], verdict({}));
    expect(t.fixed).toBe('redirect');
  });
});
