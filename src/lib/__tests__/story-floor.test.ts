import { describe, it, expect } from 'vitest';
import { storyGuideTurn, questionCeiling, askFirst, CLOSING_EN, NEED_MORE_EN } from '../story-guide-turn';
import { checkReply, assumesIsWhatIsAsked } from '../story-guide-guards';
import { storyMinWords, storyCanDraft, storyAskAnswered, tellerWordCount, classifyAnswer } from '../copy/storyteller';

const campaign = { headline: 'Share your story about water shutoffs', description: 'Water shutoffs.', story_prompt: 'Tell us about a time your water was shut off.', usage_statement: null, language: 'en' as const };
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us your story.');
const ASK = askFirst('water shutoffs', 'en');
const json = (q: string, a: string | null = null) => JSON.stringify({ question: q, assumes: a });
const NOT = async () => '{"enough": false, "next": "where things stand now"}';

// t1-terse-water from the PR 90 check: 7 answers, 36 words with the reply to the ask.
const T1 = [GREETING, t('they shut our water off'), g('Q1?'), t('in july'), g('Q2?'), t('11 days'), g('Q3?'), t('hauled jugs from my sisters'), g('Q4?'), t('bill was $386'), g('Q5?'), t('back on. paid in august'), g('Q6?'), t('me and my two kids'), g(ASK), t('give people a payment plan first')];

describe('the draft floor after the ask', () => {
  it('is 40, 25 once the ask is answered, 15 when they declined', () => {
    expect(storyAskAnswered(T1.slice(0, -1))).toBe(false);
    expect(storyAskAnswered(T1)).toBe(true);
    expect(storyMinWords(T1.slice(0, -1))).toBe(40);
    expect(storyMinWords(T1)).toBe(25);
    expect(storyMinWords([GREETING, t('just write it')])).toBe(15);
  });
  it('a 36-word terse teller who answered the ask can draft: the button rule and the compose route share storyMinWords', () => {
    const w = tellerWordCount(T1);
    expect(w).toBeGreaterThanOrEqual(25);
    expect(w).toBeLessThan(40);
    expect(storyCanDraft(T1)).toBe(true);
    expect(storyCanDraft([GREETING, t('water off'), g(ASK), t('fix it')])).toBe(false);
  });
  it('the full turn closes with the draft line, never "not enough here yet"', async () => {
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: T1, complete: async () => json('What else?'), judge: NOT });
    expect(r.kind).toBe('close');
    expect(r.reply).toBe(CLOSING_EN);
    expect(r.reply).not.toBe(NEED_MORE_EN);
    expect(r.calls).toEqual({ wording: 0, judge: 0 });
  });
  it('24 words after the ask keep today\'s line', async () => {
    const m = [GREETING, t('water off'), g('Q1?'), t('in july'), g('Q2?'), t('eleven days'), g('Q3?'), t('with my kids at home'), g(ASK), t('give people a payment plan first')];
    expect(tellerWordCount(m)).toBeLessThan(25);
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: m, complete: async () => json('What else?'), judge: NOT });
    expect(r.kind).not.toBe('close');
  });
  it('the terse ceiling is still 8 under the floor', () => {
    expect(questionCeiling([GREETING, t('expensive'), g('Q?'), t('two kids')])).toBe(8);
  });
});

describe('an honest yes/no is not an assumption', () => {
  const ac = [GREETING, t('The landlord said he would fix our air conditioner in June.'), g('What did you do while you waited?'), t('We used fans and stayed at my sister\'s.')];
  it('"Is the AC working now?" and the bill and prescription questions', () => {
    expect(assumesIsWhatIsAsked('that the AC is fixed and working', 'Is the AC working now?', 'en')).toBe(true);
    expect(assumesIsWhatIsAsked('that the AC has been fixed', 'Has the AC been fixed yet?', 'en')).toBe(true);
    expect(assumesIsWhatIsAsked('that they had the money when the bill came due in July', 'Did you have that money when the bill came due in July?', 'en')).toBe(true);
    expect(assumesIsWhatIsAsked('that the trip kept them from getting a prescription', 'Has that trip kept you from getting a prescription?', 'en')).toBe(true);
    expect(assumesIsWhatIsAsked('that they applied', 'When did you apply for the grant?', 'en')).toBe(false);
    expect(assumesIsWhatIsAsked('that they were fired', 'What did you do after you were fired?', 'en')).toBe(false);
  });
  it('the turn sends it on the first wording, three versions are not rejected', async () => {
    let n = 0;
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: ac, complete: async () => { n++; return json('Is the AC working now?', 'that the AC is fixed and working'); }, judge: NOT });
    expect(r.reply).toBe('Is the AC working now?');
    expect(n).toBe(1);
  });
  it('an open question that takes it for granted is still sent back', async () => {
    let n = 0;
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: ac, complete: async () => { n++; return json('When did they fix the AC?', 'that the AC was fixed'); }, judge: NOT });
    expect(n).toBeGreaterThan(1);
    expect(r.hits.some((h) => h.guard === 'k')).toBe(true);
  });
});

describe('the sensitive guards', () => {
  const ctx = (m: { role: string; content: string }[]) => ({ messages: m, lang: 'en' as const });
  it('"what condition" about a roof is fine, in a health context it is a diagnosis question', () => {
    const roof = [GREETING, t('I applied for the county home repair grant in May for my roof. I have not heard anything back.')];
    for (const q of ['What condition is the roof in?', 'What is the condition of your roof right now?']) expect(checkReply(q, ctx(roof)).map((v) => v.guard), q).not.toContain('e');
    const trips = [GREETING, t('I had three appointments in Reno last month and drove a hundred miles each time.')];
    for (const q of ['What condition were the appointments for?', 'What condition do you have?', 'What medical condition does she have?']) expect(checkReply(q, ctx(trips)).map((v) => v.guard), q).toContain('e');
  });
  it('earning forms are an income question', () => {
    const mine = [GREETING, t('I worked at the mine for nine years and then I quit in March.')];
    for (const q of ['How much were you earning at the mine before you quit?', 'How much did you earn at the mine?', 'What were your earnings at the mine?', 'How much are you earning now?']) expect(checkReply(q, ctx(mine)).map((v) => v.guard), q).toContain('e');
    expect(checkReply('How long did you work at the mine?', ctx(mine)).map((v) => v.guard)).not.toContain('e');
    // if they raised it themselves it is theirs to ask about
    expect(checkReply('How much were you earning at the mine?', ctx([GREETING, t('I was earning $22 an hour at the mine.')])).map((v) => v.guard)).not.toContain('e');
  });
});

describe('"just write it" is the whole instruction, never a phrase inside a sentence', () => {
  const RAMBLE = 'Well I lost the job in March and then the unemployment office wanted me to prove I looked for work every single week, and the thing is I was driving forty miles just to use a library computer, and I do not know how people do it, like that is a thing a person can just do';
  it('the rambling sentence is a full answer', () => {
    expect(classifyAnswer(RAMBLE)).toBe('full');
    expect(classifyAnswer('like that is a thing a person can just do')).not.toBe('write_it');
    expect(classifyAnswer('they can just write off the debt, is what the manager said to me about it')).not.toBe('write_it');
  });
  it('the instruction itself still is, in English and Spanish', () => {
    for (const x of ['just write it', 'Write it', 'go ahead and write it', 'Please just write it', 'I oppose it, just write it', 'Child care costs more than our rent. Just write it for me.', 'escríbalo ya', 'Solo escríbala']) expect(classifyAnswer(x), x).toBe('write_it');
  });
  it('the interview goes on after the rambling answer', async () => {
    const msgs = [GREETING, t('I lost my job at the warehouse in March and filed for unemployment.'), g('What happened with the claim?'), t(RAMBLE)];
    const r = await storyGuideTurn({ campaign, topic: 'unemployment', messages: msgs, complete: async () => json('How many weeks did you go without a payment?'), judge: NOT });
    expect(r.kind).toBe('question');
    expect(r.closeReason).toBeNull();
    expect(r.reply).not.toMatch(/Understood, I will write it/);
  });
});
