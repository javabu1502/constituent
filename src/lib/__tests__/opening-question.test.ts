import { describe, it, expect, vi } from 'vitest';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

import {
  openingQuestion,
  normalizeOpeningQuestion,
  shortBillRef,
  guideSubject,
  titleGuards,
  OPENING_QUESTION_MAX,
} from '../opening-question';
import { createCampaignSchema, updateCampaignSchema } from '../schemas';
import { participateCopy } from '../copy/participate';
import {
  buildTopicPrompt,
  TOPIC_SYSTEM_PROMPT,
  generateCampaignTopic,
  getCampaignTopicWithParent,
  type CampaignTopicInput,
} from '../campaign-topic';
import {
  campaignGuideDecision,
  campaignGuideFixedHandoff,
  campaignGuideFallbackQuestion,
  campaignGuideServerReply,
  buildCampaignInterviewPrompt,
  campaignGuideProgress,
} from '../campaign-interview-prompt';
import { guardedGuideReply } from '../campaign-guide-reply';
import {
  campaignQuestionKind,
  campaignPieces,
  nextQuestion,
  handoffDue,
  canDraftFromGuide,
  GUIDE_HANDOFF_WORDS,
} from '../campaign-guide-state';

const TITLE = 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)';
const AB1 = { bill_ref: 'AB1', bill_title: TITLE };

// ---- 1. storage and validation ----
describe('openingQuestion accessor', () => {
  it('reads story_prompt for a letter campaign only', () => {
    expect(openingQuestion({ campaign_type: 'advocacy', story_prompt: '  How would AB 1 affect you?  ' })).toBe('How would AB 1 affect you?');
    expect(openingQuestion({ campaign_type: 'advocacy', story_prompt: null })).toBeNull();
    expect(openingQuestion({ campaign_type: 'advocacy', story_prompt: '   ' })).toBeNull();
  });
  it('never mistakes a story campaign (or a campaign of actions) for a letter with a question', () => {
    expect(openingQuestion({ campaign_type: 'storytelling', story_prompt: 'Tell us a story.' })).toBeNull();
    expect(openingQuestion({ campaign_type: 'topic', story_prompt: 'x?' })).toBeNull();
    expect(openingQuestion(null)).toBeNull();
  });
});

describe('normalizeOpeningQuestion and the schemas', () => {
  it('trims and adds a question mark', () => {
    expect(normalizeOpeningQuestion('  What do you see at the clinic  ')).toBe('What do you see at the clinic?');
    expect(normalizeOpeningQuestion('What do you see.')).toBe('What do you see?');
    expect(normalizeOpeningQuestion('¿Qué ve usted?')).toBe('¿Qué ve usted?');
    expect(normalizeOpeningQuestion('   ')).toBeNull();
  });
  const body = { campaign_type: 'advocacy', headline: 'Fund the clinic', description: 'Keep the clinic open for everyone.', issue_area: 'Health', target_level: 'state', direction: 'support' };
  it('accepts it on create and edit, normalised', () => {
    const c = createCampaignSchema.safeParse({ ...body, opening_question: ' How has the clinic helped you ' });
    expect(c.success && c.data.opening_question).toBe('How has the clinic helped you?');
    const u = updateCampaignSchema.safeParse({ opening_question: 'What happened at the clinic' });
    expect(u.success && u.data.opening_question).toBe('What happened at the clinic?');
    expect(updateCampaignSchema.safeParse({ opening_question: null }).success).toBe(true);
    const blank = updateCampaignSchema.safeParse({ opening_question: '  ' });
    expect(blank.success && blank.data.opening_question).toBeNull();
  });
  it('rejects line breaks and anything over 240 characters', () => {
    expect(createCampaignSchema.safeParse({ ...body, opening_question: 'One?\nTwo?' }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...body, opening_question: 'x'.repeat(OPENING_QUESTION_MAX + 1) }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...body, opening_question: 'x'.repeat(OPENING_QUESTION_MAX) }).success).toBe(false); // the added mark makes 241
    expect(createCampaignSchema.safeParse({ ...body, opening_question: 'x'.repeat(OPENING_QUESTION_MAX - 1) }).success).toBe(true);
  });
  it('is refused on a campaign made of actions', () => {
    expect(createCampaignSchema.safeParse({ campaign_type: 'topic', headline: 'Corrections reform', description: 'A campaign of actions.', opening_question: 'Why?' }).success).toBe(false);
  });
});

// ---- 2. greeting ----
describe('guideGreeting order', () => {
  const en = participateCopy('en').guideGreeting;
  const es = participateCopy('es').guideGreeting;
  const tail = 'Where you live, what you have seen, what it would change.';
  it('a. the organization question, without the tail', () => {
    const g = en('free school breakfast', { openingQuestion: 'How has the clinic helped your family?', billRef: 'AB1' });
    expect(g).toContain('To start: How has the clinic helped your family?');
    expect(g).not.toContain(tail);
    expect(g).not.toContain('free school breakfast');
    expect(es(null, { openingQuestion: '¿Qué ha cambiado en su escuela?' })).toContain('Para empezar: ¿Qué ha cambiado en su escuela?');
    expect(es(null, { openingQuestion: '¿Qué ha cambiado en su escuela?' })).not.toContain('Dónde vive');
  });
  it('b. the topic phrase', () => {
    expect(en('free school breakfast', { billRef: 'AB1' })).toContain('To start: when it comes to free school breakfast, how does it affect you or people you know? ' + tail);
    expect(es('el desayuno escolar gratuito')).toContain('en cuanto al desayuno escolar gratuito');
  });
  it('c. the short bill reference, never the title or a BDR number', () => {
    const g = en(null, { billRef: `AB1 ${TITLE}`.slice(0, 3) });
    expect(g).toContain('To start: how would AB 1 affect you or people you know? ' + tail);
    expect(en(null, { billRef: 'AB1 (BDR 43-156)' })).toContain('how would AB 1 affect');
    expect(en(null, { billRef: 'H.R. 2184' })).toContain('how would H.R. 2184 affect');
    expect(es(null, { billRef: 'AB1' })).toContain('Para empezar: ¿cómo le afectaría AB 1 a usted o a personas que conoce? Dónde vive, qué ha visto, qué cambiaría.');
    expect(en(null, { billRef: TITLE })).not.toMatch(/Revises|BDR/);
  });
  it('d. the generic sentence', () => {
    expect(en(null, {})).toContain('To start: how does this issue affect you or people you know? ' + tail);
    expect(es(undefined)).toContain('¿cómo le afecta este tema a usted o a personas que conoce?');
    expect(en(null, { billRef: TITLE })).toContain('how does this issue');
  });
  it('has no em dash and no stance', () => {
    for (const g of [en(null, { billRef: 'AB1' }), es(null, { billRef: 'AB1' })]) expect(g).not.toMatch(/—|should|debe/);
  });
});

describe('shortBillRef and guideSubject', () => {
  it('normalises, and drops parentheses', () => {
    expect(shortBillRef('AB1')).toBe('AB 1');
    expect(shortBillRef('SB 407 (BDR 12-3)')).toBe('SB 407');
    expect(shortBillRef('H.R.2184')).toBe('H.R. 2184');
    expect(shortBillRef('H.R. 2184')).toBe('H.R. 2184');
    expect(shortBillRef(null)).toBeNull();
    expect(shortBillRef(TITLE)).toBeNull();
  });
  it('names the subject by topic, else the short reference', () => {
    expect(guideSubject({ topic: 'free school breakfast', billRef: 'AB1' })).toBe('free school breakfast');
    expect(guideSubject({ billRef: 'AB1' })).toBe('AB 1');
    expect(guideSubject({})).toBeNull();
  });
});

// ---- 4. topic ----
describe('topic phrase for a procedural title', () => {
  const input: CampaignTopicInput = { id: 'ab1', headline: 'AB1', description: 'A bill about corrections.', bill_title: TITLE, language: 'en' };
  it('asks for a plain phrase even for a procedural title, and leaves the BDR out', () => {
    expect(TOPIC_SYSTEM_PROMPT).toContain('Department of Corrections vehicles');
    expect(TOPIC_SYSTEM_PROMPT).toMatch(/procedural or administrative/);
    const prompt = buildTopicPrompt(input);
    expect(prompt).toContain('certain vehicles used by the Department of Corrections');
    expect(prompt).not.toContain('BDR');
  });
  it('returns the phrase from a mocked model', async () => {
    const call = vi.fn().mockResolvedValue('{"topic":"Department of Corrections vehicles"}');
    expect(await generateCampaignTopic(input, call)).toBe('Department of Corrections vehicles');
    expect(call.mock.calls[0][1]).toContain('Bill title:');
  });
  it('a child action falls back to its parent campaign topic when its own is null', async () => {
    const get = vi.fn(async (c: CampaignTopicInput) => (c.id === 'parent' ? 'Department of Corrections vehicles' : null));
    const parent = { id: 'parent', headline: 'Corrections vehicles', description: 'x' };
    expect(await getCampaignTopicWithParent({ id: 'child', headline: 'Write to the committee', parentHeadline: 'Corrections vehicles' }, parent, get)).toBe('Department of Corrections vehicles');
    expect(await getCampaignTopicWithParent({ id: 'child', headline: 'x' }, null, get)).toBeNull();
    const own = vi.fn(async () => 'its own phrase');
    expect(await getCampaignTopicWithParent({ id: 'child', headline: 'x' }, parent, own)).toBe('its own phrase');
    expect(own).toHaveBeenCalledTimes(1);
  });
});

// ---- 3, 5. the screenshot transcript ----
const GREETING = participateCopy('en').guideGreeting(null, { billRef: 'AB1' });
const SAID = [
  'I think we should pass this bill',
  'my father works at the department of corrections.',
  'they need new vehicles to be safe',
  'the trucks break down a lot',
  'it is dangerous for the staff and for the people they transport every single day',
];
// What the failing model said every time.
const BAD_LINES = [
  `What about ${TITLE} matters to you personally, or someone you know?`,
  `What would ${TITLE} change for your father or others who work there?`,
  `What would ${TITLE} change for you or people you know?`,
];

type Msg = { role: 'user' | 'assistant'; content: string };

/** One server turn as the route runs it, with the model mocked and the needs check returning null. */
async function turn(messages: Msg[], modelLines: string[]): Promise<{ reply: string; handoff: boolean; modelCalls: number }> {
  const campaign = { is_official: false, campaign_type: 'advocacy', ...AB1 };
  const fixed = campaignGuideServerReply(campaign, null, messages);
  if (fixed) return { reply: fixed, handoff: true, modelCalls: 0 };
  const decision = campaignGuideDecision(campaign, null, messages, null);
  if (decision.handoff) return { reply: campaignGuideFixedHandoff('en'), handoff: true, modelCalls: 0 };
  let calls = 0;
  const reply = await guardedGuideReply({
    handoffAllowed: false,
    earlier: messages.filter((m) => m.role === 'assistant').map((m) => m.content),
    subject: guideSubject({ billRef: AB1.bill_ref }) || 'this',
    language: 'en',
    next: decision.next,
    ownTurns: messages.filter((m) => m.role === 'user').map((m) => m.content),
    forbidden: titleGuards(TITLE),
    call: async () => modelLines[Math.min(calls++, modelLines.length - 1)],
  });
  return { reply, handoff: false, modelCalls: calls };
}

describe('the screenshot transcript, model failing every time', () => {
  it('asks a connection question naming AB 1, then concrete prompts, and hands off only when the rule is met', async () => {
    const msgs: Msg[] = [{ role: 'assistant', content: GREETING }];
    const lines: string[] = [];
    for (let i = 0; i < SAID.length; i++) {
      msgs.push({ role: 'user', content: SAID[i] });
      const t = await turn(msgs, [BAD_LINES[Math.min(i, 2)]]);
      lines.push(t.reply);
      msgs.push({ role: 'assistant', content: t.reply });
      if (t.handoff) break;
    }
    expect(lines[0]).toBe('How are you, or someone you know, connected to AB 1?');
    // 2: about his work, a detail, not a change question, no title.
    expect(lines[1]).toBe('What has your father told you about how things are for them day to day?');
    expect(campaignQuestionKind(lines[1])).toEqual({ piece: 'detail', target: 'father' });
    // 3: they already said what is needed, so what is it like today: a different target.
    expect(lines[2]).toBe('What is it like for your father right now, with things as they are today?');
    expect(campaignQuestionKind(lines[2])).toEqual({ piece: 'detail', target: 'current' });
    // 4: still under 40 words, so what officials should know.
    expect(lines[3]).toBe('What would you want your officials to know about AB 1?');
    // 5: pieces closed and nothing left to ask: hand-off.
    expect(lines[4]).toBe(campaignGuideFixedHandoff('en'));
    expect(lines.slice(0, 4).every((l) => !CAMPAIGN_HANDOFF.test(l))).toBe(true);
    for (const l of [GREETING, ...lines]) expect(l).not.toMatch(/Revises provisions|BDR|Department of Corrections\. /);
    // no two guide questions share a piece and target
    const kinds = lines.slice(0, 4).map((l) => JSON.stringify(campaignQuestionKind(l)));
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('uses the model line when it is a good one, and rejects each bad one', async () => {
    const msgs: Msg[] = [{ role: 'assistant', content: GREETING }, { role: 'user', content: SAID[0] }];
    const good = 'How are you or someone you know connected to the prison system?';
    expect((await turn(msgs, [good])).reply).toBe(good);
    for (const bad of BAD_LINES) {
      const out = await turn(msgs, [bad]);
      expect(out.reply).not.toContain('Revises');
      expect(out.modelCalls).toBe(2);
    }
  });

  it('never asks the same intent twice even when the model keeps repeating it', async () => {
    const q1 = 'How are you, or someone you know, connected to AB 1?';
    const msgs: Msg[] = [
      { role: 'assistant', content: GREETING }, { role: 'user', content: SAID[0] },
      { role: 'assistant', content: q1 }, { role: 'user', content: SAID[1] },
    ];
    // The model asks the connection question again.
    const out = await turn(msgs, ['How is AB 1 connected to your life or someone you know?']);
    expect(campaignQuestionKind(out.reply)?.piece).toBe('detail');
  });

  it('the fallback line names the subject: topic, else short reference, else this', () => {
    expect(campaignGuideFallbackQuestion('free school breakfast', 'en')).toBe('What would free school breakfast change for you or someone you know?');
    expect(campaignGuideFallbackQuestion('AB 1', 'en')).toBe('What would AB 1 change for you or someone you know?');
    expect(campaignGuideFallbackQuestion('this', 'en')).toBe('What would this change for you or someone you know?');
    expect(campaignGuideFallbackQuestion('AB 1', 'es')).toContain('¿Qué cambiaría AB 1');
  });

  it('the guide prompt never carries the long title', () => {
    const p = buildCampaignInterviewPrompt({ headline: 'AB1', description: 'A bill about prison vehicles.', is_official: false, direction: 'support', ...AB1 }, null, [{ role: 'user', content: SAID[0] }]);
    expect(p).not.toMatch(/Revises provisions|BDR/);
    expect(p).toContain('AB 1');
  });
});

const CAMPAIGN_HANDOFF = /Draft my letter/;

// ---- the hand-off rule ----
const Q = {
  connection: 'How are you, or someone you know, connected to AB 1?',
  detail: 'What has your father told you about how things are for them day to day?',
  change: 'What would AB 1 change for your father or the people around them?',
  detail2: 'What is it like for your father right now, with things as they are today?',
  ask: 'What would you want your officials to know about AB 1?',
};
const LONG_ANSWER = 'My father drives inmates to court and to the hospital in old vans that break down, and he has told me twice that the brakes failed on the highway outside Carson City last winter.';
function transcript(...pairs: Array<[string, string]>): Msg[] {
  const out: Msg[] = [{ role: 'assistant', content: GREETING }, { role: 'user', content: SAID[0] }];
  for (const [q, a] of pairs) out.push({ role: 'assistant', content: q }, { role: 'user', content: a });
  return out;
}

describe('hand-off rule over piece states', () => {
  const ASK_OPEN = true;
  const cases: Array<{ name: string; msgs: Msg[]; official?: boolean; next: string | null; handoff: boolean }> = [
    { name: 'a bare position', msgs: transcript(), next: 'connection', handoff: false },
    { name: 'connection answered', msgs: transcript([Q.connection, 'my father works there']), next: 'detail', handoff: false },
    { name: 'connection and detail, change not volunteered', msgs: transcript([Q.connection, 'my father works there'], [Q.detail, 'he drives all day']), next: 'change', handoff: false },
    { name: 'detail volunteers the change', msgs: transcript([Q.connection, 'my father works there'], [Q.detail, 'they need new vehicles to be safe']), next: 'detail', handoff: false },
    { name: 'pieces closed, thin', msgs: transcript([Q.connection, 'my father works there'], [Q.detail, 'he drives all day'], [Q.change, 'safer trips']), next: 'detail', handoff: false },
    { name: 'pieces closed, thin, second detail answered', msgs: transcript([Q.connection, 'my father works there'], [Q.detail, 'he drives all day'], [Q.change, 'safer trips'], [Q.detail2, 'it is tiring']), next: 'ask', handoff: false },
    { name: 'pieces closed, 40 words', msgs: transcript([Q.connection, 'my father works there'], [Q.detail, LONG_ANSWER], [Q.change, 'new vans would mean he comes home safe']), next: null, handoff: true },
    { name: 'everything asked, still thin: nothing left to ask', msgs: transcript([Q.connection, 'my father works there'], [Q.detail, 'he drives all day'], [Q.change, 'safer trips'], [Q.detail2, 'it is tiring'], [Q.ask, 'that it matters']), next: null, handoff: true },
    { name: 'two declines in a row', msgs: transcript([Q.connection, 'rather not say'], [Q.detail, 'skip']), next: 'change', handoff: true },
    { name: 'open weigh-in still needs the ask', official: true, msgs: transcript([Q.connection, 'my father works there'], [Q.detail, LONG_ANSWER], [Q.change, 'new vans would mean he comes home safe']), next: 'ask', handoff: false },
  ];
  for (const c of cases) {
    it(c.name, () => {
      const campaign = { is_official: !!c.official, campaign_type: 'advocacy' };
      const p = campaignGuideProgress(c.msgs);
      const pieces = campaignPieces(c.msgs);
      expect(handoffDue(pieces, !!c.official, p)).toBe(c.handoff);
      const n = nextQuestion(pieces, !!c.official, p.words);
      expect(n?.piece ?? null).toBe(c.next);
      const d = campaignGuideDecision(campaign, c.official ? 'undecided' : null, c.msgs, null);
      expect(d.handoff).toBe(c.handoff);
    });
  }
  it('the budget is five questions', () => {
    const many = transcript([Q.connection, 'a b'], [Q.detail, 'c d'], [Q.change, 'e f'], [Q.detail2, 'g h'], [Q.ask, 'i j']);
    expect(campaignGuideServerReply({ is_official: false }, null, many)).toMatch(CAMPAIGN_HANDOFF);
  });
  it('a model check can only mark a piece volunteered, never reopen one', () => {
    const answered = transcript([Q.connection, 'my father works there']);
    const p = campaignPieces(answered, { experience: false, change: false, understand: false });
    expect(p.connection).toBe('asked_answered');
    expect(campaignPieces(transcript(), { experience: true }).connection).toBe('volunteered');
    expect(campaignPieces(transcript(), null).connection).toBe('not_asked');
  });
});

describe('the draft button agrees with the server', () => {
  it('is disabled while thin, and enabled once the guide hands off, a decline happens, the budget is spent, or 40 words are in', () => {
    const thin = transcript([Q.connection, 'my father works there'], [Q.detail, 'they need new vehicles to be safe']);
    expect(canDraftFromGuide(thin)).toBe(false);
    expect(canDraftFromGuide([...thin, { role: 'assistant', content: campaignGuideFixedHandoff('en') }])).toBe(true);
    expect(canDraftFromGuide(transcript([Q.connection, 'rather not say']))).toBe(true);
    expect(canDraftFromGuide(transcript([Q.connection, LONG_ANSWER]))).toBe(true);
    expect(canDraftFromGuide([...transcript([Q.connection, 'a b'], [Q.detail, 'c d'], [Q.change, 'e f'], [Q.detail2, 'g h'], [Q.ask, 'i j'])])).toBe(true);
  });
  it('whenever the server would hand off, the button is enabled once the hand-off line is shown', () => {
    const all: Msg[][] = [
      transcript(),
      transcript([Q.connection, 'rather not say'], [Q.detail, 'skip']),
      transcript([Q.connection, 'my father works there'], [Q.detail, LONG_ANSWER], [Q.change, 'new vans would mean he comes home safe']),
      transcript([Q.connection, 'a'], [Q.detail, 'b'], [Q.change, 'c'], [Q.detail2, 'd'], [Q.ask, 'e']),
      transcript([Q.connection, 'just write it']),
    ];
    for (const m of all) {
      const campaign = { is_official: false, campaign_type: 'advocacy' };
      const handoff = !!campaignGuideServerReply(campaign, null, m) || campaignGuideDecision(campaign, null, m, null).handoff;
      if (handoff) expect(canDraftFromGuide([...m, { role: 'assistant', content: campaignGuideFixedHandoff('en') }])).toBe(true);
      else expect(canDraftFromGuide(m)).toBe(m.filter((x) => x.role === 'user').map((x) => x.content).join(' ').split(/\s+/).length >= GUIDE_HANDOFF_WORDS);
    }
  });
});

describe('question kinds', () => {
  it('treats the screenshot questions as the intents they are', () => {
    expect(campaignQuestionKind(BAD_LINES[0])?.piece).toBe('connection');
    expect(campaignQuestionKind(BAD_LINES[1])?.piece).toBe('change');
    expect(campaignQuestionKind(BAD_LINES[2])?.piece).toBe('change');
    expect(campaignQuestionKind('What happens with the vehicles they have now?')).toEqual({ piece: 'detail', target: 'current' });
  });
});
