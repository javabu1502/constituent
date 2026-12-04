import { describe, it, expect, vi } from 'vitest';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

import {
  openingQuestion,
  normalizeOpeningQuestion,
  shortBillRef,
  guideSubject,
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

const TITLE = 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)';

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
