import { describe, it, expect, vi } from 'vitest';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));

import {
  validateTopic,
  generateCampaignTopic,
  campaignTopicKey,
  buildTopicPrompt,
  type CampaignTopicInput,
} from '../campaign-topic';
import { participateCopy } from '../copy/participate';
import { buildCampaignInterviewPrompt } from '../campaign-interview-prompt';
import { campaignGuideCtx, campaignGuideDef } from '../campaign-guide-state';
import { deriveState } from '../guide-engine';

const BASE: CampaignTopicInput = {
  id: 'c1',
  headline: 'Pass AB 156: Breakfast for Every Nevada Student',
  description: 'Free breakfast at school for every student.',
  issue_area: 'education',
  language: 'en',
};

describe('validateTopic', () => {
  it('accepts a plain noun phrase and strips quotes and trailing punctuation', () => {
    expect(validateTopic('free school breakfast')).toBe('free school breakfast');
    expect(validateTopic('"free school breakfast".')).toBe('free school breakfast');
    expect(validateTopic('el desayuno escolar gratuito')).toBe('el desayuno escolar gratuito');
  });
  it('rejects bad outputs', () => {
    for (const bad of [
      null, undefined, 42, '', 'breakfast', 'this issue', 'the issue of school meals', 'this bill about meals',
      '1234 5678', 'what is school breakfast?', 'free school\nbreakfast', 'protecting school breakfast for kids',
      'one two three four five six seven eight nine', 'school meals — all of them', 'x'.repeat(90) + ' y',
    ]) {
      expect(validateTopic(bad as unknown)).toBeNull();
    }
  });
  it('allows up to eight words', () => {
    expect(validateTopic('the Washoe County Library summer reading program')).toBe('the Washoe County Library summer reading program');
  });
  it('allows plural phrases and names ending in s', () => {
    expect(validateTopic('Medicaid home care hours')).toBe('Medicaid home care hours');
    expect(validateTopic('industrial zoning in the North Valleys')).toBe('industrial zoning in the North Valleys');
  });
  it('keeps child support, which contains a verb-like word', () => {
    expect(validateTopic('child support enforcement')).toBe('child support enforcement');
  });
});

describe('generateCampaignTopic', () => {
  it('returns the validated phrase from the model JSON', async () => {
    const call = vi.fn().mockResolvedValue('{"topic":"free school breakfast"}');
    expect(await generateCampaignTopic(BASE, call)).toBe('free school breakfast');
    expect(call).toHaveBeenCalledTimes(1);
  });
  it('returns null when the model returns null, invalid JSON or a bad phrase', async () => {
    expect(await generateCampaignTopic(BASE, async () => '{"topic":null}')).toBeNull();
    expect(await generateCampaignTopic(BASE, async () => 'sorry')).toBeNull();
    expect(await generateCampaignTopic(BASE, async () => '{"topic":"this issue"}')).toBeNull();
  });
  it('returns null on error', async () => {
    expect(await generateCampaignTopic(BASE, async () => { throw new Error('500'); })).toBeNull();
  });
  it('returns null on timeout', async () => {
    const slow = (_s: string, _u: string, signal: AbortSignal) =>
      new Promise<string>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));
    expect(await generateCampaignTopic(BASE, slow, 20)).toBeNull();
  });
  it('puts the parent headline into the prompt for a step', () => {
    expect(buildTopicPrompt({ ...BASE, parentHeadline: 'Breakfast for all' })).toContain('Breakfast for all');
  });
});

describe('campaignTopicKey', () => {
  it('changes when the headline changes, and is stable otherwise', () => {
    expect(campaignTopicKey(BASE)).toBe(campaignTopicKey({ ...BASE }));
    expect(campaignTopicKey(BASE)).not.toBe(campaignTopicKey({ ...BASE, headline: 'Something else' }));
    expect(campaignTopicKey(BASE)).not.toBe(campaignTopicKey({ ...BASE, id: 'c2' }));
  });
});

describe('guideGreeting', () => {
  it('names the topic in English and Spanish', () => {
    expect(participateCopy('en').guideGreeting('free school breakfast')).toContain(
      'To start: when it comes to free school breakfast, how does it affect you or people you know? Where you live, what you have seen, what it would change.',
    );
    expect(participateCopy('es').guideGreeting('el desayuno escolar gratuito')).toContain(
      'Para empezar: en cuanto al desayuno escolar gratuito, ¿cómo le afecta a usted o a personas que conoce? Dónde vive, qué ha visto, qué cambiaría.',
    );
  });
  it('is unchanged without a topic', () => {
    for (const none of [undefined, null, '']) {
      expect(participateCopy('en').guideGreeting(none)).toContain('To start: how does this issue affect you or people you know?');
      expect(participateCopy('es').guideGreeting(none)).toContain('¿cómo le afecta este tema a usted o a personas que conoce?');
    }
  });
});

describe('interview prompt', () => {
  const ctx = { headline: 'h', description: 'd', is_official: false, direction: 'support' as const };
  const messages = [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: 'my father works there' }];
  const request = () => ({
    plan: { kind: 'question' as const, piece: 'connection', target: '', fixed: false },
    state: deriveState(campaignGuideDef, campaignGuideCtx({ lang: 'en', subject: null, flags: { positionOpen: false, openingQuestion: false } }), messages),
  });
  it('names the policy when there is a topic', () => {
    const p = buildCampaignInterviewPrompt({ ...ctx, topic: 'free school breakfast' }, null, request());
    expect(p).toContain('"free school breakfast"');
  });
  it('is generic without one', () => {
    expect(buildCampaignInterviewPrompt(ctx, null, request())).toContain('The policy, in the words the greeting used: this');
  });
});
