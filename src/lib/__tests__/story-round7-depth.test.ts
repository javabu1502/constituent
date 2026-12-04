import { describe, it, expect } from 'vitest';
import { storyGuideTurn, type Complete } from '../story-guide-turn';
import { centralAlreadyAsked, checkReply, deathsIn, presentTenseAboutDead } from '../story-guide-guards';
import { titleProblems, absenceClaims, isChatTalk } from '../story-faithful';
import { dropAbsenceFromTitle, repairDraft, badSentences } from '../story-draft-check';
import { composeStory } from '../story-compose';
import { draftHasAsk, restoredAskText, tellerAskOnly } from '../story-ask';
import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';
import { JUDGE_SYSTEM } from '../story-guide-prompt';

const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us about a time.');
const campaign = {
  headline: 'Share your rural highway safety story',
  description: 'Stories about crashes on two-lane rural highways.',
  story_prompt: 'Tell us about a time a crash on a rural highway affected you or your family.',
  usage_statement: null,
  language: 'en' as const,
};
const json = (q: string) => JSON.stringify({ question: q, assumes: null });
const seqOf = (lines: string[]) => {
  const seen: string[] = [];
  let n = 0;
  const complete: Complete = async (blocks) => {
    seen.push(blocks.map((b) => b.text).join('\n'));
    return lines[Math.min(n++, lines.length - 1)];
  };
  return { complete, seen };
};

// The round-seven father, from the transcript.
const FATHER = [
  GREETING,
  t('My daughter was killed on US 50 in 2023 when a pickup crossed the center line and hit her car.'),
  g('How did you find out about the crash?'),
  t("I got a call from the Nevada Highway Patrol. They told me there'd been a fatal crash and my daughter was involved."),
  g('What happened in the days and weeks after that call?'),
  t("I don't remember all of it clearly. We had to make arrangements, notify family, go through the worst days of our lives."),
];

describe('a question about "now" is never about someone who died', () => {
  it('reads who died from what the teller said', () => {
    expect(deathsIn(FATHER)).toEqual(['your daughter']);
    expect(deathsIn([GREETING, t('I left UNR one semester short of my degree after my dad died and the survivor benefits stopped.')])).toEqual(['your dad']);
    expect(deathsIn([GREETING, t('Mi hijo murió en 2023.')])).toEqual(['su hijo']);
    expect(deathsIn([GREETING, t('My phone died and my daughter is in fifth grade.')])).toEqual([]);
  });

  it.each([
    "What is your daughter's situation now?",
    'How is your daughter doing these days?',
    'Where is your daughter living now?',
  ])('rejects the quoted fault, as a hard guard: %s', (q) => {
    const v = checkReply(q, { messages: FATHER, lang: 'en' });
    expect(v.some((x) => x.guard === 'e' && x.tier === 'safety')).toBe(true);
  });

  it.each([
    'What happened in the days after your daughter was killed?',
    'What did your family have to do after the crash?',
    'What had the state done about that stretch of road?',
    'What do you remember about your daughter?',
  ])('still allows a plain question about what happened: %s', (q) => {
    expect(presentTenseAboutDead(q, deathsIn(FATHER))).toBeNull();
    expect(checkReply(q, { messages: FATHER, lang: 'en' }).some((x) => x.guard === 'e')).toBe(false);
  });

  it('does not fire when nobody died: a living daughter has a situation now', () => {
    const living = [GREETING, t('My daughter has a disability and the bus is late.')];
    expect(checkReply("What is your daughter's situation now?", { messages: living, lang: 'en' }).some((x) => x.guard === 'e')).toBe(false);
  });

  it('Spanish: su hija ahora', () => {
    expect(presentTenseAboutDead('¿Cómo está su hija ahora?', ['su hija'])).toBe('su hija');
  });

  it('a model line asking it is never sent, and the hint names the death and who', async () => {
    const { complete, seen } = seqOf([json("What is your daughter's situation now?"), json("What is your daughter's situation these days?"), json("How is your daughter doing now?")]);
    const judge = async () => '{"enough": false, "next": "where things stand now", "central": null, "about": null}';
    const r = await storyGuideTurn({ campaign, topic: 'rural highway safety', messages: FATHER, complete, judge });
    expect(r.reply).not.toMatch(/daughter/i);
    expect(r.hits.some((h) => h.guard === 'e')).toBe(true);
    // the hint the model saw says a death was stated and about whom
    expect(seen[0]).toMatch(/where things stand now \(for the teller and the people still living; they said your daughter died/);
    expect(seen[0]).toMatch(/They said someone died: your daughter/);
  });

  it('the guide and judge prompts say it', () => {
    expect(JUDGE_SYSTEM).toMatch(/Never ask where things stand for a person who died/);
  });
});

describe('the central fact is asked before the ask, and once more after it when the judge never said enough', () => {
  const JUDGE_CENTRAL = async () => '{"enough": false, "next": "what it cost", "central": "what the inhaler cost without coverage", "about": "the inhaler"}';
  const base = [
    GREETING,
    t('they dropped my medicaid'),
    g('When did that happen?'),
    t('found out at the pharmacy in april'),
    g('What happened at the pharmacy?'),
    t('went without the inhaler for five weeks and it was too much to carry on my own for a while there honestly'),
  ];

  it('tells the wording call this is the thing to ask next, with their phrase', async () => {
    const { complete, seen } = seqOf([json('What did the inhaler cost you without coverage?')]);
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: base, complete, judge: JUDGE_CENTRAL });
    expect(r.kind).toBe('question');
    expect(r.judged?.central).toBe('what the inhaler cost without coverage');
    expect(r.judged?.about).toBe('the inhaler');
    expect(seen[0]).toContain('THE NEXT THING TO ASK ABOUT: what the inhaler cost without coverage');
    expect(seen[0]).toContain('"the inhaler"');
  });

  it('judge "enough" with a central fact still open is not enough: the question, not the ask', async () => {
    const enoughButCentral = async () => '{"enough": true, "next": null, "central": "what the inhaler cost without coverage", "about": "the inhaler"}';
    const long = [...base.slice(0, 5), t('went without the inhaler for five weeks. ' + Array.from({ length: 70 }, () => 'and').join(' '))];
    const { complete } = seqOf([json('What did the inhaler cost you without coverage?')]);
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: long, complete, judge: enoughButCentral });
    expect(r.kind).toBe('question');
    expect(r.reply).toMatch(/inhaler cost/);
  });

  it('the judge runs from the second answer on, not only at the draft floor', async () => {
    const early = [GREETING, t('they dropped my medicaid'), g('When did that happen?'), t('in april')];
    const { complete } = seqOf([json('What happened at the pharmacy?')]);
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: early, complete, judge: JUDGE_CENTRAL });
    expect(r.calls.judge).toBe(1);
  });

  it('the ceiling still wins: a central fact never pushes past it', async () => {
    const eight = [GREETING, t('they dropped my medicaid')];
    for (let i = 0; i < 8; i++) eight.push(g(`Question number ${i + 1} about thing${i}?`), t('ok'));
    const { complete } = seqOf([json('What did it cost?')]);
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: eight, complete, judge: JUDGE_CENTRAL });
    expect(['ask', 'close', 'say']).toContain(r.kind);
  });

  const withAsk = (reply: string) => [
    GREETING,
    t('they dropped my medicaid. the renewal form went to my old address. ' + Array.from({ length: 55 }, () => 'and').join(' ') + ' it took five weeks to get back on'),
    g('What happened at the pharmacy?'),
    t('I went without for five weeks and ended up in urgent care once.'),
    g('How did you get back on?'),
    t('I called the state and fixed my address.'),
    g('What do you want decision-makers to understand or do about Medicaid renewal paperwork?'),
    t(reply),
  ];

  it('after the ask is answered and the judge never said enough: one more story question, "One more question." because it is the last', async () => {
    const { complete } = seqOf([json('What did the inhaler cost you without coverage?')]);
    const msgs = withAsk('call or text before dropping someone');
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: msgs, complete, judge: JUDGE_CENTRAL });
    expect(r.kind).toBe('question');
    expect(r.reply).toBe('One more question. What did the inhaler cost you without coverage?');
    // and once that is answered the interview closes, whatever the judge says
    const closed = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: [...msgs, g(r.reply), t('287 dollars')], complete, judge: JUDGE_CENTRAL });
    expect(closed.kind).toBe('close');
  });

  it('after the ask, a judge that says enough closes at once', async () => {
    const { complete } = seqOf([json('never used')]);
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: withAsk('call or text before dropping someone'), complete, judge: async () => '{"enough": true, "next": null, "central": null, "about": null}' });
    expect(r.kind).toBe('close');
    expect(r.closeReason).toBe('ask_answered');
  });

  it('a failed judge after the ask closes', async () => {
    const { complete } = seqOf([json('never used')]);
    const r = await storyGuideTurn({ campaign, topic: 'Medicaid renewal', messages: withAsk('call or text before dropping someone'), complete, judge: async () => { throw new Error('timeout'); } });
    expect(r.kind).toBe('close');
  });
});

describe('a central fact the guide already asked is not asked again', () => {
  const asked = ['What was the survivor benefit covering for you each month before it stopped?', 'What did you do without the inhaler?'];
  it('the round-seven repeat is caught, a different fact is not', () => {
    expect(centralAlreadyAsked('what the benefit was covering', asked)).toBe(true);
    expect(centralAlreadyAsked('what the inhaler cost without coverage', asked)).toBe(false);
    expect(centralAlreadyAsked('who decided to stop the benefits', asked)).toBe(false);
  });
  it('the turn then goes on without it: a judge that repeats it gets the ordinary hint', async () => {
    const repeat = async () => '{"enough": false, "next": "where things stand now", "central": "what the benefit was covering", "about": "the benefits"}';
    const msgs = [GREETING, t('I left UNR 15 credits short after the benefits stopped.'), g(asked[0]), t('about 4,100 a semester'), g('What happened next?'), t('I owe 18,400 in loans now, and I work at a parts counter for 19 dollars an hour, with the loan bills coming every month since.')];
    const { complete, seen } = seqOf([json('What did you do about the loan bills?')]);
    const r = await storyGuideTurn({ campaign, topic: 'paying for college', messages: msgs, complete, judge: repeat });
    expect(r.judged?.central).toBeNull();
    expect(seen[0]).not.toContain('THE NEXT THING TO ASK ABOUT');
  });
});

describe('the teller\'s ask is never deleted or shortened by code', () => {
  const college = [
    'I left UNR one semester short of my degree after my dad died and the survivor benefits I was using for tuition stopped.',
    "I was 15 credits short and couldn't afford to finish that semester, so I had to leave.",
    "I'm sorry, I brought up my dad and I wish I hadn't. My mom reads everything with my name on it. I'd like this to be about the money and the degree, not about him.",
    "I owe $18,400 in student loans for a degree I don't have, and the university won't release my transcript until I pay off a $1,150 balance first.",
    'Let people who are within a semester of finishing come back and finish without paying off the old balance first. That way students like me could actually complete their degree instead of being stuck with debt and nothing to show for it.',
  ];
  const ASK_SENT = 'I want people who are within a semester of finishing to be able to come back and finish without paying off the old balance first, so that students like me could actually complete their degree instead of being stuck with debt and nothing to show for it.';
  const body = `I left college one semester short of my degree. I was 15 credits away from finishing.\n\nNow I owe $18,400 in student loans for a degree I don't have. The university won't release my transcript until I pay off a $1,150 balance first.\n\n${ASK_SENT}`;
  const ask = college[4];

  it('a "so that" in the ask is not flagged, and repair keeps it whole', () => {
    expect(badSentences(body, college.join('\n'), { gaveAsk: true, askText: ask }).map((b) => b.sentence)).not.toContain(ASK_SENT);
    const fixed = repairDraft('15 credits short, $18,400 in debt, and no degree to show for it', body, college, { gaveAsk: true, askText: ask });
    expect(fixed.body).toContain(ASK_SENT);
    expect(fixed.removed).toEqual([]);
  });

  it('even a flagged ask sentence is kept when it restates the ask', () => {
    const odd = body.replace('so that students', 'which means students');
    const fixed = repairDraft('', odd, college, { gaveAsk: true, askText: ask });
    expect(fixed.body).toContain('which means students like me could actually complete their degree');
  });

  it('end to end: the first draft passes and the ask survives whole', async () => {
    const msgs = [
      GREETING, t(college[0]), g('What happened at UNR?'), t(college[1]), g('What did you do after?'), t(college[2]), g('Where do things stand?'), t(college[3]),
      g('What do you want decision-makers to understand or do about paying for college?'), t(college[4]),
    ];
    let calls = 0;
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['paying for college'], complete: async () => (calls++, JSON.stringify({ title: '15 credits short, $18,400 in debt, and no degree to show for it', body, notes: [] })) });
    expect(r.ok && r.body).toContain(ASK_SENT);
    expect(calls).toBe(1);
  });

  it('if the draft has none, the ask is restored in their words after every check', async () => {
    const msgs = [GREETING, t(college[0]), g('?'), t(college[3]), g('What do you want decision-makers to understand or do about paying for college?'), t(college[4])];
    const noAsk = body.replace(ASK_SENT, '').trim();
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['paying for college'], complete: async () => JSON.stringify({ title: 'Debt and no degree', body: noAsk, notes: [] }) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body.startsWith(noAsk)).toBe(true);
      expect(r.body).toContain('I want decision-makers to let people who are within a semester of finishing come back and finish without paying off the old balance first.');
      expect(r.body).toContain('That way students like me could actually complete their degree');
      expect(r.log.join(' ')).toMatch(/restored the ask/);
    }
  });

  it('nothing is restored when the teller gave no ask', async () => {
    const msgs = [GREETING, t(college[0]), g('?'), t(college[3]), g('What do you want decision-makers to understand or do about paying for college?'), t('I really have no answer.')];
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['paying for college'], complete: async () => JSON.stringify({ title: 'Debt and no degree', body: 'I owe $18,400 in student loans for a degree I do not have.', notes: [] }) });
    expect(r.ok && r.log.join(' ')).not.toMatch(/restored/);
  });

  it('draftHasAsk and restoredAskText', () => {
    expect(draftHasAsk(body, ask)).toBe(true);
    expect(draftHasAsk(body.replace(ASK_SENT, ''), ask)).toBe(false);
    expect(restoredAskText('Que hagan examen de la vista en la escuela cada año')).toBe('Quiero que hagan examen de la vista en la escuela cada año');
    expect(tellerAskOnly([GREETING, t('We closed our room in March. I want legislators to fund more slots. The bill is 900.')])).toBe('I want legislators to fund more slots.');
  });
});

describe('a sentence with the teller\'s own number or fact is never removed as chat', () => {
  const teller = 'I do not drive since my seizures started, so that is two days and about $300. I skipped the October visit and ran out of my medication for eleven days.';
  it('"I skipped the October visit and ran out of my medication for eleven days"', () => {
    const s = 'I skipped the October visit and ran out of my medication for eleven days.';
    expect(isChatTalk(s, teller)).toBe(false);
    expect(isChatTalk(s)).toBe(false);
    expect(badSentences(`I live in Eureka. ${s} I want insurers to stop it.`, teller, { gaveAsk: true, askText: 'I want insurers to stop it.' }).map((b) => b.sentence)).not.toContain(s);
  });
  it('real chat is still chat, unless it carries their number', () => {
    expect(isChatTalk("I'd rather not say what I make.", teller)).toBe(true);
    expect(isChatTalk('I skipped that question.', teller)).toBe(true);
    expect(isChatTalk("I'd rather not say, it was eleven days.", teller)).toBe(false);
  });
  it('end to end: the sentence stays in the draft, and the retry does not name it', async () => {
    const msgs = [GREETING, t(`I live in Eureka, 240 miles from my psychiatrist in Reno. ${teller} I want the legislature to stop insurers from requiring an in-person visit when the nearest doctor is more than 100 miles away.`)];
    const body = 'I live in Eureka, 240 miles from my psychiatrist in Reno. I do not drive since my seizures started, so that is two days and about $300. I skipped the October visit and ran out of my medication for eleven days. I want the legislature to stop insurers from requiring an in-person visit when the nearest doctor is more than 100 miles away.';
    const prompts: string[] = [];
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['telehealth'], complete: async (blocks) => (prompts.push(blocks.map((b) => b.text).join('\n')), JSON.stringify({ title: '240 miles from my psychiatrist', body, notes: [] })) });
    expect(r.ok && r.body).toContain('ran out of my medication for eleven days');
    expect(prompts.join('\n')).not.toMatch(/chat with the guide/);
  });
});

describe('title numbers: true money, rates and number words are not rejected', () => {
  const bill = ['We got a bill for a helicopter ride after my son wrecked his dirt bike.', 'The bill was 52,000 dollars and my insurance paid 9,400.'];
  const topic = new Set(['air', 'ambulance', 'bill', 'story', 'affect', 'family']);
  it('"$52,000" with their "52,000 dollars"', () => {
    expect(titleProblems('A $52,000 helicopter bill sent my family to collections', bill, topic)).toEqual([]);
  });
  const hoa = ['my hoa fined me for the ramp i built for my wife', 'the fine is one hundred dollars a week and is now twenty three hundred'];
  it('"$100 a week" with their "one hundred dollars a week"', () => {
    expect(titleProblems("My HOA fined me $100 a week for my wife's wheelchair ramp", hoa, new Set(['homeowner', 'associ', 'rule', 'fine']))).toEqual([]);
    expect(titleProblems("My HOA fined me $100 a week for my wife's wheelchair ramp", hoa)).toEqual([]);
  });
  const ms = ['I have multiple sclerosis and my insurance made me fail two cheaper drugs before it would cover the one my neurologist prescribed.', 'It took nine months to get through both drugs before the neurologist\'s choice was approved in the tenth month.'];
  it('"two" is not a quoted number just because "would" is later in the sentence', () => {
    expect(titleProblems('My insurer made me fail two drugs before covering my neurologist\'s choice', ms)).toEqual([]);
  });
  it('"Nine months" with their "nine months", and a paraphrase of the drug', () => {
    expect(titleProblems('Nine months on cheaper drugs before my neurologist\'s choice was approved', ms)).toEqual([]);
  });
  it('still caught: "nine weeks" given as what they were told, "19 months" as what should be, and a number moved to another event', () => {
    const bed = ['My son overdosed and died while he was on the waiting list for a treatment bed.', 'He was on the list for six weeks, but they told him the wait would be nine weeks when he first asked for help in January.'];
    expect(titleProblems('My son died waiting nine weeks for a treatment bed', bed).join()).toMatch(/nine weeks/);
    const dialysis = ['My husband Ray applied for disability in 2023. He died last March, still waiting for his hearing.', 'Nobody on dialysis should wait 19 months for a hearing. People that sick need to be moved to the front of the line.'];
    expect(titleProblems('My husband died waiting 19 months for his disability hearing', dialysis).join()).toMatch(/19 months/);
    expect(titleProblems('A $9,400 helicopter bill sent my family to collections', bill).length).toBeGreaterThan(0);
  });
});

describe('titles from the after-fix runs', () => {
  const water = ['the city shut off our water in july', 'Yes, I was behind on a bill.', 'I owed one hundred eighty six dollars.', 'We hauled water from my sister\'s house in jugs.', 'The water was off for six days.', 'I had to pay the one hundred eighty six dollars plus a seventy five dollar reconnection fee.'];
  it('"over $186" answers "I owed one hundred eighty six dollars"; "without notice or a payment plan" is added', () => {
    expect(titleProblems('City shut off our water over $186 in July', water, new Set(['water', 'shutoff']))).toEqual([]);
    expect(titleProblems('City shut off our water over $186 without notice or a payment plan', water).join()).toMatch(/without notice/);
  });
  const bus = ['My son uses a wheelchair and the lift bus has not shown up at his stop eleven times this fall.', 'I\'ve used 31 hours of unpaid time this fall because of it.'];
  it('"no-shows" is a word, not an absence', () => {
    expect(titleProblems('Lift bus no-shows have cost me 31 hours of unpaid work this fall', bus)).toEqual([]);
    expect(absenceClaims('Lift bus no-shows have cost me 31 unpaid hours', bus.join('\n'))).toEqual([]);
  });
});

describe('a title may not add "without warning" or "nadie lo sabía"', () => {
  const medicaid = ['they dropped my medicaid', 'found out at the pharmacy in april', 'went without the inhaler for five weeks'];
  const lentes = ['mi hijo no tenía lentes y no veía el pizarrón', 'tenía malas notas en lectura', 'nadie le hizo examen de la vista en la escuela en dos años'];
  it('flags the added absence', () => {
    expect(titleProblems('My Medicaid was dropped without warning, and I lost my inhaler', medicaid).join()).toMatch(/without warning/);
    expect(titleProblems('Mi hijo de siete años no veía el pizarrón y nadie lo sabía', lentes).join()).toMatch(/nadie lo/);
    expect(titleProblems('Mi hijo no tenía lentes y la escuela no avisó', lentes).join()).toBe('');
    expect(absenceClaims('Dropped with no notice', medicaid.join('\n')).filter((c) => !c.supported).length).toBe(1);
  });
  it('does not flag an absence the teller said, or a plain negation', () => {
    expect(titleProblems('I went without the inhaler for five weeks', medicaid)).toEqual([]);
    expect(titleProblems('Mi hijo no veía el pizarrón', lentes)).toEqual([]);
    expect(titleProblems('Nadie le hizo examen de la vista a mi hijo en dos años', lentes)).toEqual([]);
    expect(titleProblems('15 credits short, $18,400 in debt, and no degree to show for it', ['I was 15 credits short.', 'I owe $18,400 in student loans for a degree I do not have.'])).toEqual([]);
    expect(titleProblems('No longer able to work', ['I can not work now'])).toEqual([]);
  });
  it('drops the clause when the title stays grammatical; otherwise falls back', () => {
    expect(dropAbsenceFromTitle('My Medicaid was dropped without warning, and I lost my inhaler', medicaid.join('\n'))).toBe('My Medicaid was dropped, and I lost my inhaler');
    expect(dropAbsenceFromTitle('Mi hijo de siete años no veía el pizarrón y nadie lo sabía', lentes.join('\n'))).toBe('Mi hijo de siete años no veía el pizarrón');
    expect(dropAbsenceFromTitle('Without warning', medicaid.join('\n'))).toBeNull();
    const r = repairDraft('Dropped without warning', 'I found out in April.', medicaid, {});
    expect(r.titleReplaced).toBe(true);
    expect(r.title).not.toMatch(/without warning/);
  });
  it('repair keeps the model title minus the clause, and never touches a true title', () => {
    const r = repairDraft('My Medicaid was dropped without warning, and I lost my inhaler', 'I found out in April.', medicaid, {});
    expect(r.title).toBe('My Medicaid was dropped, and I lost my inhaler');
    const same = repairDraft('I went without the inhaler for five weeks', 'I found out in April.', medicaid, {});
    expect(same.title).toBe('I went without the inhaler for five weeks');
    expect(same.titleReplaced).toBe(false);
  });
  it('compose retries once with it named, then drops the clause', async () => {
    const msgs = [GREETING, t(medicaid[0]), g('When?'), t(medicaid[1]), g('What then?'), t(medicaid[2] + ' and I ended up in urgent care once')];
    const prompts: string[] = [];
    const r = await composeStory({
      messages: msgs, language: 'en', topic: ['Medicaid'],
      complete: async (blocks) => (prompts.push(blocks.map((b) => b.text).join('\n')), JSON.stringify({ title: 'My Medicaid was dropped without warning, and I lost my inhaler', body: 'My Medicaid was dropped. I found out at the pharmacy in April. I went without the inhaler for five weeks and I ended up in urgent care once.', notes: [] })),
    });
    expect(prompts.length).toBe(2);
    expect(prompts[1]).toMatch(/the title adds "without warning"/);
    expect(r.ok && r.title).toBe('My Medicaid was dropped, and I lost my inhaler');
  });
  it('the title prompt gives the two wrong forms', () => {
    expect(STORY_COMPOSE_PROMPT).toMatch(/without warning/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/nadie lo sabía/);
  });
});

describe('pulled-back content: details that reveal it are out too', () => {
  it('the compose prompt says so', () => {
    expect(STORY_COMPOSE_PROMPT).toMatch(/survivor benefits/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/leaves it out of the body as well as the title, and it also leaves out the details that would reveal it/);
  });
  it('and the per-story note repeats it for the body when they pulled back', async () => {
    const msgs = [GREETING, t('I left UNR after my dad died.'), g('What happened at UNR?'), t('I was 15 credits short.'), g('What happened after your dad died?'), t("I'd rather not talk about that."), g('How much do you owe?'), t('I owe $18,400.')];
    const prompts: string[] = [];
    await composeStory({ messages: msgs, language: 'en', topic: ['college'], complete: async (b) => (prompts.push(b.map((x) => x.text).join('\n')), JSON.stringify({ title: '15 credits short and $18,400 in debt', body: 'I was 15 credits short of my degree. I owe $18,400.', notes: [] })) });
    expect(prompts[0]).toMatch(/The body leaves out the same hardship and any word that would reveal it/);
  });
});
