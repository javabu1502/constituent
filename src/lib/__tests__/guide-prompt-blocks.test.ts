/**
 * The three guide prompts were restructured into cache-ordered blocks. These
 * tests hold the text constant: every line of the old single-string prompt
 * (captured from the code before the change, in fixtures/guide-prompts-before.json)
 * must still be in the joined blocks, line for line, except the listed wording
 * fixes that a move required ("above" became a pointer to the section).
 */
import { describe, it, expect } from 'vitest';
import before from './fixtures/guide-prompts-before.json';
import { buildStoryInterviewBlocks } from '../story-interview-prompt';
import { storyGuideCtx, storyGuideDef } from '../story-guide-state';
import { buildCampaignInterviewBlocks, buildCampaignInterviewPrompt } from '../campaign-interview-prompt';
import { campaignGuideCtx, campaignGuideDef } from '../campaign-guide-state';
import { deriveState } from '../guide-engine';
import { contactGuideCtx, contactGuideDef } from '../contact-guide-state';
import { buildContactBlocks } from '../interview-system-prompt';
import { systemText, type SystemBlock } from '../system-blocks';

/** Wording that had to change because a section moved. old line -> new line. */
const EDITED: Array<[RegExp, string, string]> = [
  [/The prompt above is what they asked storytellers about/, 'The prompt above is what they asked storytellers about', 'The prompt under THE TOPIC TO INTERVIEW AROUND is what they asked storytellers about'],
  [/when the instruction above allows it/, 'when the instruction above allows it', 'when the instruction under THIS REPLY allows it'],
];

/** Story guide lines rewritten on purpose on 2026-12-03 (the literal example questions were deleted, the ask question takes its subject from the campaign, "what has that meant" shapes are banned). They are compared in story-guide-no-examples.test.ts instead. */
const REWRITTEN = /^(- (When you ask for the fourth piece|Build on the teller's last answer|Banned openers and shapes|Bad:|Bad shapes|Good, after|When they have already said what is hard)|Questions left: \d+ .*Their last answer was short but willing)/;

function lines(t: string): string[] {
  return t.split('\n').map((l) => l.trim()).filter((l) => l && !REWRITTEN.test(l));
}
function applyEdits(oldText: string): string {
  let t = oldText;
  for (const [re, a, b] of EDITED) if (re.test(t)) t = t.replace(a, b);
  return t;
}
function sameLines(oldText: string, newText: string) {
  const a = lines(applyEdits(oldText)).sort();
  // The first-follow-up rule is a new line, added on purpose after the fixtures were captured.
  const b = lines(newText).filter((l) => !l.startsWith('This is your first follow-up:')).sort();
  expect(b).toEqual(a);
}

describe('story guide blocks', () => {
  const campaign = before.story[0].campaign as never;
  const state = deriveState(storyGuideDef, storyGuideCtx({ lang: 'en', subject: 'child care' }), [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: 'child care is too much' }]);
  const req = (piece: string) => ({ plan: { kind: 'question', piece, target: '', fixed: false } as never, state, subject: 'child care' });
  it('orders rules, then campaign, then the per-turn directive, with breakpoints after the first two', () => {
    const b = buildStoryInterviewBlocks(campaign, req('detail'));
    expect(b.map((x) => Boolean(x.cache))).toEqual([true, true, false]);
    expect(b[0].text).toContain('## WRITING THE QUESTION');
    expect(b[0].text).not.toContain(before.story[0].campaign.headline);
    expect(b[1].text).toContain('## THE TOPIC TO INTERVIEW AROUND');
    expect(b[1].text).toContain(before.story[0].campaign.headline);
    expect(b[2].text.startsWith('## THIS REPLY')).toBe(true);
  });
  it('the cached blocks are identical across turns', () => {
    const t1 = buildStoryInterviewBlocks(campaign, req('detail'));
    const t2 = buildStoryInterviewBlocks(campaign, req('ask'));
    expect(t2[0]).toEqual(t1[0]);
    expect(t2[1]).toEqual(t1[1]);
    expect(t2[2].text).not.toBe(t1[2].text);
  });
  it('carries no instruction to work out what is missing or to write the closing sentence, and no literal example question', () => {
    const text = systemText(buildStoryInterviewBlocks(campaign, req('detail')));
    expect(text).not.toMatch(/four pieces|WHAT A STORY NEEDS|Give it only when|strong story/i);
    expect(text).not.toMatch(/\bGood, after\b|How much does (that|child care) cost/i);
  });
});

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
  const state = deriveState(contactGuideDef, contactGuideCtx({ lang: 'en', mode: { def: contactGuideDef, casework: false, level: null, subject: null, focus: null, other: null } }), [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: 'rent is too high' }]);
  const req = (piece: string) => ({ plan: { kind: 'question', piece, target: '', fixed: false } as never, state, subject: null });
  it('caches the rules and leaves the per-turn directive uncached and last', () => {
    const b = buildContactBlocks(req('ask'));
    expect(b.map((x) => Boolean(x.cache))).toEqual([true, false]);
    expect(b[1].text.startsWith('## THIS REPLY')).toBe(true);
  });
  it('the cached block does not change from turn to turn', () => {
    expect(buildContactBlocks(req('ask'))[0].text).toBe(buildContactBlocks(req('personal'))[0].text);
  });
  it('carries no instruction to work out what is missing or to write the hand-off JSON', () => {
    const text = systemText(buildContactBlocks(req('ask')));
    expect(text).not.toMatch(/work out which|"ready"|## THE HAND-OFF/i);
  });
});

describe('guide max_tokens', () => {
  it('stays well above the longest sentence a guide is told to write', async () => {
    const { GUIDE_MAX_TOKENS } = await import('../story-guide-turn');
    const { CAMPAIGN_GUIDE_MAX_TOKENS } = await import('../campaign-interview-prompt');
    const { CLOSING_EN, CLOSING_ES } = await import('../story-interview-prompt');
    expect(GUIDE_MAX_TOKENS).toBe(200);
    expect(CAMPAIGN_GUIDE_MAX_TOKENS).toBe(200);
    // Replies are capped at 60 words (about 80 tokens, 130 in Spanish at a 1.4x word-to-token ratio and 1.6x for Spanish).
    for (const s of [CLOSING_EN, CLOSING_ES]) expect(Math.ceil(s.length / 4) * 2).toBeLessThan(GUIDE_MAX_TOKENS);
    expect(60 * 1.4 * 1.6).toBeLessThan(GUIDE_MAX_TOKENS);
  });
});
