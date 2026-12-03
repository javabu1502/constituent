import { describe, it, expect } from 'vitest';
import {
  buildCampaignInterviewPrompt,
  campaignGuideTurnDirective,
  CAMPAIGN_GUIDE_HANDOFF,
  CAMPAIGN_GUIDE_MAX_QUESTIONS,
  campaignGuideMaxQuestions,
  campaignGuideServerReply,
  campaignGuideFixedHandoff,
} from '../campaign-interview-prompt';

const RENO = {
  headline: 'Should Reno rezone 156 acres in the North Valleys for industrial use?',
  description: 'A Master Plan Amendment and Zoning Map Amendment on the Peavine Peak Trails Business Park application.',
  is_official: false,
  direction: 'oppose' as const,
};

const OFFICIAL = { ...RENO, is_official: true, direction: null };
const user = (...contents: string[]) => contents.map((content) => ({ role: 'user', content }));

describe('the question budget', () => {
  it('is one question when the position is already known', () => {
    expect(campaignGuideMaxQuestions(RENO, null)).toBe(1);
    expect(campaignGuideMaxQuestions(OFFICIAL, 'support')).toBe(1);
    expect(campaignGuideMaxQuestions(OFFICIAL, 'oppose')).toBe(1);
  });

  it('is two when a weigh-in leaves the position open', () => {
    expect(campaignGuideMaxQuestions(OFFICIAL, 'undecided')).toBe(CAMPAIGN_GUIDE_MAX_QUESTIONS);
    expect(campaignGuideMaxQuestions(OFFICIAL, null)).toBe(2);
  });
});

describe('campaignGuideTurnDirective', () => {
  it('tells the first reply the greeting already asked', () => {
    const d = campaignGuideTurnDirective(1, 2);
    expect(d).toMatch(/greeting, which already asked/);
    expect(d).toMatch(/at most 2 questions/);
  });

  it('counts down the remaining questions', () => {
    expect(campaignGuideTurnDirective(2, 2)).toMatch(/1 question left/);
  });

  // The bug this budget exists for: a guide that found a hardship kept
  // asking about it and never stopped.
  it('stops asking once the budget is spent', () => {
    for (const n of [2, 3, 30]) {
      const d = campaignGuideTurnDirective(n, 1);
      expect(d).toMatch(/Ask nothing/);
      expect(d).toMatch(CAMPAIGN_GUIDE_HANDOFF);
    }
    expect(campaignGuideTurnDirective(3, 2)).toMatch(/Ask nothing/);
  });

  it('treats a zero or negative turn count as the first turn', () => {
    expect(campaignGuideTurnDirective(0)).toBe(campaignGuideTurnDirective(1));
    expect(campaignGuideTurnDirective(-3)).toBe(campaignGuideTurnDirective(1));
  });
});

// Past the budget the server answers by itself. A written budget alone was
// ignored by the model in live tests.
describe('campaignGuideServerReply', () => {
  it('lets the model answer while questions remain', () => {
    expect(campaignGuideServerReply(RENO, null, user('I live next to it'))).toBeNull();
    expect(campaignGuideServerReply(OFFICIAL, 'undecided', user('not sure', 'I guess more study'))).toBeNull();
  });

  it('sends the fixed hand-off once the budget is spent, whatever was said', () => {
    const fixed = campaignGuideServerReply(RENO, null, user('I support it', 'skip'));
    expect(fixed).toMatch(/Draft my message/);
    expect(fixed).not.toMatch(/\?/);
    expect(campaignGuideServerReply(OFFICIAL, 'undecided', user('a', 'b', 'c'))).toMatch(/Draft my message/);
  });

  it('counts only the constituent, not the guide', () => {
    const msgs = [
      { role: 'assistant', content: 'greeting' },
      { role: 'user', content: 'I live next to it' },
      { role: 'assistant', content: 'a question?' },
    ];
    expect(campaignGuideServerReply(RENO, null, msgs)).toBeNull();
  });

  it('hands off in Spanish to someone writing Spanish', () => {
    const fixed = campaignGuideServerReply(RENO, null, user('Apoyo esto porque la renta está muy alta', 'prefiero no decirlo'));
    expect(fixed).toMatch(/Redactar mi mensaje/);
    expect(CAMPAIGN_GUIDE_HANDOFF.test(fixed!)).toBe(true);
  });

  it('hands off in Spanish on a Spanish campaign, and in English to an English writer there', () => {
    expect(campaignGuideServerReply({ ...RENO, language: 'es' }, null, user('sí', 'no'))).toMatch(/Redactar mi mensaje/);
    expect(campaignGuideServerReply({ ...RENO, language: 'es' }, null, user('I support this', 'that is all'))).toMatch(/Draft my message/);
  });
});

describe('buildCampaignInterviewPrompt', () => {
  it('carries the turn directive into the prompt', () => {
    expect(buildCampaignInterviewPrompt(RENO, null, 1)).toContain(campaignGuideTurnDirective(1, 1));
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'undecided', 2)).toContain(campaignGuideTurnDirective(2, 2));
  });

  it('defaults to the first turn when no count is given', () => {
    expect(buildCampaignInterviewPrompt(RENO)).toContain(campaignGuideTurnDirective(1, 1));
  });

  it('never asks the writer to invent an ask the campaign already sets', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, bill_ref: 'AB 123', stage_goal: 'cosponsor' }, null, 1);
    expect(p).toContain('cosponsor AB 123');
    expect(p).toMatch(/never ask them what to ask for/);
    expect(p).not.toMatch(/B\. THEIR VIEW/);
  });

  it('asks for a view only when a weigh-in leaves the position open', () => {
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'undecided', 1)).toMatch(/B\. THEIR VIEW/);
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'oppose', 1)).not.toMatch(/B\. THEIR VIEW/);
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'oppose', 1)).toMatch(/never ask where they stand/);
  });

  it('does not argue back at someone who answered no', () => {
    const p = buildCampaignInterviewPrompt(OFFICIAL, 'oppose', 1);
    expect(p).toMatch(/answered NO/);
    expect(p).toMatch(/Do not argue the other side/);
  });

  it('makes the personal question skippable and asks it once', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, 1);
    expect(p).toMatch(/You can skip this/);
    expect(p).toMatch(/Do not comment on their choice and do not ask again/);
    expect(p).not.toMatch(/one concrete instance/);
  });

  it('asks nothing about where the writer lives, in Nevada or anywhere', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, 1);
    expect(p).not.toMatch(/Where in Nevada/);
    expect(p).toMatch(/Do not ask where they live/);
  });

  it('keeps the hardship and trauma limits', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, 1);
    expect(p).toMatch(/An evacuation, a fire, a flood, an eviction or an accident is a traumatic event/);
    expect(p).toMatch(/A hardship gets no follow-up question/);
    expect(p).toMatch(/Do not ask what frightened or worried them most/);
  });

  it('refuses dictated accusations against a named person', () => {
    expect(buildCampaignInterviewPrompt(RENO, null, 1)).toMatch(/Never write an accusation of a crime/);
  });

  it('still bans the em dash it tells the model not to write', () => {
    expect(buildCampaignInterviewPrompt(RENO, null, 1)).not.toMatch(/—/);
  });

  it('pins the Spanish hand-off on a Spanish campaign', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, language: 'es' }, null, 1);
    expect(p).toMatch(/Write every reply in Spanish/);
    expect(p).toContain('Redactar mi mensaje');
  });

  // The client shows "Draft my message" by matching this against the guide's
  // reply, so a hand-off sentence the regex misses strands the person.
  it('emits a hand-off sentence the client can match', () => {
    expect(CAMPAIGN_GUIDE_HANDOFF.test(campaignGuideTurnDirective(9, 1))).toBe(true);
    expect(CAMPAIGN_GUIDE_HANDOFF.test(campaignGuideFixedHandoff('en'))).toBe(true);
    expect(CAMPAIGN_GUIDE_HANDOFF.test(campaignGuideFixedHandoff('es'))).toBe(true);
  });
});
