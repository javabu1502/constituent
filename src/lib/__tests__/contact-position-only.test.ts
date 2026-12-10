import { describe, it, expect } from 'vitest';
import { contactGuideTurn } from '../contact-guide-turn';
import { INTERVIEW_GREETING, buildQuestionOnlySystem, buildInterviewSystemPrompt } from '../interview-system-prompt';
import { assessContactNeeds, CONTACT_SYSTEM } from '../contact-guide-needs';
import { repairHandoff, repairPersonalWhy } from '../contact-guide-guards';
import { tryParseInterviewResult } from '../interview-handoff';
import { systemText } from '../system-blocks';

type M = { role: 'user' | 'assistant'; content: string };
const G: M = { role: 'assistant', content: INTERVIEW_GREETING };
const U = (c: string): M => ({ role: 'user', content: c });
const A = (c: string): M => ({ role: 'assistant', content: c });

const needs = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ issue: true, ask: true, personal: false, specific: false, issues: [], same_officials: true, stated: [], happened: 'no', affects: { yes: false, quote: '' }, declined_personal: false, to_guide: [], ...o });

async function turn(messages: M[], n: string, o: { questions?: string[]; blocks?: string[] } = {}) {
  const q = [...(o.questions ?? [])];
  const b = [...(o.blocks ?? [])];
  const systems: string[] = [];
  let questionCalls = 0;
  const t = await contactGuideTurn(messages, {
    complete: async (system, _m, _max, prefill) => {
      const text = systemText(typeof system === 'string' ? [{ text: system }] : system);
      systems.push(text);
      if (prefill) return b.shift() ?? '```json\n{"ready": true, "issue": "the data center tax break", "issueCategory": "Taxes", "ask": "", "personalWhy": "", "suggestedTone": "professional"}\n```';
      questionCalls++;
      return q.shift() ?? 'Is there a reason this matters to you personally?';
    },
    needsCall: async () => n,
    answeredCall: async () => JSON.stringify({ already_answered: false }),
    crisisCall: async () => '{"danger": false}',
  });
  return { t, systems, questionCalls, payload: t.kind === 'handoff' && t.text ? tryParseInterviewResult(t.text) : null };
}

const FIRST = 'I oppose the tax break for the data center in Storey County. I want my state legislators to vote against it.';
const SUPPORT = "I support the tax break for the new data center in Storey County. I think it's good for jobs.";

describe('a position and an ask with no personal story is a complete request', () => {
  it('k6: the decline (judge output) hands off at once, no further question', async () => {
    const msgs = [G, U(FIRST), A('Is there a reason this matters to you personally?'), U("I don't have a personal story. That's just my position. Vote no.")];
    const { t, questionCalls } = await turn(msgs, needs({ declined_personal: true, to_guide: ["I don't have a personal story.", "That's just my position."] }));
    expect(t.kind).toBe('handoff');
    expect(questionCalls).toBe(0);
  });
  it('k3: a decline inside the ask reply hands off at once (Spanish wording is the judge\'s too)', async () => {
    const msgs = [G, U(SUPPORT), A('What do you want your officials to do about the data center tax break?'), U("Approve it. I don't have a personal story and I'd rather not make one up.")];
    const { t, questionCalls } = await turn(msgs, needs({ declined_personal: true, to_guide: ["I don't have a personal story and I'd rather not make one up."] }));
    expect(t.kind).toBe('handoff');
    expect(questionCalls).toBe(0);
  });
  it('a decline in the very first message hands off with no question', async () => {
    const msgs = [G, U(`${FIRST} I have no personal story, that is just my position.`)];
    const { t, questionCalls } = await turn(msgs, needs({ declined_personal: true }));
    expect(t.kind).toBe('handoff');
    expect(questionCalls).toBe(0);
  });
  it('one question about a personal reason at most: after a reply that adds none, it hands off even when the judge saw no decline', async () => {
    // The model worded its one question its own way (no recognised kind). The reply adds no reason.
    const msgs = [G, U(FIRST), A("How would this tax break affect your state's ability to fund schools?"), U('They should vote no because I do not want my taxes subsidizing it. That is all.')];
    const { t, questionCalls } = await turn(msgs, needs());
    expect(t.kind).toBe('handoff');
    expect(questionCalls).toBe(0);
  });
  it('the first question about a reason is still asked when nothing has been said about one', async () => {
    const { t, questionCalls } = await turn([G, U(FIRST)], needs(), { questions: ['{"question": "How does the tax break affect you or people you know?", "assumes": null}'] });
    expect(t.kind).toBe('question');
    expect(questionCalls).toBe(1);
  });
});

describe('talk addressed to the guide', () => {
  it('only judged sentences found word for word in their lines are kept as toGuide', async () => {
    const out = await assessContactNeeds([FIRST, "I don't have a personal story. That's just my position. Vote no."], async () => needs({ declined_personal: true, to_guide: ["That's just my position.", 'Something they never wrote.'] }));
    expect(out?.declinedPersonal).toBe(true);
    expect(out?.toGuide).toEqual(["That's just my position."]);
  });
  it('the hand-off model is told which sentences are not for the letter', async () => {
    const msgs = [G, U(FIRST), A('Is there a reason this matters to you personally?'), U("None of that. I already told you my position. Vote no.")];
    const { systems } = await turn(msgs, needs({ declined_personal: true, to_guide: ['None of that.', 'I already told you my position.'] }));
    const last = systems[systems.length - 1];
    expect(last).toContain('NOT FOR THE LETTER');
    expect(last).toContain('- I already told you my position.');
  });
  it('a listed sentence is absent from personalWhy, including when personalWhy is rebuilt from their sentences', () => {
    const ownTurns = [FIRST, "I already told you my position, and I want my state legislators to vote against it. I don't want my taxes subsidizing it."];
    const ctx = { messages: [G, U(ownTurns[0]), U(ownTurns[1])], ownTurns, toGuide: ['I already told you my position, and I want my state legislators to vote against it.'] };
    const r = repairPersonalWhy('I already told you my position, and I want my state legislators to vote against it. I do not want my taxes subsidizing it.', ctx, 'en', false, 'vote against the tax break');
    expect(r.text).not.toMatch(/already told you/);
  });
});

describe('the issue label', () => {
  const fail = 'tax break for the new data center in Storey County please';
  const mk = (their: string, short: string, category: string) => {
    const ownTurns = [their];
    return repairHandoff(
      { ready: true, issue: fail, issueCategory: category, ask: 'vote against the tax break', personalWhy: '', suggestedTone: 'professional' },
      { messages: [G, U(their)], ownTurns, needsIssues: [], issueShort: short },
    ).block.issue;
  };
  it('both sides of one topic get the same label, never a category', () => {
    const a = mk(FIRST, 'the data center tax break', 'Taxes');
    const b = mk(SUPPORT, 'the data center tax break', 'Economic Development');
    expect(a).toBe('the data center tax break');
    expect(b).toBe(a);
  });
  it('without a usable short form the label is never the category', () => {
    const a = mk(FIRST, '', 'Taxes');
    expect(a.toLowerCase()).not.toBe('taxes');
  });
  it('a short form over 6 words is not used', () => {
    expect(mk(FIRST, 'the tax break for the data center in Storey', 'Taxes')).not.toMatch(/^the tax break for the data center in Storey$/);
  });
});

describe('prompts', () => {
  it('the hand-off schema asks for issue_short and the question prompts forbid supplied reasons', () => {
    const p = buildInterviewSystemPrompt(1);
    expect(p).toContain('"issue_short"');
    expect(p).toContain("How would this tax break affect your state's ability to fund schools, roads, or other services you care about?");
    expect(buildQuestionOnlySystem('personal')).toContain('supplies a reason, an argument or an effect');
  });
  it('no em dashes in the new prompt text', () => {
    expect(buildInterviewSystemPrompt(1)).not.toContain('—');
    expect(buildQuestionOnlySystem('personal')).not.toContain('—');
  });
});

describe('to_guide is narrow', () => {
  it('the needs prompt lists only talk about the conversation and keeps their stated views as theirs', () => {
    expect(CONTACT_SYSTEM).toContain('ONLY a sentence about the conversation itself or an instruction to the guide');
    expect(CONTACT_SYSTEM).toContain('"I just think it\'s wrong"');
    expect(CONTACT_SYSTEM).toContain('A sentence that mixes both ("Nothing personal, I just think it\'s wrong.") is not listed.');
  });
  it('a reason stated in a brief sentence stays in personalWhy when the judge does not list it', () => {
    const own = ['I oppose the 5 cent gas tax increase. I want my state legislators to vote no. Nothing personal, I just think it is wrong.'];
    const ctx = { messages: [G, U(own[0])], ownTurns: own, toGuide: [] as string[] };
    const r = repairPersonalWhy('I just think it is wrong.', ctx, 'en', false, 'vote no');
    expect(r.text).toContain('I just think it is wrong');
  });
});

describe('the label falls back to their own words', () => {
  const own = ["I oppose selling the federal parcel next to Red Rock to developers. I want my members of Congress to block the sale.", "It's public land and it should stay public."];
  const run = (over: Partial<{ issue: string; short: string; needs: string[] }>) =>
    repairHandoff(
      { ready: true, issue: over.issue ?? 'selling the federal parcel next to Red Rock to developers in Nevada', issueCategory: 'Land Use', ask: 'block the sale', personalWhy: '', suggestedTone: 'professional' },
      { messages: [G, U(own[0])], ownTurns: own, needsIssues: over.needs ?? [], issueShort: over.short ?? '' },
    ).block.issue;
  it('uses the needs check phrase when issue_short is missing', () => {
    expect(run({ needs: ['the Red Rock parcel sale'] })).toBe('the Red Rock parcel sale');
  });
  it('uses the needs check phrase when issue_short is invalid', () => {
    expect(run({ short: 'they want it to stay public land and not be sold', needs: ['the Red Rock parcel sale'] })).toBe('the Red Rock parcel sale');
  });
  it('with neither, cuts their own label to the limit and never says this issue', () => {
    const r = run({});
    expect(r).not.toBe('this issue');
    expect(r.split(' ').length).toBeLessThanOrEqual(6);
  });
});

describe('declining and keeping are separate outputs', () => {
  const LINE = "I support the proposed cap on short-term rentals in Reno. I want the city council to pass it. That's just my position.";
  it('a first-message decline hands off with zero questions and the line stays available to personalWhy', async () => {
    const { t, questionCalls, payload } = await turn([G, U(LINE)], needs({ declined_personal: true, to_guide: [] }), {
      blocks: ['```json\n{"ready": true, "issue": "the rental cap", "issueCategory": "Housing", "ask": "pass the cap", "personalWhy": "That\'s just my position.", "suggestedTone": "personal"}\n```'],
    });
    expect(t.kind).toBe('handoff');
    expect(questionCalls).toBe(0);
    expect(payload?.personalWhy).toContain("just my position");
  });
  it('the needs prompt states both outputs with the example line, and lists "I don\'t have a personal story" as to_guide', () => {
    expect(CONTACT_SYSTEM).toContain('to_guide is a separate output from declined_personal');
    expect(CONTACT_SYSTEM).toContain("in the first message as well as in a reply");
    expect(CONTACT_SYSTEM).toContain('"I don\'t have a personal story" (it adds nothing to a letter)');
  });
  it('the hand-off prompt tells the model to carry a view without the spoken aside', () => {
    expect(buildInterviewSystemPrompt(1)).toContain('carry the view without the aside');
  });
});

describe('needs and hand-off prompt wording', () => {
  it('declined_personal is by meaning with examples in both languages, including a line that also states a view', () => {
    for (const x of ["nothing personal, I just think it's wrong", 'es mi opinión y nada más', 'no me afecta, es mi opinión', "it's just my opinion"]) expect(CONTACT_SYSTEM).toContain(x);
    expect(CONTACT_SYSTEM).toContain('also when the same line states a view');
  });
  it('the hand-off fills a bare pronoun ask from the issue and drops "I told you," as an aside', () => {
    const p = buildInterviewSystemPrompt(1);
    expect(p).toContain('"vote it down"');
    expect(p).toContain('vote down the cap on short-term rentals in Reno');
    expect(p).toContain('"I told you, it\'s just my position."');
  });
});
