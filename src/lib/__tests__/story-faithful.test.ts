import { describe, it, expect } from 'vitest';
import { numbersIn } from '../story-numbers';
import { addedHedges, addedPresentAge, changedCountedNouns, cleanNotes, titleProblems, topicStems, unsupportedSentences, askSentences, tellerDraftMessages } from '../story-faithful';
import { draftProblemDetails, repairDraft } from '../story-draft-check';
import { tellerGaveAsk, askReplyWasNotAsk, volunteeredAsk } from '../story-ask';

describe('spoken numbers (A5)', () => {
  const has = (t: string, ...n: string[]) => {
    const got = numbersIn(t);
    for (const x of n) expect(got.has(x), `${t} -> ${[...got]}`).toBe(true);
  };
  it('reads "thirteen fifty" as 1350, not 13', () => {
    has('It is thirteen fifty monthly', '1350');
    expect(numbersIn('thirteen fifty monthly').has('13')).toBe(false);
    expect(numbersIn('thirteen fifty monthly').has('50')).toBe(false);
  });
  it('reads "nine hundred", "ten k", "1.4k", "twelve hundred"', () => {
    has('about nine hundred a month', '900');
    has('we pay ten k a year', '10000');
    has('it was 1.4k', '1400');
    has('twelve hundred dollars', '1200');
    has('two thousand', '2000');
    has('fourteen seventy five', '1475');
  });
  it('keeps the old forms', () => {
    has('twenty-five kids and 10k', '25', '10000');
    has('two openings and four months', '2', '4');
    has('sixteen dollars', '16');
    has('twenty one', '21');
  });
  it('so a correct $1,350 is not "unwritten" and the number is not left out', () => {
    const p = draftProblemDetails('The home day care is $1,350 a month.', 'It is thirteen fifty monthly', 300, { requireNumbers: true });
    expect(p.map((x) => x.code)).not.toContain('numbers');
    expect(p.map((x) => x.code)).not.toContain('omitted_numbers');
  });
});

describe('stated facts do not change (A4)', () => {
  it('eight babies must not become eight families', () => {
    const teller = 'Eight babies lost their spot. I have 23 families on the waitlist.';
    expect(changedCountedNouns('Eight families lost their spot.', teller)).toHaveLength(1);
    expect(changedCountedNouns('Eight babies lost their spot. I have 23 families waiting.', teller)).toEqual([]);
    const fixed = repairDraft('', 'Eight families lost their spot. I have 23 families on the waitlist.', [teller]);
    expect(fixed.body).toBe('Eight babies lost their spot. I have 23 families on the waitlist.');
  });
  it('"thirteen fifty monthly" gains no hedge', () => {
    expect(addedHedges('It costs about $1,350 a month.', 'it is thirteen fifty monthly')).toHaveLength(1);
    expect(addedHedges('It costs $1,350 a month.', 'it is thirteen fifty monthly')).toEqual([]);
    expect(addedHedges('We pay about $10,000 a year.', 'we pay about 10k a year')).toEqual([]);
    expect(repairDraft('', 'It costs about $1,350 a month.', ['it is thirteen fifty monthly']).body).toBe('It costs $1,350 a month.');
  });
  it('an age is restated only as they gave it', () => {
    const teller = 'I went back to work part time at 67.';
    expect(addedPresentAge('I am 67 years old and I work part time.', teller)).toHaveLength(1);
    expect(addedPresentAge('I went back to work part time at 67.', teller)).toEqual([]);
    expect(addedPresentAge('I am 67 years old.', 'I am 67 and tired')).toEqual([]);
    expect(addedPresentAge('I am 67 years old.', 'I am 67 years old')).toEqual([]);
  });
});

describe('sentences that add something are named and dropped (A2)', () => {
  const teller = 'I am raising my two grandkids. They are 3 and 5. I am on social security. Day care is 900 a month for the little one. I went back to work part time at 67. Help for grandparents like me. We do not qualify for much.';
  const topic = topicStems(['Share your child care story', 'Tell us about a time finding or paying for child care affected your family or your work.']);
  const extras = [
    'That is a real weight on a fixed income, and it is part of why I took on part-time work at this stage of my life.',
    'I am the one trying to keep the doors open.',
    'So that was not a simple arrangement.',
    'Too much for our family to absorb.',
    'I kept searching for something cheaper while I kept looking.',
  ];
  for (const e of extras) it(`flags: ${e}`, () => expect(unsupportedSentences(`I am on social security. ${e}`, teller, topic).map((u) => u.sentence)).toContain(e));
  it('flags a motive clause on a sentence that otherwise says what they said', () => {
    const s = 'I am on social security, and to help cover our expenses I went back to work part time.';
    expect(unsupportedSentences(s, teller, topic)).toHaveLength(1);
  });
  it('flags a sentence with no content word from the teller', () => {
    expect(unsupportedSentences('Mornings begin early with breakfast and the bus.', teller, topic)).toHaveLength(1);
  });
  it('does not flag their own facts reworded', () => {
    const ok = 'I am raising my two grandkids, who are 3 and 5. Day care for the little one is $900 a month. I went back to work part time at 67. I want help for grandparents like me, because we do not qualify for much.';
    expect(unsupportedSentences(ok, teller, topic)).toEqual([]);
  });
  it('drops an added sentence but never one that carries a number they gave', () => {
    const body = 'I am on social security. Day care for the little one is $900 a month, which is a heavy burden. That is a real weight on a fixed income.';
    const fixed = repairDraft('', body, [teller], { topic: ['Share your child care story'], gaveAsk: true });
    expect(fixed.body).toContain('$900 a month');
    expect(fixed.body).not.toMatch(/real weight/);
    expect(fixed.removed).toEqual(['That is a real weight on a fixed income.']);
  });
  it('names the sentence in the retry message', () => {
    const p = draftProblemDetails('I am on social security. That is a real weight on a fixed income.', teller, 300, { topic: ['Share your child care story'], gaveAsk: true });
    const u = p.find((x) => x.code === 'unsupported');
    expect(u?.message).toContain('"That is a real weight on a fixed income."');
  });
});

describe('the ask (A3)', () => {
  const ask = 'What do you want decision-makers to understand or do about this?';
  const conv = (reply: string, before: string[] = []) => [
    { role: 'assistant', content: 'Hi.' },
    { role: 'user', content: before.join(' ') || 'My day care closed and I had to find new care in a week.' },
    { role: 'assistant', content: ask },
    { role: 'user', content: reply },
  ];
  it('is given by a request or a want, in English and Spanish', () => {
    for (const r of ['Help for grandparents like me. We do not qualify for much.', 'I want to work but it does not make financial sense', 'Centers should have to give more notice', 'fund more slots', 'More slots so nobody waits.', 'Quiero que ayuden a las mamás', 'That they understand how hard it is']) {
      expect(tellerGaveAsk(conv(r)), r).toBe(true);
    }
  });
  it('is not given by a fact, a decline or "that is it"', () => {
    for (const r of ['We still have the room, cribs and all, sitting empty. I have 23 families on the waitlist for infants right now.', 'no that is it', 'skip', "I'd rather not say", 'It is just costing us a lot']) {
      expect(tellerGaveAsk(conv(r)), r).toBe(false);
    }
  });
  it('is not given by "I can\'t say what I want them to understand"', () => {
    expect(tellerGaveAsk(conv("I can't state what I want legislators to understand. I can only tell you how things stand now: an empty room with cribs."))).toBe(false);
    // "I don't know" is a decline of the ask: accepted, not asked again.
    expect(askReplyWasNotAsk(conv("I don't know what I want them to understand, I can only tell you how things stand now."))).toBe(false);
  });
  it('is given when volunteered anywhere', () => {
    expect(volunteeredAsk('Help for grandparents like me.')).toBe(true);
    expect(tellerGaveAsk([{ role: 'user', content: 'My center closed. I want legislators to fund more slots.' }])).toBe(true);
    expect(tellerGaveAsk([{ role: 'user', content: 'My center closed. Eight babies lost their spot.' }])).toBe(false);
  });
  it('knows when the reply to the ask question was not an ask', () => {
    expect(askReplyWasNotAsk(conv('We still have 23 families waiting.'))).toBe(true);
    expect(askReplyWasNotAsk(conv('Fund more slots.'))).toBe(false);
    expect(askReplyWasNotAsk(conv('skip'))).toBe(false);
  });
  it('a draft with no ask given has no "I want decision-makers" sentence', () => {
    const body = 'I run a center. Eight babies lost their spot. I want decision-makers to understand that the staffing problem is a wage problem.';
    expect(askSentences(body)).toHaveLength(1);
    const codes = draftProblemDetails(body, 'I run a center. Eight babies lost their spot.', 300, { gaveAsk: false }).map((p) => p.code);
    expect(codes).toContain('invented_ask');
    const fixed = repairDraft('', body, ['I run a center. Eight babies lost their spot.'], { gaveAsk: false });
    expect(fixed.body).toBe('I run a center. Eight babies lost their spot.');
  });
  it('when they gave one, the ask line adds nothing of the model', () => {
    const teller = 'I run a center. Eight babies lost their spot. Fund more slots.';
    const p = draftProblemDetails('I run a center. Eight babies lost their spot. I want decision-makers to understand that the staffing problem is a wage problem and every empty position has families behind it.', teller, 300, { gaveAsk: true });
    expect(p.find((x) => x.code === 'unsupported')?.message).toMatch(/not what they asked for/);
    expect(draftProblemDetails('I run a center. Eight babies lost their spot. I want decision-makers to fund more slots.', teller, 300, { gaveAsk: true }).map((x) => x.code)).not.toContain('unsupported');
  });
  it('removes typed declines and "just write it" from the teller\'s words', () => {
    expect(tellerDraftMessages(["I'd rather not say", 'just write it. more slots so nobody waits 14 months', 'We waited 14 months.'])).toEqual(['more slots so nobody waits 14 months', 'We waited 14 months.']);
  });
});

describe('the title (A6)', () => {
  const msgs = [
    'I run a licensed child care center in Sparks, I am not a parent using care. We had to close our infant room in September because I could not hire for it.',
    'I had two openings posted for four months. I pay sixteen dollars an hour and the warehouse down the road starts at twenty one.',
    'Eight babies lost their spot.',
  ];
  it('does not move "four months" onto the closing', () => {
    // Where a number sits in the story is no longer judged by code (a true title was being replaced); the prompt carries it.
    expect(titleProblems('Infant room closed four months', msgs)).toEqual([]);
    expect(titleProblems('Nine months waiting for services meant to start in 45 days', ['He waited nine months for speech therapy.', 'Hire enough therapists that no child waits past the 45 days.'])).toEqual([]);
    expect(titleProblems('Two openings posted for four months, infant room closed', msgs)).toEqual([]);
    expect(titleProblems('Eight babies lost their spot', msgs)).toEqual([]);
  });
  it('rejects a person word they never used in the title or the body', () => {
    const t = 'I am raising my two grandkids. Help for grandparents like me.';
    expect(draftProblemDetails('I am raising my two grandkids.', t, 300, { title: 'A Grandmother Raising Two Grandkids' }).map((p) => p.code)).toContain('gender');
    expect(repairDraft('A Grandmother Raising Two Grandkids', 'I am raising my two grandkids.', [t]).titleReplaced).toBe(true);
    expect(draftProblemDetails('I am raising my two grandkids.', t, 300, { title: 'Raising my two grandkids' }).map((p) => p.code)).not.toContain('gender');
  });
  it('rejects a number they did not give and an added evaluation', () => {
    expect(titleProblems('Nine babies lost their spot', msgs).length).toBeGreaterThan(0);
    expect(titleProblems('A heavy burden on a small center', msgs).length).toBeGreaterThan(0);
  });
  it('is replaced by a plain title from their words in the repair', () => {
    const r = repairDraft('Infant room closed nine months', 'I had two openings posted for four months.', msgs);
    expect(r.titleReplaced).toBe(true);
    expect(r.title).not.toMatch(/nine months/);
  });
});

describe('notes to the teller (A7)', () => {
  const ctx = {
    tellerText: 'My day care closed with one week of notice. My sister watched my daughter for a month.',
    guideQuestions: ['How many days a week was she in care?', 'What do you want decision-makers to do?'],
    declined: ['What did turning down the promotion mean for your family?'],
  };
  it('keeps a single question about a missing specific, at most two', () => {
    const notes = ['About how much did the vacation days cost you?', 'Where did the new care take place?', 'What is the name of the center?'];
    expect(cleanNotes(notes, ctx)).toEqual(notes.slice(0, 2));
  });
  it('drops two questions joined by and, two question marks, and examples to pick from', () => {
    expect(cleanNotes(['About how many days a week was she in care, and what did it cost?'], ctx)).toEqual([]);
    expect(cleanNotes(['What would help? How much would it cost?'], ctx)).toEqual([]);
    expect(cleanNotes(['What kind of help would matter most, for example help paying for care or something else?'], ctx)).toEqual([]);
  });
  it('drops a note about something declined, skipped or already asked', () => {
    expect(cleanNotes(['What did turning down the promotion mean for your family?'], ctx)).toEqual([]);
    expect(cleanNotes(['About how many days a week was she in care?'], ctx)).toEqual([]);
  });
  it('drops a statement, a note about the writer, and a question about what they already said', () => {
    expect(cleanNotes(['I left out the yearly figure.', 'The story would be stronger with a date.', 'Did your sister watch your daughter for a month?'], ctx)).toEqual([]);
  });
});
