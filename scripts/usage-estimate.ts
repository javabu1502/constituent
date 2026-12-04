/**
 * Expected Claude cost of ONE typical conversation for each interview guide,
 * before and after prompt caching. No arguments, no live calls.
 *
 *   npx tsx scripts/usage-estimate.ts
 *
 * Sizes come from the real prompt builders (characters / 4, which ran about 6%
 * high against the token counter on 2026-12-03: 3,357 estimated vs 3,160
 * measured for the story guide's cached prefix). Conversation shape comes from
 * the inventory in the PR: turn counts from the guides' own budgets, short
 * answers (about 40 tokens), one-question replies (about 40 tokens).
 *
 * Prices and multipliers: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
 * (5-minute write 1.25x input, read 0.1x, 0.05x on Sonnet 5.5). Cache lifetime
 * is 5 minutes, refreshed on each hit, so within one conversation every call
 * after the first reads. The estimate assumes NO sharing between conversations
 * (the first call of every conversation pays the write), which is the
 * pessimistic case for low traffic; at higher traffic the write is shared and
 * the "after" figures drop further.
 */
import { buildStoryInterviewBlocks } from '../src/lib/story-interview-prompt';
import { buildCampaignInterviewBlocks } from '../src/lib/campaign-interview-prompt';
import { campaignGuideCtx, campaignGuideDef } from '../src/lib/campaign-guide-state';
import { deriveState } from '../src/lib/guide-engine';
import { buildContactBlocks } from '../src/lib/interview-system-prompt';
import { contactGuideCtx, contactGuideDef } from '../src/lib/contact-guide-state';
import { storyGuideCtx, storyGuideDef } from '../src/lib/story-guide-state';
import { estimateTokens, minCacheableTokens, toApiSystem, type SystemBlock } from '../src/lib/system-blocks';
import { CACHE_WRITE_MULTIPLE, priceFor } from '../src/lib/usage-log';

const USER_MSG_TOKENS = 40;
const REPLY_TOKENS = 40;

interface Call {
  system: SystemBlock[] | string;
  /** Messages sent with this call (tokens). */
  messageTokens: number;
  outputTokens: number;
}

interface Scenario {
  name: string;
  /** Model the guide runs on today. */
  model: string;
  calls: Call[];
}

const storyCampaign = {
  headline: 'Child care costs are crushing families',
  description: 'We are collecting stories about what child care costs do to working families in Nevada.',
  story_prompt: 'Tell us how the cost of child care has affected your work or your family.',
  usage_statement: 'Stories may be shared with legislators, with your permission.',
  language: 'en' as const,
};
const campCampaign = {
  id: '1',
  headline: 'Free school breakfast',
  description: 'Support free breakfast in every school.',
  is_official: false,
  topic: 'free school breakfast',
  bill_ref: 'HB 12',
  direction: 'support',
  language: 'en',
} as never;

// The small helper prompts (the YES/NO ask check and the contact needs check), by size.

function conversation(turns: number, build: (turn: number) => SystemBlock[], helper?: { system: string; outputTokens: number }): Call[] {
  const calls: Call[] = [];
  for (let t = 1; t <= turns; t++) {
    const messageTokens = t * USER_MSG_TOKENS + (t - 1) * REPLY_TOKENS;
    if (helper) calls.push({ system: helper.system, messageTokens: t * USER_MSG_TOKENS, outputTokens: helper.outputTokens });
    calls.push({ system: build(t), messageTokens, outputTokens: REPLY_TOKENS });
  }
  return calls;
}

const msgs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: 'a short answer about the cost of care for my family' }));

const scenarios: Scenario[] = [
  {
    // The engine decides every turn in code: one wording call per turn, plus the sufficiency judge once they have answered.
    name: 'Story guide (6 turns, wording call only)',
    model: 'claude-haiku-4-5-20251001',
    calls: conversation(6, (t) => {
      const messages = [{ role: 'assistant', content: 'Hi.' }, ...msgs(2 * t - 1)] as never;
      const state = deriveState(storyGuideDef, storyGuideCtx({ lang: 'en', subject: 'child care' }), messages);
      return buildStoryInterviewBlocks(storyCampaign, { plan: { kind: 'question', piece: 'detail', target: 'self', fixed: false }, state, subject: 'child care' });
    }),
  },
  {
    // 3 follow-ups; the engine decides every turn in code, so there is no needs check.
    name: 'Campaign letter guide (3 turns, wording call only)',
    model: 'claude-haiku-4-5-20251001',
    calls: conversation(3, (t) => {
      const messages = [{ role: 'assistant', content: 'Hi.' }, ...msgs(2 * t - 1)] as never;
      const state = deriveState(campaignGuideDef, campaignGuideCtx({ lang: 'en', subject: 'school breakfast', flags: { positionOpen: false, openingQuestion: false } }), messages);
      return buildCampaignInterviewBlocks(campCampaign, null, { plan: { kind: 'question', piece: 'detail', target: 'self', fixed: false }, state });
    }),
  },
  {
    // The engine decides every turn in code: one wording call per turn, plus the sufficiency judge once they have answered.
    name: 'Contact guide (3 turns, wording call only)',
    model: 'claude-haiku-4-5-20251001',
    calls: conversation(3, (t) => {
      const messages = [{ role: 'assistant', content: 'Hi.' }, ...msgs(2 * t - 1)] as never;
      const state = deriveState(contactGuideDef, contactGuideCtx({ lang: 'en', mode: { def: contactGuideDef, casework: false, level: null, subject: null, focus: null, other: null } }), messages);
      return buildContactBlocks({ plan: { kind: 'question', piece: 'personal', target: '', fixed: false }, state, subject: null });
    }),
  },
];

function cost(model: string, calls: Call[], cached: boolean): { usd: number; note: string } {
  const p = priceFor(model);
  if (!p) return { usd: NaN, note: 'no price' };
  let usd = 0;
  let wrote = false;
  let note = cached ? 'below minimum, nothing cached' : '';
  for (const c of calls) {
    const blocks = typeof c.system === 'string' ? null : c.system;
    const sysTokens = blocks
      ? blocks.reduce((n, b, i) => n + estimateTokens((i ? '\n\n' : '') + b.text), 0)
      : estimateTokens(c.system as string);
    let cachedPrefix = 0;
    if (cached && blocks) {
      const api = toApiSystem(blocks, model);
      if (Array.isArray(api)) {
        let acc = 0;
        for (const b of api) {
          acc += estimateTokens(b.text);
          if (b.cache_control) cachedPrefix = acc;
        }
      }
    }
    const input = sysTokens + c.messageTokens;
    const uncached = input - cachedPrefix;
    let micro = uncached * p.input + c.outputTokens * p.output;
    if (cachedPrefix) {
      micro += wrote ? cachedPrefix * p.input * p.readMultiple : cachedPrefix * p.input * CACHE_WRITE_MULTIPLE;
      if (!wrote) note = `${cachedPrefix} tokens cached`;
      wrote = true;
    }
    usd += micro / 1e6;
  }
  return { usd, note };
}

const fmt = (n: number) => (Number.isNaN(n) ? 'n/a' : `$${n.toFixed(5)}`);
const rows: string[][] = [['Interview', 'Model', 'Min', 'Before', 'After', 'Saved', 'Cached prefix']];
for (const s of scenarios) {
  for (const model of [s.model, 'claude-haiku-5-5', 'claude-sonnet-4-6']) {
    const before = cost(model, s.calls, false).usd;
    const after = cost(model, s.calls, true);
    rows.push([
      s.name.split(' (')[0],
      model.replace('-20251001', '') + (model === s.model ? ' (today)' : ''),
      String(minCacheableTokens(model)),
      fmt(before),
      fmt(after.usd),
      before ? `${(((before - after.usd) / before) * 100).toFixed(0)}%` : '-',
      after.note,
    ]);
  }
}
const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i])).join('  '));
console.log('\nBefore = every input token at the base price. After = prompt caching as shipped (breakpoints after the rules and the campaign, none on the per-turn directive).');
console.log('Conversation-level caching is not possible: the per-turn directive is in `system`, which renders before the messages.');
