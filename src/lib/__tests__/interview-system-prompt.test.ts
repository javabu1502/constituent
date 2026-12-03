import { describe, it, expect } from 'vitest';
import {
  buildInterviewSystemPrompt,
  interviewIsFinalTurn,
  interviewTurnDirective,
  planInterviewReply,
  INTERVIEW_HANDOFF_PREFILL,
  INTERVIEW_MAX_FOLLOW_UPS,
} from '../interview-system-prompt';
import { tryParseInterviewResult } from '../interview-handoff';

/**
 * The /contact interview asks at most two follow-up questions after the
 * person's first message. The server counts the turns and forces the
 * hand-off on the turn after that; the prompt asking the model to stop was
 * not enough on its own.
 */

const GREETING = { role: 'assistant', content: 'Hi. To start: what is on your mind?' };
const convo = (...userTurns: string[]) => {
  const out: { role: string; content: string }[] = [GREETING];
  userTurns.forEach((u, i) => {
    out.push({ role: 'user', content: u });
    if (i < userTurns.length - 1) out.push({ role: 'assistant', content: 'A question?' });
  });
  return out;
};

describe('the turn budget', () => {
  it('is two follow-up questions', () => {
    expect(INTERVIEW_MAX_FOLLOW_UPS).toBe(2);
  });

  it('lets the first two replies be questions and no more', () => {
    expect(interviewIsFinalTurn(1)).toBe(false);
    expect(interviewIsFinalTurn(2)).toBe(false);
    expect(interviewIsFinalTurn(3)).toBe(true);
    expect(interviewIsFinalTurn(12)).toBe(true);
  });

  it('sends a first message with everything in it straight to the hand-off', () => {
    const d = interviewTurnDirective(1);
    expect(d).toMatch(/you have all three\. Ask nothing\. Your entire reply is the hand-off JSON block/);
    expect(d).toMatch(/at most 2 questions/);
  });

  it('spends the remaining question on what is missing, then stops', () => {
    const d = interviewTurnDirective(2);
    expect(d).toMatch(/1 question left/);
    expect(d).toMatch(/whatever they answered is final/);
  });

  it('asks nothing once the budget is spent', () => {
    for (const n of [3, 4, 30]) expect(interviewTurnDirective(n)).toMatch(/no questions left\. Ask nothing/);
  });

  it('treats a zero or negative count as the first turn', () => {
    expect(interviewTurnDirective(0)).toBe(interviewTurnDirective(1));
  });
});

describe('planInterviewReply', () => {
  it('counts only the person and leaves the first two replies to the model', () => {
    for (const turns of [['rent'], ['rent', 'cap it']]) {
      const plan = planInterviewReply(convo(...turns));
      expect(plan.userTurns).toBe(turns.length);
      expect(plan.prefill).toBeUndefined();
      expect(plan.systemPrompt).toContain(interviewTurnDirective(turns.length));
    }
  });

  it('forces the hand-off on the third turn by seeding the reply', () => {
    const plan = planInterviewReply(convo('rent', 'cap it', 'skip'));
    expect(plan.prefill).toBe(INTERVIEW_HANDOFF_PREFILL);
    expect(plan.systemPrompt).toMatch(/no questions left/);
  });

  it('seeds a reply the production parser accepts once the model finishes it', () => {
    const finished = `${INTERVIEW_HANDOFF_PREFILL}\n  "issue": "rent",\n  "issueCategory": "Housing",\n  "ask": "cap rent increases",\n  "personalWhy": "",\n  "suggestedTone": "professional"\n}\n\`\`\``;
    expect(tryParseInterviewResult(finished)).toMatchObject({ ready: true, issue: 'rent', ask: 'cap rent increases' });
  });

  it('answers a change request after the summary with another hand-off, even inside the budget', () => {
    const msgs = [
      GREETING,
      { role: 'user', content: 'Cap rent increases. My rent went up 300 dollars.' },
      { role: 'assistant', content: '```json\n{"ready": true, "issue": "rent", "ask": "cap rent increases", "personalWhy": "My rent went up 300 dollars."}\n```' },
      { role: 'assistant', content: 'Tell me what to change.' },
      { role: 'user', content: 'say statewide' },
    ];
    const plan = planInterviewReply(msgs);
    expect(plan.userTurns).toBe(2);
    expect(plan.prefill).toBe(INTERVIEW_HANDOFF_PREFILL);
    expect(plan.systemPrompt).toMatch(/want something changed/);
  });
});

describe('the prompt', () => {
  const p = buildInterviewSystemPrompt(1);

  it('has one word limit', () => {
    expect(p).toMatch(/under 60 words/);
    expect(p).not.toMatch(/80 words/);
  });

  it('knows the greeting already asked what is on their mind', () => {
    expect(p).toMatch(/already been greeted and asked what is on their mind/);
    expect(p).toMatch(/do not ask that again/);
  });

  it('makes the personal question skippable with no pushback', () => {
    expect(p).toMatch(/You can skip this/);
    expect(p).toMatch(/Do not comment on their choice and do not ask again/);
    expect(p).not.toMatch(/one concrete instance/);
  });

  it('does not write a prose summary or ask whether it looks right', () => {
    expect(p).toMatch(/Do not write a summary in prose and do not ask whether it looks right/);
    expect(p).not.toMatch(/Present a brief summary/);
  });

  it('stays neutral and introduces no bill', () => {
    expect(p).toMatch(/Never bring up a bill they did not mention/);
    expect(p).not.toMatch(/Some people ask their rep/);
    expect(p).not.toMatch(/mention the most relevant bill/);
  });

  it('answers in the language the person writes in', () => {
    expect(p).toMatch(/Reply in the language the person writes in/);
  });

  it('refuses dictated accusations against a named person', () => {
    expect(p).toMatch(/Never write an accusation of a crime/);
  });

  it('does not script the phrases it bans, or use dashes or bold', () => {
    expect(p).not.toMatch(/land harder|powerful on its own|Be warm/);
    expect(p).not.toMatch(/[—–]/);
    expect(p).not.toMatch(/\*\*/);
  });
});
