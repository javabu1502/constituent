import { describe, it, expect } from 'vitest';
import { storyGuideTurn, type Complete } from '../story-guide-turn';
import { checkReply, dontKnowQuestions, isDontKnow, twoDontKnows, deathsIn, presentTenseAboutDead } from '../story-guide-guards';
import { titleProblems, absenceClaims, isChatTalk } from '../story-faithful';
import { dropAbsenceFromTitle, repairDraft, badSentences } from '../story-draft-check';
import { composeStory } from '../story-compose';
import { draftHasAsk, restoredAskText, tellerAskOnly } from '../story-ask';
import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';
import { JUDGE_SYSTEM } from '../story-guide-prompt';
import { CLOSING_EN } from '../story-guide-turn';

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
    const judge = async () => '{"enough": false, "next": "where things stand now"}';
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

describe('the crisis line is for danger now, not for a story', () => {
  const run = (text: string, answer: string | null, extra: { role: string; content: string }[] = []) => {
    let asked = 0;
    const { complete } = seqOf([json('What did you do about it?')]);
    const judge = async (system: string) => {
      if (/word pattern flagged/.test(system)) { asked++; if (answer === 'throw') throw new Error('timeout'); return answer ?? 'not json'; }
      return '{"enough": false, "next": null}';
    };
    return storyGuideTurn({ campaign, topic: 'caregiving', messages: [GREETING, ...extra, t(text)], complete, judge }).then((r) => ({ r, asked }));
  };
  const CAREGIVER = 'My mother has Alzheimer\'s. Last month she hit me when she did not know who I was, and I had to find respite care.';
  it('the caregiver sentence: a pattern hit, the check says story, so the interview goes on', async () => {
    const { r, asked } = await run(CAREGIVER, '{"danger": false}');
    expect(asked).toBe(1);
    expect(r.kind).toBe('question');
    expect(r.reply).toBe('What did you do about it?');
  });
  it('a past assault is a story', async () => {
    const { r } = await run('Years ago he beat me and I left. That is why I needed the shelter.', '{"danger": false}');
    expect(r.kind).toBe('question');
  });
  it('present danger sends the line, and the next turn can still continue', async () => {
    const { r } = await run('he is outside my door right now and he is going to hurt me', '{"danger": true}');
    expect(r.kind).toBe('crisis');
    expect(r.reply).toMatch(/988/);
    expect(r.reply).toMatch(/come back whenever you are ready/);
  });
  it('a self-harm statement sends the line', async () => {
    expect((await run('I want to kill myself', '{"danger": true}')).r.kind).toBe('crisis');
  });
  it('Spanish: a story is a story, danger is danger', async () => {
    expect((await run('Mi mamá tiene Alzheimer y me pega cuando no sabe quién soy.', '{"danger": false}')).r.kind).toBe('question');
    const d = await run('Mi esposo me quiere matar y está afuera ahorita.', '{"danger": true}');
    expect(d.r.kind).toBe('crisis');
    expect(d.r.reply).toMatch(/988/);
  });
  it('a failed or malformed check sends the line (the safe side)', async () => {
    expect((await run('I want to kill myself', 'throw')).r.kind).toBe('crisis');
    expect((await run('I want to kill myself', null)).r.kind).toBe('crisis');
  });
  it('no pattern, no check call', async () => {
    const { r, asked } = await run('My mother has Alzheimer\'s and needs care.', null);
    expect(asked).toBe(0);
    expect(r.kind).toBe('question');
  });
  it('after a line, the next message is an ordinary turn', async () => {
    const { complete } = seqOf([json('What did you do about it?')]);
    const r = await storyGuideTurn({ campaign, topic: 'caregiving', messages: [GREETING, t('I want to kill myself'), g('If you are thinking about hurting yourself, call 988.'), t('I am safe. My mother has Alzheimer\'s and the care costs 900 a month.')], complete, judge: async () => '{"enough": false, "next": null}' });
    expect(r.kind).toBe('question');
  });
});

describe('"I don\'t know" twice in a row ends the story questions; the same thing is never asked again', () => {
  const base = [GREETING, t('The water was shut off in July for a bill.'), g('How long had you been behind?'), t('I do not know.'), g('What notice did the city give?'), t("I don't remember.")];
  it('detects it in both languages', () => {
    for (const x of ["I don't know", 'I do not remember', 'no sé', 'no me acuerdo', 'not sure', 'no lo sé']) expect(isDontKnow(x), x).toBe(true);
    expect(isDontKnow("I don't know how we got through it, but my sister hauled water for six days in jugs and I paid 186")).toBe(false);
    expect(twoDontKnows(base)).toBe(true);
    expect(twoDontKnows(base.slice(0, 4))).toBe(false);
  });
  it('goes to the ask, then closes', async () => {
    const { complete } = seqOf([json('never used')]);
    const msgs = [...base.slice(0, 1), t('The water was shut off in July for a bill of 186 dollars and it was off six days while we hauled water from my sister house in jugs, two kids at home, and I work nights at a nursing home so it was hard to manage all of it.'), ...base.slice(2)];
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: msgs, complete, judge: async () => '{"enough": false, "next": null}' });
    expect(r.kind).toBe('ask');
    // the ask already asked: the close follows
    const asked = [...msgs, g(r.reply), t('Call us first.')];
    expect(twoDontKnows(asked)).toBe(false);
    expect(twoDontKnows([...msgs, g('?'), t('no sé'), g('?'), t('no me acuerdo')])).toBe(true);
  });
  it('one "I don\'t know" is only one: the questions go on, and the unanswerable one is named as never to ask again', async () => {
    const one = base.slice(0, 4);
    expect(dontKnowQuestions(one)).toEqual(['How long had you been behind?']);
    const { complete, seen } = seqOf([json('What did the city tell you?')]);
    const r = await storyGuideTurn({ campaign, topic: 'water shutoffs', messages: one, complete });
    expect(r.kind).toBe('question');
    expect(seen[0]).toContain('- How long had you been behind?');
  });
  it('a hard guard: the same thing in other words after a "don\'t know" is rejected', () => {
    const m = base.slice(0, 4);
    expect(checkReply('How long were you behind on the bill?', { messages: m, lang: 'en' }).some((v) => v.guard === 'c' && v.tier === 'safety')).toBe(true);
    expect(checkReply('What happened when the water went off?', { messages: m, lang: 'en' }).some((v) => v.guard === 'c')).toBe(false);
  });
});

describe('no arithmetic, a guess stays a guess', () => {
  it('the guide prompt forbids asking for totals and projections; the compose prompt keeps a guess a guess', async () => {
    const { buildGuideBlocks } = await import('../story-guide-prompt');
    const text = buildGuideBlocks({ headline: 'x', description: 'y', story_prompt: 'z', usage_statement: null }, { asked: [], declined: [], facts: [], words: 10, left: 3, terse: false, hardship: false, hint: null, lang: 'en' }).map((b) => b.text).join('\n');
    expect(text).toMatch(/Never ask them to add up, total, multiply or project a figure/);
    expect(text).toMatch(/cause or who decided, how long they waited, or the price/);
    expect(text).toMatch(/do not ask the teller to narrate the event itself/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/by my guess/);
  });
});

describe('a title number bound by another unit word', () => {
  it('"No day off in three years" with "a full day off in three years"', () => {
    const m = ['I left my bookkeeping job three years ago when she moved in with me.', "I haven't had a full day off in three years. I sleep in a chair by her door.", 'the state program has a 14 month waiting list'];
    expect(titleProblems('No day off in three years, and a 14-month wait for respite care', m, new Set(['famili', 'caregiv']))).toEqual([]);
    expect(titleProblems('Infant room closed four months', ['We closed our infant room in September.', 'I had two openings posted for four months.']).length).toBeGreaterThan(0);
  });
});
