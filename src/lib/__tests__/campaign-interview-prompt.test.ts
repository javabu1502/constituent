import { describe, it, expect } from 'vitest';
import {
  buildCampaignInterviewPrompt,
  campaignGuideTurnDirective,
  campaignGuideProgress,
  campaignLeavesPositionOpen,
  CAMPAIGN_GUIDE_HANDOFF,
} from '../campaign-interview-prompt';
import { campaignGuideCtx, campaignGuideDef, HANDOFF_EN, HANDOFF_ES } from '../campaign-guide-state';
import { deriveState, type QuestionPlan } from '../guide-engine';

const RENO = {
  headline: 'Should Reno rezone 156 acres in the North Valleys for industrial use?',
  description: 'A Master Plan Amendment and Zoning Map Amendment on the Peavine Peak Trails Business Park application.',
  is_official: false,
  direction: 'oppose' as const,
};
const OFFICIAL = { ...RENO, is_official: true, direction: null };

const msgs = (...contents: string[]) => [{ role: 'assistant', content: 'greeting' }, ...contents.flatMap((c) => [{ role: 'user', content: c }, { role: 'assistant', content: 'q?' }]).slice(0, -1)];
const request = (piece: string, target = '', ...said: string[]) => ({
  plan: { kind: 'question', piece, target, fixed: false } as QuestionPlan,
  state: deriveState(campaignGuideDef, campaignGuideCtx({ lang: 'en', subject: null, flags: { positionOpen: false, openingQuestion: false } }), msgs(...(said.length ? said : ['I was a child that was hungry']))),
});

describe('progress (still used by the contact guide)', () => {
  it('counts turns and own words, not declines', () => {
    const p = campaignGuideProgress([
      { role: 'assistant', content: 'q?' }, { role: 'user', content: 'I was a child that was hungry' },
      { role: 'assistant', content: 'q?' }, { role: 'user', content: 'I’d rather not say.' },
    ]);
    expect(p.userTurns).toBe(2);
    expect(p.words).toBe(7);
    expect(p.declined).toBe(true);
    expect(p.declines).toBe(1);
  });
});

describe('position', () => {
  it('is open only on an official weigh-in where they have not picked a side', () => {
    expect(campaignLeavesPositionOpen(RENO, null)).toBe(false);
    expect(campaignLeavesPositionOpen(OFFICIAL, 'undecided')).toBe(true);
    expect(campaignLeavesPositionOpen(OFFICIAL, null)).toBe(true);
    expect(campaignLeavesPositionOpen(OFFICIAL, 'support')).toBe(false);
  });
});

describe('hand-off detection', () => {
  it('matches the new wording and the old one, both languages', () => {
    for (const t of [HANDOFF_EN, HANDOFF_ES, "Press 'Draft my message'", "Pulse 'Redactar mi mensaje'"]) {
      expect(CAMPAIGN_GUIDE_HANDOFF.test(t)).toBe(true);
    }
    expect(HANDOFF_EN).toContain("'Draft my letter'");
    expect(HANDOFF_ES).toContain("'Redactar mi carta'");
    expect(HANDOFF_EN).not.toMatch(/message/);
  });
});

describe('campaignGuideTurnDirective', () => {
  it('never allows the hand-off sentence in a model reply', () => {
    const { plan, state } = request('connection');
    const d = campaignGuideTurnDirective(plan, state, 'free school breakfast');
    expect(d).toMatch(/hand-off sentence is never allowed/);
    expect(d).toMatch(/THEIR CONNECTION/);
  });
  it('names the one planned piece, and what is already asked', () => {
    const { plan, state } = request('change');
    expect(campaignGuideTurnDirective(plan, state, 'free school breakfast')).toMatch(/WOULD CHANGE/);
    const asked = { ...state, asked: [{ piece: 'connection', target: '', text: 'q?', index: 1, synthetic: false, reply: null }] };
    expect(campaignGuideTurnDirective(plan, asked, 'x')).toMatch(/never ask again in any wording: connection/);
  });
  it('asks a second detail about today, and a first one about the person they named', () => {
    expect(campaignGuideTurnDirective(request('detail', 'current').plan, request('detail').state, 'x')).toMatch(/about today/);
    const named = request('detail', 'father', 'my father works at the prison');
    expect(campaignGuideTurnDirective(named.plan, named.state, 'x')).toMatch(/your father/);
  });
  it('asks the view without mentioning officials', () => {
    expect(campaignGuideTurnDirective(request('view').plan, request('view').state, 'x')).toMatch(/does not mention officials/);
  });
  it('carries a correction to the retry', () => {
    const { plan, state } = request('change');
    expect(campaignGuideTurnDirective(plan, state, 'x', 'Your last reply was too long.')).toMatch(/## CORRECTION\nYour last reply was too long/);
  });
});

describe('buildCampaignInterviewPrompt', () => {
  const r = request('connection');
  it('carries the turn directive into the prompt', () => {
    expect(buildCampaignInterviewPrompt(RENO, null, r)).toContain(campaignGuideTurnDirective(r.plan, r.state, null));
  });
  it('names the policy by the topic, else the short bill reference, else "this", never the bill title', () => {
    expect(buildCampaignInterviewPrompt({ ...RENO, topic: 'free school breakfast' }, null, r)).toContain('"free school breakfast"');
    const withRef = buildCampaignInterviewPrompt({ ...RENO, bill_ref: 'AB1', bill_title: 'Revises provisions relating to certain vehicles. (BDR 43-156)' }, null, r);
    expect(withRef).toContain('AB 1');
    expect(withRef).not.toMatch(/Revises provisions|BDR/);
  });
  it('tells the guide what the supporter was first asked', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, opening_question: 'How would free school breakfast change things for your family?' }, null, r);
    expect(p).toContain('The supporter was first asked: How would free school breakfast change things for your family?');
    expect(buildCampaignInterviewPrompt(RENO, null, r)).not.toContain('first asked');
  });
  it('never asks the writer to invent an ask the campaign already sets', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, bill_ref: 'AB 123', stage_goal: 'cosponsor' }, null, r);
    expect(p).toContain('cosponsor AB 123');
    expect(p).toMatch(/never ask them what to ask for/);
  });
  it('says the position is open only when a weigh-in leaves it open', () => {
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'undecided', r)).toMatch(/Their position is not/);
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'oppose', r)).toMatch(/already said where they stand/);
  });
  it('does not argue back at someone who answered no', () => {
    expect(buildCampaignInterviewPrompt(OFFICIAL, 'oppose', r)).toMatch(/Do not argue the other side/);
  });
  it('never probes a hardship, never presumes, never uses a stock question', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, r);
    expect(p).toMatch(/A hardship is never probed/);
    expect(p).toMatch(/Never presume a gender/);
    expect(p).toMatch(/never a stock question/);
    expect(p).toMatch(/never names a benefit or outcome/);
  });
  it('keeps the trauma limits and the injection guard', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, r);
    expect(p).toMatch(/details of a traumatic event/);
    expect(p).toMatch(/Never write an accusation of a crime/);
  });
  it('bans the em dash and says letter, not message', () => {
    const p = buildCampaignInterviewPrompt(RENO, null, r);
    expect(p).not.toMatch(/—/);
    expect(p).toMatch(/Say "letter", never "message"/);
  });
  it('asks for Spanish with usted on a Spanish campaign', () => {
    const p = buildCampaignInterviewPrompt({ ...RENO, language: 'es' }, null, r);
    expect(p).toMatch(/Write every reply in Spanish and address them as usted/);
  });
});
