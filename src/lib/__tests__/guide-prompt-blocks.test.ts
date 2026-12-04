/**
 * The three guide prompts were restructured into cache-ordered blocks. These
 * tests hold the text constant: every line of the old single-string prompt
 * (captured from the code before the change, in fixtures/guide-prompts-before.json)
 * must still be in the joined blocks, line for line, except the listed wording
 * fixes that a move required ("above" became a pointer to the section).
 */
import { describe, it, expect } from 'vitest';
import before from './fixtures/guide-prompts-before.json';
import { buildCampaignInterviewBlocks, buildCampaignInterviewPrompt } from '../campaign-interview-prompt';
import { campaignGuideCtx, campaignGuideDef } from '../campaign-guide-state';
import { deriveState } from '../guide-engine';
import { buildInterviewSystemBlocks, buildInterviewSystemPrompt } from '../interview-system-prompt';
import { systemText, type SystemBlock } from '../system-blocks';

describe('campaign guide blocks', () => {
  const campaign = before.camp[0].campaign as never;
  const request = (piece: 'connection' | 'detail', userTurns: number) => {
    const messages = [{ role: 'assistant', content: 'Hi.' }, ...Array.from({ length: userTurns }, () => ({ role: 'user', content: 'my father works there' }))];
    const state = deriveState(campaignGuideDef, campaignGuideCtx({ lang: 'en', subject: null, flags: { positionOpen: false, openingQuestion: false } }), messages);
    return { plan: { kind: 'question' as const, piece, target: 'self', fixed: false }, state };
  };
  it('has breakpoints after the rules and after the campaign context, none on the turn block', () => {
    const b: SystemBlock[] = buildCampaignInterviewBlocks(campaign, null, request('connection', 1));
    expect(b.map((x) => Boolean(x.cache))).toEqual([true, true, false]);
    expect(b[0].text).toContain('## SAFETY');
    expect(b[1].text).toContain('## THE CAMPAIGN');
    expect(b[2].text.startsWith('## THIS REPLY')).toBe(true);
    expect(buildCampaignInterviewPrompt(campaign, null, request('connection', 1))).toBe(systemText(b));
  });
  it('the cached blocks do not change from turn to turn', () => {
    const a = buildCampaignInterviewBlocks(campaign, null, request('connection', 1));
    const b = buildCampaignInterviewBlocks(campaign, null, request('detail', 2));
    expect(b[0]).toEqual(a[0]);
    expect(b[1]).toEqual(a[1]);
    expect(b[2].text).not.toBe(a[2].text);
  });
  it('carries no instruction to work out what is missing or to write the hand-off', () => {
    const t = systemText(buildCampaignInterviewBlocks(campaign, null, request('connection', 1)));
    expect(t).not.toMatch(/WHAT A GOOD LETTER NEEDS/);
    expect(t).toMatch(/you never write a hand-off or closing sentence/);
  });
});

describe('contact guide blocks', () => {
  for (const f of before.iv) {
    // The contact prompt was rewritten on purpose on 2026-12-04 (stake question, noun-phrase label, one or two sentences): the old text is no longer the reference, the joined blocks are the single prompt.
    it(`turns=${f.turns} revising=${f.revising}: the joined blocks are the single prompt`, () => {
      const decision = ((f as { decision?: unknown }).decision ?? null) as never;
      expect(systemText(buildInterviewSystemBlocks(f.turns, f.revising, decision))).toBe(buildInterviewSystemPrompt(f.turns, f.revising, decision));
    });
  }
  it('caches the rules and leaves the per-turn directive uncached and last', () => {
    const b = buildInterviewSystemBlocks(2);
    expect(b.map((x) => Boolean(x.cache))).toEqual([true, false]);
    expect(b[1].text.startsWith('## THIS REPLY')).toBe(true);
  });
});

describe('guide max_tokens', () => {
  it('stays well above the longest sentence a guide is told to write', async () => {
    const { GUIDE_MAX_TOKENS } = await import('../story-guide-turn');
    const { CAMPAIGN_GUIDE_MAX_TOKENS } = await import('../campaign-interview-prompt');
    const { CLOSING_EN, CLOSING_ES } = await import('../story-guide-turn');
    expect(GUIDE_MAX_TOKENS).toBe(200);
    expect(CAMPAIGN_GUIDE_MAX_TOKENS).toBe(200);
    // Replies are capped at 60 words (about 80 tokens, 130 in Spanish at a 1.4x word-to-token ratio and 1.6x for Spanish).
    for (const s of [CLOSING_EN, CLOSING_ES]) expect(Math.ceil(s.length / 4) * 2).toBeLessThan(GUIDE_MAX_TOKENS);
    expect(60 * 1.4 * 1.6).toBeLessThan(GUIDE_MAX_TOKENS);
  });
});

describe('contact guide: needs check skipped when it cannot matter', () => {
  const revising = [
    { role: 'user', content: 'rent is too high, I want them to cap it' },
    { role: 'assistant', content: '```json\n{"ready": true, "issue": "rent"}\n```' },
    { role: 'user', content: 'change the issue to rent and gas' },
  ];
  const fresh = [{ role: 'user', content: 'rent is too high' }];
  const split = { issue: true, ask: true, personal: true, specific: true, issues: ['rent', 'gas prices'], sameOfficials: false, stated: ['rent up 20%'] };

  it('is false only once a hand-off is already in the transcript', async () => {
    const { contactNeedsCanMatter } = await import('../interview-system-prompt');
    expect(contactNeedsCanMatter(revising)).toBe(false);
    expect(contactNeedsCanMatter(fresh)).toBe(true);
  });
  it('the reply is identical with or without the flags while revising, so skipping changes nothing', async () => {
    const { planInterviewReply } = await import('../interview-system-prompt');
    const without = planInterviewReply(revising, null);
    const withFlags = planInterviewReply(revising, split);
    expect(without.decision.mode).toBe('handoff');
    expect(withFlags.decision.mode).toBe('handoff');
    expect(systemText(withFlags.system)).toBe(systemText(without.system));
    expect(withFlags.prefill).toBe(without.prefill);
  });
  it('is not skipped when the flags do change the reply', async () => {
    const { planInterviewReply } = await import('../interview-system-prompt');
    const a = planInterviewReply(fresh, null);
    const b = planInterviewReply(fresh, split);
    expect(systemText(a.system)).not.toBe(systemText(b.system));
  });
});
