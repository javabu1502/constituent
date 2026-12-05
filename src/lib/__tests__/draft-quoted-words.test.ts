/**
 * A person quotes someone ("not covered under the policy") and the model copies the quote marks into its JSON
 * without escaping them. The reply used to fail JSON.parse on all three attempts and the person got a 502.
 * The fixture is the real raw reply from a live run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let replies: string[] = [];
let calls = 0;
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (_s: string, _u: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'NO';
      calls++;
      return replies[Math.min(calls - 1, replies.length - 1)];
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';
import { extractJSON } from '@/lib/claude';
import { repairInnerQuotes } from '@/lib/json-repair';

const REAL: string = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/quoted-draft-reply.json'), 'utf8'));

const campaign = { headline: 'Flood insurance denials should come with a reason', description: 'Ask Congress to pass H.R. 3811, which requires the National Flood Insurance Program to give a policyholder the specific written reason for a claim denial within 30 days.', direction: 'support', message_template: '1. H.R. 3811 requires a specific written reason for every flood claim denial within 30 days.\n2. A policyholder has one year to appeal a denial.', ask: 'Vote yes on H.R. 3811.', is_official: false, bill_ref: 'H.R. 3811', bill_title: null, stage_goal: null, bill_level: 'federal' };
const turns = [
  ['What happened?', 'Our basement flooded in the January 2025 storm. We have paid for flood insurance since 2011, $1,140 a year. The claim was for $38,000 and they denied it twice.'],
  ['What did the denial say?', 'Both letters said the damage was "not covered under the policy" and that was it. No page number, no reason.'],
];
async function run() {
  const interview = turns.flatMap(([q, a]) => [{ role: 'assistant' as const, content: q }, { role: 'user' as const, content: a }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: turns.map((t) => t[1]).join('\n\n'), interview, city: 'Carson City' } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as { body?: string; subject?: string } };
}

describe('the saved live reply', () => {
  it('fails strict JSON.parse (the cause) and is recovered with the quoted words intact', () => {
    const stripped = REAL.replace(/^```json\s*/, '').replace(/\s*```$/, '');
    expect(() => JSON.parse(stripped)).toThrow();
    const o = extractJSON(REAL) as { body: string; subject: string; jurisdiction: { federal: number }; federal_chamber: string };
    expect(o.body).toContain('said the damage was "not covered under the policy" and that was it.');
    expect(o.body.startsWith('I support H.R. 3811.')).toBe(true);
    expect(o.subject).toMatch(/^Flood claim denied twice/);
    expect(o.federal_chamber).toBe('both');
    expect(o.jurisdiction.federal).toBe(2);
  });
});

describe('extractJSON recovery', () => {
  it('quotes in the subject', () => {
    const o = extractJSON('{"body": "Plain body.", "subject": "They called it "unavoidable", I call it neglect", "ask": "Vote yes."}') as Record<string, string>;
    expect(o.subject).toBe('They called it "unavoidable", I call it neglect');
    expect(o.ask).toBe('Vote yes.');
  });
  it('several quoted phrases in one body, one followed by a comma and a quote', () => {
    const o = extractJSON('{"body": "He said "no", "maybe", and "later" in one call.", "subject": "S"}') as Record<string, string>;
    expect(o.body).toBe('He said "no", "maybe", and "later" in one call.');
    expect(o.subject).toBe('S');
  });
  it('trailing prose after the JSON', () => {
    const o = extractJSON('Here you go:\n{"body": "It was "not covered" they said.", "subject": "S"}\n\nLet me know if you want changes {or "not"}.') as Record<string, string>;
    expect(o.body).toBe('It was "not covered" they said.');
    expect(o.subject).toBe('S');
  });
  it('a raw line break inside a string', () => {
    const o = extractJSON('{"body": "Line one "quoted".\nLine two.", "subject": "S"}') as Record<string, string>;
    expect(o.body).toBe('Line one "quoted".\nLine two.');
  });
  it('valid JSON is untouched', () => {
    expect(extractJSON('{"body": "a \\"b\\" c", "n": {"x": 1}}')).toEqual({ body: 'a "b" c', n: { x: 1 } });
  });
  it('a truly broken reply still fails', () => {
    expect(extractJSON('{"body": "never closed, "subject": ')).toBeNull();
    expect(extractJSON('I cannot help with that.')).toBeNull();
    expect(extractJSON('{"body": "x" "subject": "y"}')).toBeNull();
    expect(repairInnerQuotes('{"body": "unterminated')).toBeNull();
  });
});

describe('draftCoreMessage with a quoted phrase', () => {
  beforeEach(() => { calls = 0; });
  it('drafts (the reply parses on the first attempt) and keeps the person\'s quoted words', async () => {
    replies = [REAL];
    const { status, json } = await run();
    expect(status).toBe(200);
    expect(json.body).toContain('"not covered under the policy"');
  });
  it('a reply that cannot be recovered still ends in the same 502', async () => {
    replies = ['{"body": "never closed, "subject": '];
    const { status } = await run();
    expect(status).toBe(502);
    expect(calls).toBe(3);
  });
});

describe('the judges read a verdict whose reason quotes the person', () => {
  it('campaign judge', async () => {
    const { parseCampaignVerdict } = await import('@/lib/campaign-interview-prompt');
    const v = parseCampaignVerdict('{"enough": true, "next": null, "missing": null, "why": "They quoted "not covered under the policy" as the stake.", "view": "support", "accusation": true, "quote": "the agent said "we denied it" to my face"}');
    expect(v?.enough).toBe(true);
    expect(v?.why).toContain('"not covered under the policy"');
    expect(v?.accusationQuote).toBe('the agent said "we denied it" to my face');
    expect(parseCampaignVerdict('{"enough": true, "why": "cut off "here')).toBeNull();
  });
  it('guide judge', async () => {
    const { parseVerdict } = await import('@/lib/guide-engine/judge');
    const def = { pieces: [{ id: 'detail' }] } as never;
    expect(parseVerdict('{"enough": false, "missing": "detail", "about": "the "vans"", "why": "They said "no" twice."}', def)).toEqual({ enough: false, missing: 'detail', about: 'the "vans"', why: 'They said "no" twice.' });
    expect(parseVerdict('{"enough": false, "missing": "detail", "why": "cut "off', def)).toBeNull();
  });
});
