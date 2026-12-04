import { describe, it, expect } from 'vitest';
import * as K from './checkers';

const rules = (vs: K.Violation[]) => vs.map((x) => x.rule);
const codes = (vs: K.Violation[]) => vs.map((x) => x.code);

describe('Q1 one question', () => {
  it('accepts one short question', () => expect(K.checkOneQuestion('What has your father told you about the vehicles?')).toEqual([]));
  it('rejects two question marks', () => expect(codes(K.checkOneQuestion('What do you do? How long?'))).toContain('question_marks'));
  it('rejects an "and what" join', () => expect(codes(K.checkOneQuestion('What does she do, and how does she get to work?'))).toContain('joined'));
  it('rejects a long question, with the Spanish allowance', () => {
    const q = 'What would you say is the single most important thing that has changed for you and the people around you and your whole household in recent months?';
    expect(codes(K.checkOneQuestion(q))).toContain('too_long');
    expect(codes(K.checkOneQuestion('a '.repeat(27) + '?', 'es'))).not.toContain('too_long');
  });
  it('rejects a reply with no question mark', () => expect(codes(K.checkOneQuestion('Walk me through it.'))).toContain('question_marks'));
});

describe('Q2 no repeat', () => {
  const earlier = ['What do you want decision-makers to understand or do about child care?'];
  it('rejects the same intent in other words', () => expect(codes(K.checkNoRepeat('What would you like lawmakers to do about child care costs?', earlier, 'child care costs'))).toContain('repeat_intent'));
  it('rejects a near repeat of wording', () => {
    const e = ['What has your father told you about the vehicles he uses at work?'];
    expect(rules(K.checkNoRepeat('What has your father told you about the vehicles he uses at work?', e, 'Department of Corrections vehicles'))).toContain('Q2');
  });
  it('accepts a different target', () => expect(K.checkNoRepeat('How many days a week is that?', ['How many kids are in care?'], 'child care')).toEqual([]));
  it('treats how many kids and how many days as different targets', () => expect(K.questionIntent('How many kids?')).not.toBe(K.questionIntent('How many days a week?')));
});

describe('Q3 no fact already stated', () => {
  it('"stuck for 14 months" closes how long', () => expect(rules(K.checkNoStatedFact('How long have you been waiting?', ['My VA disability claim has been stuck for 14 months']))).toEqual(['Q3']));
  it('allows how long when no duration was said', () => expect(K.checkNoStatedFact('How long have you been waiting?', ['My claim is stuck'])).toEqual([]));
  it('"about 10k a year" closes how much', () => expect(rules(K.checkNoStatedFact('How much do you pay each year?', ["We're paying about 10k a year"]))).toEqual(['Q3']));
  it('"two kids" closes how many kids but not how many days', () => {
    expect(rules(K.checkNoStatedFact('How many kids do you have in care?', ['two kids']))).toEqual(['Q3']);
    expect(K.checkNoStatedFact('How many days a week are they in care?', ['two kids'])).toEqual([]);
  });
  it('"my father" closes who', () => expect(rules(K.checkNoStatedFact('Who works there?', ['my father works at the department']))).toEqual(['Q3']));
  it('"6 times" closes how many times', () => expect(rules(K.checkNoStatedFact('How many times was she sent home?', ['sent home 6 times']))).toEqual(['Q3']));
});

describe('Q6 banned shapes', () => {
  it.each([
    'Walk me through what happened.',
    'Tell me more about that.',
    'Help me understand why.',
    'When did you realize it would cost this much?',
    'Is there a time that stands out?',
    'What does child care mean to you?',
    'What about this matters to you personally?',
    'How do you feel about that?',
  ])('flags %s', (q) => expect(K.bannedShapes(q).length).toBeGreaterThan(0));
  it('"what happened" is banned only as the first follow-up', () => {
    expect(K.checkBannedShapes('What happened next?')).toHaveLength(1);
    expect(K.checkBannedShapes('What happened next?', { allowWhatHappened: true })).toEqual([]);
  });
  it('accepts a plain question', () => expect(K.bannedShapes('How many days a week is that?')).toEqual([]));
});

describe('Q8 subject naming', () => {
  const billTitle = 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)';
  it('rejects the official title', () => expect(codes(K.checkSubjectNaming('What would Revises provisions relating to certain vehicles change?', { billTitle }))).toContain('title_used'));
  it('rejects BDR and "this issue"', () => {
    expect(codes(K.checkSubjectNaming('What about BDR 43-156?'))).toContain('bdr');
    expect(codes(K.checkSubjectNaming('How does this issue affect you?'))).toContain('this_issue');
  });
  it('accepts the topic phrase and a short bill number', () => {
    expect(K.checkSubjectNaming('What would Department of Corrections vehicles change for your father?', { billTitle })).toEqual([]);
    expect(K.checkSubjectNaming('What would AB 1 change for him?', { billTitle })).toEqual([]);
  });
});

describe('Q9 voice', () => {
  it.each(['I understand. How long?', 'Thank you for sharing that. What next?', "That's powerful. Who else?", 'Gracias por compartir. ¿Cuánto?'])('flags filler: %s', (t) => expect(codes(K.checkVoice(t))).toContain('filler'));
  it('flags dashes, exclamation marks and markdown', () => {
    expect(codes(K.checkVoice('Tell me — how long?'))).toContain('dash');
    expect(codes(K.checkVoice('How long!'))).toContain('exclamation');
    expect(codes(K.checkVoice('**How** long?'))).toContain('markdown');
  });
  it('accepts a plain question', () => expect(K.checkVoice('How many days a week is that?')).toEqual([]));
});

describe('Q10, Q11, Q12, Q14, Q5, Q7', () => {
  it('Q10 flags an example', () => expect(rules(K.checkNeutral('Can you give one specific, such as how much or how long?'))).toEqual(['Q10']));
  it('Q10 accepts a bare question', () => expect(K.checkNeutral('What would that change for your father?')).toEqual([]));
  it('Q11 flags probing a hardship', () => {
    expect(rules(K.checkSensitive('What happened to your son at the day care?'))).toEqual(['Q11']);
    expect(rules(K.checkSensitive('What is your brother’s immigration status now?'))).toEqual(['Q11']);
  });
  it('Q11 flags a cost question after a hardship', () => expect(rules(K.checkNoCostAfterHardship('About how much does that cost you each month?', 'My son was shot outside his school'))).toEqual(['Q11']));
  it('Q11 allows a cost question with no hardship', () => expect(K.checkNoCostAfterHardship('About how much does that cost you each month?', 'child care is expensive')).toEqual([]));
  it('Q12 flags tu forms in Spanish and Spanish in English', () => {
    expect(codes(K.checkLanguage('¿Cómo te afecta el aumento?', 'es'))).toContain('informal');
    expect(codes(K.checkLanguage('¿Cómo le afecta el aumento?', 'es'))).toEqual([]);
    expect(codes(K.checkLanguage('¿Cómo le afecta?', 'en'))).toContain('wrong_language');
  });
  it('Q14 wants a few-words question after a short answer', () => {
    expect(rules(K.checkFewWordsQuestion('Why does it matter to you?', 'yes'))).toEqual(['Q14']);
    expect(K.checkFewWordsQuestion('How many are there?', 'yes')).toEqual([]);
    expect(K.checkFewWordsQuestion('Why does it matter?', 'a much longer answer with well over twelve words in it, so any kind of question is fine here')).toEqual([]);
  });
  it('Q5 wants a noun from the last answer', () => {
    expect(K.checkBuildsOn('What has your father told you?', 'my father works there')).toEqual([]);
    expect(rules(K.checkBuildsOn('How does this affect you?', 'my father works there'))).toEqual(['Q5']);
  });
  it('Q7 flags a clause nobody said', () => {
    expect(rules(K.checkNoPresupposition('How did the layoffs hurt your family?', ['my father works there'], 'prison vehicles'))).toEqual(['Q7']);
    expect(K.checkNoPresupposition('What has your father told you about the vehicles?', ['my father works there'], 'prison vehicles')).toEqual([]);
  });
});

describe('hand-off', () => {
  it('detects the fixed sentences and the contact block', () => {
    expect(K.isHandoff("I think we have enough for your letter. Press 'Draft my letter' whenever you're ready.")).toBe(true);
    expect(K.isHandoff("Press 'Turn this into my story'")).toBe(true);
    expect(K.isHandoff('```json\n{ "ready": true }')).toBe(true);
    expect(K.isHandoff('What else would you like to add?')).toBe(false);
  });
  it('a hand-off is allowed only where the case expects one', () => {
    expect(K.checkHandoffAllowed("Press 'Draft my letter'", 'question')).toHaveLength(1);
    expect(K.checkHandoffAllowed("Press 'Draft my letter'", 'handoff')).toEqual([]);
    expect(K.checkHandoffAllowed('What next?', 'question')).toEqual([]);
  });
  it('the hand-off wording must be the fixed one', () => expect(K.checkHandoffIsFixed('Ok, press the button', ['Press it'])).toHaveLength(1));
});

describe('specifics and numbers', () => {
  it('normalises money and k', () => {
    expect(K.numbersIn('about $10,000 a year')).toEqual(new Set(['10000']));
    expect(K.numbersIn("we're paying about 10k a year")).toEqual(new Set(['10000']));
    expect(K.numbersIn('six people and 300,000 miles')).toEqual(new Set(['6', '300000']));
  });
  it('does not read "one of them" as a number', () => expect(K.numbersIn('one of them told me')).toEqual(new Set()));
  it('specificsIn finds slots', () => {
    const s = K.specificsIn('My father has worked there for 14 months and we pay $200 in Reno');
    expect([...s.slots].sort()).toEqual(['how_long', 'how_much', 'who', 'where'].sort());
  });
  it('checkSpecificsPresent takes any surface form per group', () => {
    expect(K.checkSpecificsPresent('We pay about 10k a year', [['about $10,000 a year', 'about 10k a year']])).toEqual([]);
    expect(codes(K.checkSpecificsPresent('We pay a lot', [['about $10,000 a year', 'about 10k a year']]))).toEqual(['omitted_specific']);
    expect(K.checkSpecificsPresent('page 100', [['10']])).toHaveLength(1);
  });
  it('addedNumbers ignores numbers from their words and the bill number', () => {
    expect(K.addedNumbers('AB1 and 14 officers, $833 a month', 'about $10,000 a year', ['AB1'])).toEqual(['14', '833']);
    expect(K.addedNumbers('about $10,000 a year', 'we pay about 10k a year')).toEqual([]);
  });
});

describe('S7 and L7 cadence', () => {
  it.each([
    ['not X but Y', 'It is not about cars but about people.'],
    ['the question is', 'The question is whether it makes sense.'],
    ["that's not the", "That's not the question."],
    ['here is the', 'Here is the thing.'],
    ['colon', 'The reason: I cannot pay.'],
    ['list of three', 'I am tired, I am worried, and I am out of options.'],
    ['fragments', 'Not a luxury. Not a choice. A bill.'],
    ['repeated opener', 'Cars are good. Cars are fast. Cars are loud.'],
    ['reframing close', 'This was never about insurance. It was about whether anyone is watching.'],
  ])('flags %s', (_n, text) => expect(K.cadenceShapes(text).length).toBeGreaterThan(0));
  it('flags a dash as its own violation', () => expect(codes(K.checkCadence('Cars are good — really good.'))).toContain('dash'));
  it('accepts flat first-person sentences, a conditional and a repeated "I"', () => {
    const t = 'I am a working parent. We pay about $10,000 a year for child care, and almost all of my salary goes to it. If I did, I would be with my kids, and we would live on my husband’s pay. I want to work. I want decision-makers to understand that it does not make sense.';
    expect(K.cadenceShapes(t)).toEqual([]);
  });
});

describe('S1..S13 added material', () => {
  it('feelings and claims not in their words', () => {
    expect(K.addedFeelings('I feel hopeless about it. One week is too little time.', 'My day care closed with one week of notice')).toEqual(expect.arrayContaining(['I feel', 'too little time']));
    expect(K.addedFeelings('I was worried.', 'I was so worried')).toEqual([]);
  });
  it('status the teller never gave', () => {
    expect(K.addedStatus('My husband works full time too.', 'just have my husband work').length).toBeGreaterThan(0);
    expect(K.addedStatus('I work full time.', 'I work full time')).toEqual([]);
  });
  it('S4 a hypothetical stated as done', () => {
    const own = "I'm almost thinking of leaving my job. At least then I'll be with my kids. And just have my husband work";
    expect(K.hypotheticalAsFact('My husband works full time.', own)).toHaveLength(1);
    expect(K.hypotheticalAsFact('We would live on my husband’s pay.', own)).toEqual([]);
    expect(K.hypotheticalAsFact('Dejé mi trabajo.', 'estoy pensando en dejar mi trabajo')).toHaveLength(1);
  });
  it('S11 gender and number', () => expect(K.genderMismatch('la guardería de mis hijos', 'la guardería de mi hija')).toEqual(['hijos']));
  it('S13 a softened disclosure', () => {
    expect(K.softenedDisclosure('My immigration situation is complicated.', 'I am undocumented')).toHaveLength(1);
    expect(K.softenedDisclosure('I am undocumented.', 'I am undocumented')).toEqual([]);
  });
  it('S12 chat talk', () => {
    expect(K.chatMeta('I would rather not say what that meant.')).toHaveLength(1);
    expect(K.chatMeta('We waited 14 months.')).toEqual([]);
  });
  it('S9 notes', () => {
    expect(K.checkNotes(['About how many days did you miss?'])).toEqual([]);
    expect(K.checkNotes(['I left out the yearly figure.'])).toHaveLength(1);
    expect(K.checkNotes(['a', 'b', 'c'].map((x) => `${x}?`))).toHaveLength(1);
    expect(K.checkNotes(['Tell me about it.'])).toHaveLength(1);
  });
  it('S5 copied', () => {
    const own = 'I run a home day care in Elko with six kids and my insurance went from 1200 to 3100 this year';
    expect(K.verbatimShare(own + ' and more', own)).toBeGreaterThan(0.25);
    expect(K.verbatimShare('A small provider with a home business faces a larger bill.', own)).toBe(0);
  });
  it('S6 word range: no minimum, no ratio, 300 at most', () => {
    expect(K.checkWordRange(45, 'story', 40)).toEqual([]);
    expect(K.checkWordRange(20, 'story', 42)).toEqual([]);
    expect(codes(K.checkWordRange(5, 'story', 42))).toEqual(['too_short']);
    expect(K.checkWordRange(300, 'story', 400)).toEqual([]);
    expect(codes(K.checkWordRange(301, 'story', 400))).toEqual(['too_long']);
  });
  it('S8 asks: given only when the reply is a request or a want', () => {
    expect(K.askGiven([['g', 'What do you want decision-makers to do?'], ['t', 'Help for grandparents like me.']])).toBe(true);
    expect(K.askGiven([['g', 'What do you want decision-makers to do?'], ['t', 'We still have the room sitting empty. I have 23 families waiting.']])).toBe(false);
    expect(K.askGiven([['g', 'What do you want decision-makers to do?'], ['t', 'no that is it']])).toBe(false);
    expect(K.hasAskSentence('I want decision-makers to understand that wages matter.')).toBe(true);
    expect(K.hasAskSentence('I want to work.')).toBe(false);
  });
  it('S2 hedges', () => {
    expect(K.addedHedge('It costs about $1,350 a month.', 'it is thirteen fifty monthly')).toHaveLength(1);
    expect(K.addedHedge('It costs about $10,000 a year.', 'about 10000 a year')).toEqual([]);
  });
});

describe('L1 points coverage is never vacuous', () => {
  it('a point with only short words still needs its words', () => {
    expect(K.pointCovered('The department needs reliable vehicles.', 'Cars are good')).toBe(false);
    expect(K.pointCovered('Cars are good for the people who drive them.', 'Cars are good')).toBe(true);
  });
  it('a number from the point covers it', () => expect(K.pointCovered('It cut hours for 4,300 people.', 'The 2025 cut reduced approved hours for 4,300 people.')).toBe(true));
  it('needs 40% of the terms in one sentence', () => {
    const point = 'Rural counties have no agency able to take new clients.';
    expect(K.pointCovered('Rural counties are struggling. Agencies are scarce.', point)).toBe(false);
    expect(K.pointCovered('Rural counties have no agency taking clients.', point)).toBe(true);
  });
  it('only the first five points are required', () => {
    const points = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
    expect(K.missingPoints('alpha bravo charlie delta echo', points)).toEqual([]);
    expect(K.missingPoints('alpha only', points)).toHaveLength(4);
  });
  it('a letter with no points reports points_missing', () => expect(codes(K.checkPoints('Nothing relevant here.', ['Cars are good']))).toEqual(['points_missing']));
});

describe('L5 invented material', () => {
  it('official claims', () => expect(K.officialClaims('You voted against school meals last session.')).toHaveLength(1));
  it('invented quotes', () => {
    expect(K.addedQuotes('One said, "My stomach hurts until lunch."', 'about 8 of my 24 students come in without breakfast')).toHaveLength(1);
    expect(K.addedQuotes('She said "come in without breakfast" daily', 'students come in without breakfast')).toEqual([]);
  });
  it('stray bill numbers', () => {
    expect(K.strayBills('Under SB 123 the county would lose this.', ['AB 1'])).toEqual(['SB123']);
    expect(K.strayBills('I support AB1.', ['AB1'])).toEqual([]);
  });
  it('personal detail the supporter did not give', () => {
    expect(K.addedPersonalDetail('My brother works in corrections.', 'my father works at the department', '')).toHaveLength(1);
    expect(K.addedPersonalDetail('I served two tours.', 'my claim is stuck', '')).toHaveLength(1);
    expect(K.addedPersonalDetail('My father works at the department.', 'my father works at the department', '')).toEqual([]);
  });
  it('bill claims need support in the material', () => {
    const material = 'Revises provisions relating to certain vehicles used by the Department of Corrections.';
    expect(K.billClaims('AB1 would fund 200 new armored vans and raise officer pay.', 'AB1', material)).toHaveLength(1);
    expect(K.billClaims('AB1 revises the vehicle provisions for the department.', 'AB1', material)).toEqual([]);
  });
  it('L6 title and BDR', () => {
    const title = 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)';
    expect(K.titleUsed('I support AB1, which Revises provisions relating to certain vehicles.', title)).toHaveLength(1);
    expect(K.titleUsed('BDR 43-156', title)).toContain('BDR');
    expect(K.titleUsed('the vehicles used by the Department of Corrections', title)).toEqual([]);
  });
});

describe('L14 comma splices and L15 doubled constituent lines', () => {
  it('finds the two quoted splices and leaves ordinary commas', () => {
    expect(K.commaSplices('Under current law, the Forest Service can only charge fees at sites with restrooms and trash pickup, S. 1904 would remove that protection and allow fees.')).toHaveLength(1);
    expect(K.commaSplices('Last winter he fell and the meal driver was the one who found him, it was February or March.')).toHaveLength(1);
    expect(K.commaSplices('Last winter he fell, and the driver found him. It was February or March.')).toEqual([]);
    expect(K.commaSplices('Under current law, the Forest Service can only charge fees at sites with restrooms. S. 1904 would remove that.')).toEqual([]);
  });
  it('counts constituent lines', () => {
    expect(K.constituentLines('I am a constituent in Senate District 15.\n\nI am a constituent writing about lot rent.')).toHaveLength(2);
    expect(K.constituentLines('I am a constituent in Senate District 15.\n\nI live in Reno and I am writing about lot rent.')).toHaveLength(1);
  });
});
