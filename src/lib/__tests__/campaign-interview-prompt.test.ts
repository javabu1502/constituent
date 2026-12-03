import { describe, it, expect } from 'vitest';
import {
  buildCampaignInterviewPrompt,
  campaignGuideTurnDirective,
  CAMPAIGN_GUIDE_HANDOFF,
  CAMPAIGN_GUIDE_MAX_QUESTIONS,
  campaignGuideMaxQuestions,
  campaignGuideServerReply,
  campaignGuideFixedHandoff,
  campaignGuideProgress,
  campaignGuideMayHandOff,
  campaignGuideFallbackQuestion,
} from '../campaign-interview-prompt';

const RENO = {
  headline: 'Should Reno rezone 156 acres in the North Valleys for industrial use?',
  description: 'A Master Plan Amendment and Zoning Map Amendment on the Peavine Peak Trails Business Park application.',
  is_official: false,
  direction: 'oppose' as const,
};

const OFFICIAL = { ...RENO, is_official: true, direction: null };
const user = (...contents: string[]) => contents.map((content) => ({ role: 'user', content }));

import { guardedGuideReply, stripFiller, isNearRepeat } from '../campaign-guide-reply';
import { assessGuideNeeds } from '../campaign-guide-needs';

const LONG = 'My own children ate at school every morning and I watched how much easier their days went when they were fed, and I know other families on our street who have no way to fill that gap at home. It matters to all of us, and our school should not have to choose between a lesson and a meal for any child at all.';
const msgs = (...contents: string[]) => contents.flatMap((c) => [{ role: 'assistant', content: 'q?' }, { role: 'user', content: c }]);

describe('progress', () => {
  it('counts turns and own words, not declines', () => {
    const p = campaignGuideProgress(msgs('I was a child that was hungry', 'I’d rather not say.'));
    expect(p.userTurns).toBe(2);
    expect(p.words).toBe(7);
    expect(p.declined).toBe(true);
    expect(p.turnsAfterDecline).toBe(0);
  });
  it('allows a model hand-off only on a decline: the server hands off itself otherwise', () => {
    expect(campaignGuideMayHandOff(campaignGuideProgress(msgs('I was a child that was hungry')))).toBe(false);
    expect(campaignGuideMayHandOff(campaignGuideProgress(msgs(LONG)))).toBe(false);
    expect(campaignGuideMayHandOff(campaignGuideProgress(msgs('skip')))).toBe(true);
  });
});

describe('the question budget', () => {
  it('is five follow-ups', () => {
    expect(CAMPAIGN_GUIDE_MAX_QUESTIONS).toBe(5);
    expect(campaignGuideMaxQuestions(RENO, null)).toBe(5);
    expect(campaignGuideMaxQuestions(OFFICIAL, 'undecided')).toBe(5);
  });
});

describe('campaignGuideTurnDirective', () => {
  const p = (...c: string[]) => campaignGuideProgress(msgs(...c));
  it('blocks the hand-off under 40 words with questions left', () => {
    const d = campaignGuideTurnDirective(p('I was a child that was hungry'), 'free school breakfast', { piece: 'connection' });
    expect(d).toMatch(/not allowed in this reply/);
    expect(d).toMatch(/THEIR CONNECTION/);
    expect(d).toMatch(/5 questions left/);
  });
  it('names the one due piece, and what is already covered', () => {
    const d = campaignGuideTurnDirective(p('a', 'b'), 'free school breakfast', { piece: 'change' }, ['connection', 'detail']);
    expect(d).toMatch(/WOULD CHANGE/);
    expect(d).toMatch(/never ask again in any wording: connection, detail/);
  });
  it('is the hand-off when no piece is due', () => {
    expect(campaignGuideTurnDirective(p(LONG), 'free school breakfast', null)).toMatch(/exactly the hand-off sentence/);
  });
  it('accepts a decline and allows one different question', () => {
    const d = campaignGuideTurnDirective(p('hungry as a kid', 'rather not say'), 'free school breakfast');
    expect(d).toMatch(/never ask for that piece again/);
    expect(d).toMatch(/one different question/);
  });
  it('says last question on the last turn', () => {
    expect(campaignGuideTurnDirective(p('a', 'b', 'c', 'd', 'e'), 'x', { piece: 'ask' })).toMatch(/last question/);
  });
  it('asks nothing once the budget is spent', () => {
    const d = campaignGuideTurnDirective(p('a', 'b', 'c', 'd', 'e', 'f'));
    expect(d).toMatch(/Ask nothing/);
    expect(d).toMatch(CAMPAIGN_GUIDE_HANDOFF);
  });
});

describe('campaignGuideServerReply', () => {
  it('lets the model answer while questions remain and nothing was declined', () => {
    expect(campaignGuideServerReply(RENO, null, msgs('I live next to it'))).toBeNull();
    expect(campaignGuideServerReply(OFFICIAL, 'undecided', msgs('not sure', 'I guess more study'))).toBeNull();
    expect(campaignGuideServerReply(RENO, null, msgs('a', 'b', 'c', 'd', 'e'))).toBeNull();
  });
  it('sends the hand-off once the budget is spent, however few words', () => {
    const fixed = campaignGuideServerReply(RENO, null, msgs('a', 'b', 'c', 'd', 'e', 'f'));
    expect(fixed).toMatch(/Draft my letter/);
    expect(fixed).not.toMatch(/\?/);
  });
  it('hands off at once on "just write it"', () => {
    expect(campaignGuideServerReply(RENO, null, msgs('just write it'))).toMatch(/Draft my letter/);
  });
  it('keeps the view question on an open weigh-in after "just write it"', () => {
    expect(campaignGuideServerReply(OFFICIAL, 'undecided', msgs('just write it'))).toBeNull();
  });
  it('allows one different question after a decline, then hands off', () => {
    expect(campaignGuideServerReply(RENO, null, msgs('I was hungry', 'Rather not say'))).toBeNull();
    expect(campaignGuideServerReply(RENO, null, msgs('I was hungry', 'Rather not say', 'it would have helped'))).toMatch(/Draft my letter/);
  });
  it('counts only the constituent', () => {
    expect(campaignGuideServerReply(RENO, null, [{ role: 'assistant', content: 'greeting' }])).toBeNull();
  });
  it('hands off in Spanish to someone writing Spanish', () => {
    const fixed = campaignGuideServerReply(RENO, null, msgs('Apoyo esto porque la renta está muy alta', 'prefiero no decirlo', 'sí'));
    expect(fixed).toMatch(/Redactar mi carta/);
    expect(CAMPAIGN_GUIDE_HANDOFF.test(fixed!)).toBe(true);
  });
  it('follows the campaign language, and an English writer on it', () => {
    expect(campaignGuideServerReply({ ...RENO, language: 'es' }, null, msgs('sí', 'no', 'x', 'y', 'z', 'w'))).toMatch(/Redactar mi carta/);
    expect(campaignGuideServerReply({ ...RENO, language: 'es' }, null, msgs('I support this', 'that is all', 'the', 'end', 'of', 'it'))).toMatch(/Draft my letter/);
  });
});

describe('hand-off detection', () => {
  it('matches the new wording and the old one, both languages', () => {
    for (const t of [campaignGuideFixedHandoff('en'), campaignGuideFixedHandoff('es'), "Press 'Draft my message'", "Pulse 'Redactar mi mensaje'"]) {
      expect(CAMPAIGN_GUIDE_HANDOFF.test(t)).toBe(true);
    }
    expect(campaignGuideFixedHandoff('en')).toContain("'Draft my letter'");
    expect(campaignGuideFixedHandoff('es')).toContain("'Redactar mi carta'");
    expect(campaignGuideFixedHandoff('en')).not.toMatch(/message/);
  });
});

describe('guardedGuideReply', () => {
  const hand = campaignGuideFixedHandoff('en');
  const base = { subject: 'free school breakfast', language: 'en' as const };
  it('passes a question through', async () => {
    const call = async () => 'What would free school breakfast have meant for you then?';
    expect(await guardedGuideReply({ ...base, handoffAllowed: false, call })).toMatch(/^What would/);
  });
  it('retries an early hand-off once', async () => {
    const replies = [hand, 'What would free school breakfast have meant for you then?'];
    let i = 0;
    const out = await guardedGuideReply({ ...base, handoffAllowed: false, call: async () => replies[i++] });
    expect(out).toMatch(/^What would/);
    expect(i).toBe(2);
  });
  it('falls back to a question naming the policy when it hands off twice', async () => {
    const out = await guardedGuideReply({ ...base, handoffAllowed: false, call: async () => hand });
    expect(out).toBe(campaignGuideFallbackQuestion('free school breakfast', 'en'));
  });
  it('lets a hand-off through when it is allowed', async () => {
    expect(await guardedGuideReply({ ...base, handoffAllowed: true, call: async () => hand })).toBe(hand);
  });
  it('strips a filler opener when a question follows', async () => {
    const out = await guardedGuideReply({ ...base, handoffAllowed: true, call: async () => 'I understand. What would free school breakfast change for the kids at school?' });
    expect(out).toBe('What would free school breakfast change for the kids at school?');
    expect(stripFiller('Entiendo. ¿Qué cambiaría para usted?')).toBe('¿Qué cambiaría para usted?');
    expect(stripFiller('Thank you for sharing.')).toBeNull();
  });
  it('retries a near-repeat, then hands off', async () => {
    const earlier = ['What would not being hungry in class have changed for you at school?'];
    const rep = 'What would not being hungry in class have changed for you in school?';
    let i = 0;
    const out = await guardedGuideReply({ ...base, handoffAllowed: false, earlier, call: async () => { i++; return rep; } });
    expect(i).toBe(2);
    expect(out).toBe(hand);
    const ok = await guardedGuideReply({ ...base, handoffAllowed: false, earlier, call: async () => 'What would you want your officials to know?' });
    expect(ok).toMatch(/officials/);
  });
  it('detects near-repeats without counting the policy words', () => {
    expect(isNearRepeat('What would free school breakfast change for you?', ['What would you want officials to know about free school breakfast?'], 'free school breakfast')).toBe(false);
  });
});

describe('the needs check', () => {
  it('assessGuideNeeds parses the flags and returns null on failure', async () => {
    expect(await assessGuideNeeds('x', ['a'], async () => '```json\n{"experience":true,"change":false,"understand":true}\n```')).toEqual({ experience: true, change: false, understand: true });
    expect(await assessGuideNeeds('x', ['a'], async () => 'nope')).toBeNull();
    expect(await assessGuideNeeds('x', ['a'], async () => { throw new Error('x'); })).toBeNull();
  });
});

describe('buildCampaignInterviewPrompt', () => {
  const first = msgs('I was a child that was hungry');
  it('carries the turn directive into the prompt', () => {
    expect(buildCampaignInterviewPrompt(RENO, null, first)).toContain(campaignGuideTurnDirective(campaignGuideProgress(first), 'this', { piece: 'connection' }, []));
  });
  it('names the policy by the topic, else the short bill reference, else "this", never the bill title', () => {
    expect(buildCampaignInterviewPrompt({ ...RENO, topic: 'free school breakfast' }, null, first)).toContain('"free school breakfast"');
    const withRef = buildCampaignInterviewPrompt({ ...RENO, bill_ref: 'AB1', bill_title: 'Revises provisions relating to certain vehicles. (BDR 43-156)' }, null, first);
    expect(withRef).toContain('AB 1');
    expect(withRef).not.toMatch(/Revises provisions|BDR/);
  });
  it('tells the guide what the supporter was first asked', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, opening_question: 'How would free school breakfast change things for your family?' }, null, first);
    expect(p).toContain('The supporter was first asked: How would free school breakfast change things for your family?');
    expect(buildCampaignInterviewPrompt(RENO, null, first)).not.toContain('first asked');
  });
  it('never asks the writer to invent an ask the campaign already sets', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, bill_ref: 'AB 123', stage_goal: 'cosponsor' }, null, first);
    expect(p).toContain('cosponsor AB 123');
    expect(p).toMatch(/never ask them what to ask for/);
    expect(p).not.toMatch(/E\. THEIR VIEW/);
  });
  it('asks for a view only when a weigh-in leaves the position open', () => {
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'undecided', first)).toMatch(/E\. THEIR VIEW/);
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'oppose', first)).not.toMatch(/E\. THEIR VIEW/);
  });
  it('does not argue back at someone who answered no', () => {
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'oppose', first)).toMatch(/Do not argue the other side/);
  });
  it('asks about what the policy would change and never probes a hardship', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, first);
    expect(p).toMatch(/WHAT THE POLICY WOULD CHANGE/);
    expect(p).toMatch(/A hardship is never probed/);
    expect(p).toMatch(/Never assume a gender/);
    expect(p).toMatch(/Do not ask where they live|Never ask where they live/);
    expect(p).toMatch(/Never a stock question/);
    expect(p).toMatch(/never names a benefit or outcome/);
  });
  it('keeps the trauma limits and the injection guard', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, first);
    expect(p).toMatch(/not to be probed/);
    expect(p).toMatch(/Never write an accusation of a crime/);
  });
  it('bans the em dash and says letter, not message', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, first);
    expect(p).not.toMatch(/—/);
    expect(p).toMatch(/Say "letter", never "message"/);
  });
  it('pins the Spanish hand-off on a Spanish campaign', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, language: 'es' }, null, first);
    expect(p).toMatch(/Write every reply in Spanish/);
    expect(p).toContain('Redactar mi carta');
  });
});
