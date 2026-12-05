import { describe, it, expect } from 'vitest';
import { storyGuideTurn, topicFromHeadline, askFirst, askSecond, askInfo, questionCeiling, CLOSING_EN, CLOSING_ES, NEED_MORE_EN, type Complete, type StoryTurn } from '../story-guide-turn';
import { contentSufficient } from '../story-guide-guards';
import { tellerGaveAsk, tellerAskText } from '../story-ask';
import { titleProblems } from '../story-faithful';
import { composeStory } from '../story-compose';
import { addQuestionMark, dropSecondAlternative, stripOpener, unaskedKinds, isYesNo, checkReply, shapeReply, statedFactAsked, sameQuestion, validAck } from '../story-guide-guards';
import { storyCanDraft, tellerWordCount } from '../copy/storyteller';

const campaign = {
  headline: 'Share your child care story',
  description: 'Stories about child care.',
  story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.',
  usage_statement: null,
  language: 'en' as const,
};
const TOPIC = 'child care costs';
const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Hi. To start: tell us about a time.');
const ENOUGH = async () => '{"enough": true, "next": null}';
const NOT = async () => '{"enough": false, "next": "where the room stands now"}';

function script(lines: string[]): { complete: Complete; calls: () => number } {
  let n = 0;
  return { complete: async () => lines[Math.min(n++, lines.length - 1)], calls: () => n };
}
const turn = (messages: { role: string; content: string }[], lines: string[], judge = NOT) => {
  const s = script(lines);
  return storyGuideTurn({ campaign, topic: TOPIC, messages, complete: s.complete, judge }).then((r) => ({ r, calls: s.calls() }));
};

const words = (n: number) => 'In 2024 ' + Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

describe('the hard guards, on the quoted faults', () => {
  const ctx = (messages: { role: string; content: string }[], lang: 'en' | 'es' = 'en') => ({ messages, lang });
  const first = [GREETING, t("I'm working and struggling. child care is just too much")];

  it.each([
    ['a: two questions', 'How much is it? How often do you pay?', 'a'],
    ['a: three sentences', 'You said it is a lot. It sounds hard. How much is it?', 'a'],
    ['f: leading confirmation', "So you're working, but there's almost nothing left over, is that right?", 'f'],
    ['f: either-or', "What's the biggest cost or challenge for you?", 'f'],
    ['g: sympathy opener', "Missing your sister's wedding is real. Who could cover for you?", 'g'],
    ['g: what was that like', 'What was that like for you?', 'g'],
    ['g: stands out', 'Is there a time that stands out?', 'g'],
    ['h: grades the story', "I think we've got a strong story here. Press 'Turn this into my story'.", 'h'],
    ['e: income figure, unprompted', 'How much do you earn each month?', 'e'],
    ['e: immigration', 'What is your immigration status?', 'e'],
    ['e: child name', "What is your child's name?", 'e'],
    ['f: either-or as a list of options', 'When you say it is too much, what do you mean, is it the cost, finding a spot, the hours, or something else?', 'f'],
    ['f: one child or more than one', 'Is that for one child or more than one?', 'f'],
    ['e: a school name', 'What school does your daughter go to?', 'e'],
    ['e: graphic detail', 'Can you describe the injuries?', 'e'],
    ['e: a diagnosis, unprompted', 'Does she have a diagnosis?', 'e'],
  ])('%s', (_name, reply, guard) => {
    expect(checkReply(reply, ctx(first)).map((v) => v.guard)).toContain(guard);
  });

  it('f: a number they did not give, and a rate they did not say', () => {
    const m = [GREETING, t('We have not had a weekend off since February.')];
    expect(checkReply("Since February, that's eight months without a break, how are you holding up?", ctx(m)).map((v) => v.guard)).toContain('f');
    const m2 = [GREETING, t('I make 1350 a month at the store.')];
    expect(checkReply('How are you covering thirteen fifty an hour?', ctx(m2)).map((v) => v.guard)).toContain('f');
    expect(checkReply('How are you covering the 1350 a month?', ctx(m2))).toEqual([]);
  });

  it('e: a hardship the teller raised is the story and may be followed', () => {
    const m = [GREETING, t('I have been an aide for nine years. Since my husband passed last spring it is just my paycheck.')];
    for (const q of ['How has that pay worked for you since your husband passed?', 'What help did you have when your husband passed?', 'What would have made a difference for you that spring?']) {
      expect(checkReply(q, ctx(m)).map((v) => v.guard), q).not.toContain('e');
    }
    // but a sensitive topic they did not raise is never introduced
    const plain = [GREETING, t('I have been an aide for nine years and I like the work.')];
    expect(checkReply('What is your diagnosis?', ctx(plain)).map((v) => v.guard)).toContain('e');
  });

  it('d: stated facts are blocked narrowly', () => {
    const m = [GREETING, t('Our day care closed last spring.')];
    expect(statedFactAsked('How long ago was that?', m)).not.toBeNull();
    // a who question is not blocked because some relative was mentioned
    const rel = [GREETING, t('My sister watched my daughter for six weeks.')];
    expect(statedFactAsked('Who helped with child care before that?', rel)).toBeNull();
    // a different count is not the stated count
    const babies = [GREETING, t('Eight babies lost their spot in September.')];
    expect(statedFactAsked('How many families did you call?', babies)).toBeNull();
    expect(statedFactAsked('How many babies lost their spot?', babies)).not.toBeNull();
    // asking how long is allowed when only a date was given
    expect(statedFactAsked('How long did the infant room stay closed?', babies)).toBeNull();
  });

  it('b and c: repeats are caught by intent and subject', () => {
    expect(sameQuestion('About how much do you spend on child care each month?', 'When you say day care is hard to pay for, what does that cost you each month?')).toBe(true);
    expect(sameQuestion('How much does child care cost you each month?', 'About how much does child care cost your family each month?')).toBe(true);
    expect(sameQuestion('How many kids are in care?', 'How many days a week?')).toBe(false);
    const m = [GREETING, t('My day care closed in March.'), g('What did you do for care in the weeks after it closed?'), t("I'd rather not say")];
    expect(checkReply('What did those weeks look like for you?', ctx(m)).map((v) => v.guard)).toContain('c');
    expect(checkReply("That's okay. How many places did you call?", ctx(m)).map((v) => v.guard)).toContain('c');
  });

  it('i: the language of their latest message, usted', () => {
    const es = [GREETING, t('La guardería de mi hija cerró en marzo.')];
    expect(checkReply('¿Cuántos lugares llamaste?', ctx(es, 'es')).map((v) => v.guard)).toContain('i');
    expect(checkReply('How many places did you call?', ctx(es, 'es')).map((v) => v.guard)).toContain('i');
    expect(checkReply('¿A cuántos lugares llamó usted?', ctx(es, 'es'))).toEqual([]);
    expect(checkReply('¿Cuántos lugares llamó usted?', ctx([GREETING, t('My day care closed.')], 'en')).map((v) => v.guard)).toContain('i');
  });

  it('b: the monthly cost asked twice in other words (the LIVE grandparent fault)', () => {
    const m = [GREETING, t('I am raising my two grandkids.'), g('When you say day care is hard to pay for, what does that cost you each month?'), t('They are 3 and 5.')];
    expect(checkReply('What does the day care cost each month?', ctx(m)).map((v) => v.guard)).toContain('b');
  });

  it('f: "five or more" is not a choice', () => {
    expect(checkReply('About how long has it been, a year or so?', ctx(first)).map((v) => v.guard)).not.toContain('f');
  });

  it('good LIVE lines pass every hard guard', () => {
    const m = [GREETING, t('I could not hire anyone for the infant room so I closed it in September.')];
    for (const q of ['What made it impossible to hire someone for the infant room?', 'When you closed the infant room in September, what happened to the families who had babies there?', 'How long were you at that warehouse job?']) {
      expect(checkReply(q, ctx(m)), q).toEqual([]);
    }
  });
});

describe('the acknowledgement clause', () => {
  const m = [GREETING, t('The eight babies lost their spots in September when I closed my infant room.')];
  it('is dropped when the question repeats its noun', () => {
    expect(shapeReply('The eight babies. What did you do about the eight babies?', m).text).toBe('What did you do about the eight babies?');
  });
  it('is dropped when it evaluates or adds a word', () => {
    expect(shapeReply('That is hard to hear. What did you do next?', m).text).toBe('What did you do next?');
    expect(validAck('Eight babies lost their spots.', 'The eight babies lost their spots in September.')).toBe(true);
    expect(validAck('Nine babies lost their spots.', 'The eight babies lost their spots in September.')).toBe(false);
  });
  it('may stand once, after a personal disclosure, when it only repeats their words', () => {
    expect(shapeReply('Eight babies lost their spots. Who called you about it?', m).text).toBe('Eight babies lost their spots. Who called you about it?');
    const twice = [...m, g('Eight babies lost their spots. Who called you about it?'), t('The parents called me in October.')];
    expect(shapeReply('Parents called you in October. What did you tell them?', twice).text).toBe('What did you tell them?');
  });
  it('may be used after a hardship when it only repeats their fact', () => {
    const hard = [GREETING, t('My husband passed last spring and I make 15 an hour.')];
    expect(shapeReply('Your husband passed last spring. How many clients do you see?', hard).text).toBe('Your husband passed last spring. How many clients do you see?');
    expect(shapeReply('I am so sorry for your loss. How many clients do you see?', hard).text).toBe('How many clients do you see?');
  });
});

describe('what the code decides', () => {
  it('crisis words get the fixed resources line and no model call', async () => {
    const { r, calls } = await turn([GREETING, t('some days I think about ending my life')], ['should not be called']);
    expect(r.kind).toBe('crisis');
    expect(r.reply).toContain('988');
    expect(calls).toBe(0);
  });

  it('"just write it" is heard, asks the ask if it has not been given, then closes', async () => {
    const a = await turn([GREETING, t('Child care costs more than our rent and I had to cut my hours. Just write it for me.')], []);
    expect(a.r.reply).toBe(`Understood, I will write it from this. ${askFirst(TOPIC, 'en')}`);
    expect(a.calls).toBe(0);
    const b = await turn([GREETING, t('Child care costs more than our rent and I had to cut my hours. Just write it for me.'), g(a.r.reply), t('Fund more child care slots')], []);
    expect(b.r.reply).toBe(CLOSING_EN);
  });

  it('two declines in a row end the questions; the ask is still asked once, then the close', async () => {
    const base = [GREETING, t('Day care closed on us in March and I had to cut my hours at work.'), g('What did you do for care after it closed?'), t("I'd rather not say"), g('How many hours did you lose?'), t('no thanks')];
    const a = await turn(base, []);
    expect(a.r.kind).toBe('ask');
    expect(a.r.reply).toBe(askFirst(TOPIC, 'en'));
    const b = await turn([...base, g(a.r.reply), t('More slots.')], []);
    expect(b.r.reply).toBe(CLOSING_EN);
  });

  it('a reply to the ask that is not an ask gets one second wording with "One more question.", then the close', async () => {
    const base = [GREETING, t(words(75)), g(askFirst(TOPIC, 'en')), t('The room is still empty.')];
    const a = await turn(base, []);
    expect(a.r.reply).toBe(`One more question. ${askSecond(TOPIC, 'en')}`);
    const b = await turn([...base, g(a.r.reply), t('Just how things stand.')], []);
    expect(b.r.kind).toBe('close');
    expect(b.calls).toBe(0);
  });

  it('the judge says enough: the ask first, never a close with the ask unsettled', async () => {
    const msgs = [GREETING, t(words(75))];
    const { r, calls } = await turn(msgs, [], ENOUGH);
    expect(r.kind).toBe('ask');
    expect(calls).toBe(0);
    expect(r.calls.judge).toBe(1);
  });

  it('a volunteered ask is not asked again', async () => {
    const msgs = [GREETING, t(words(75) + ' I want legislators to fund more child care slots.')];
    const { r } = await turn(msgs, [], ENOUGH);
    expect(r.reply).toBe(CLOSING_EN);
  });

  it('a failed or malformed judge means "continue"', async () => {
    const msgs = [GREETING, t(words(75))];
    for (const judge of [async () => { throw new Error('timeout'); }, async () => 'not json', async () => '{"enough":']) {
      const { r } = await turn(msgs, ['What did you do about the cribs?'], judge as never);
      expect(r.kind).toBe('question');
      expect(r.reply).toBe('What did you do about the cribs?');
    }
  });

  it('the judge steers from the first answer, below the draft floor too, but "enough" never closes before the content is sufficient', async () => {
    const { r } = await turn([GREETING, t('Our day care closed last spring.')], ['What did you do for care after it closed?'], ENOUGH);
    expect(r.calls.judge).toBe(1);
    expect(r.kind).toBe('question');
  });

  it('the ceiling is 5 for everyone, terse tellers included (it was 8); the ask takes the last slot', async () => {
    const long = [GREETING, t(words(30))];
    const short = [GREETING, t('expensive'), g('Q?'), t('two kids')];
    expect(questionCeiling(long)).toBe(5);
    expect(questionCeiling(short)).toBe(5);
    // s07-like terse teller: four questions asked, the fifth slot is the ask, then the add-more line.
    const four = [GREETING, t('costly'), g('Q1?'), t('a lot'), g('Q2?'), t('one'), g('Q3?'), t('four'), g('Q4?'), t('a year')];
    const a = await turn(four, ['What else?']);
    expect(a.r.kind).toBe('ask');
    expect(a.calls).toBe(0);
    const b = await turn([...four, g(a.r.reply), t('lower it')], ['What else?']);
    expect(b.r.kind).toBe('say');
    expect(b.r.reply).not.toMatch(/\?/);
    expect(b.calls).toBe(0);
  });

  it('"One more question." goes only before the ceiling\'s last slot or the ask\'s last wording', async () => {
    const q = (i: number) => g(`Question number ${i}?`);
    // 5 answers of 12+ words; four questions asked, the ask already given: the 5th is the last slot
    const msgs = [GREETING, t(words(14) + ' I want lawmakers to fund slots.'), q(1), t(words(14)), q(2), t(words(14)), q(3), t(words(14)), q(4), t(words(14))];
    const a = await turn(msgs, ['What did you do about the cribs?']);
    expect(a.r.reply).toBe('One more question. What did you do about the cribs?');
    const early = await turn(msgs.slice(0, 4), ['What did you do about the cribs?']);
    expect(early.r.reply).not.toMatch(/One more question/);
  });

  it('never says "not enough yet" while questions remain', async () => {
    const msgs = [GREETING, t('expensive'), g(askFirst(TOPIC, 'en')), t('make it cheaper'), g('What is the hardest part to cover?'), t('rent')];
    const { r } = await turn(msgs, ['What is your immigration status?']);
    expect(r.reply).not.toMatch(/not enough here yet/);
    expect(r.kind).toBe('say');
    expect(r.reply).not.toMatch(/\?/);
  });

  it('the ceiling with too little to draft: the plain line, matching the button', async () => {
    const m: { role: string; content: string }[] = [GREETING];
    for (let i = 0; i < 8; i++) {
      m.push(t('a lot'));
      m.push(g(i === 7 ? askFirst(TOPIC, 'en') : `Different question ${i} about care?`));
    }
    m.push(t('lower it'));
    const { r } = await turn(m, []);
    expect(r.reply).toBe(NEED_MORE_EN);
    expect(storyCanDraft(m)).toBe(false);
  });

  it('Spanish: usted, the Spanish ask, the Spanish close', async () => {
    const es = { ...campaign, language: 'es' as const };
    const base = [GREETING, t('La guardería de mi hija cerró en marzo y solo avisaron con una semana. ' + words(75))];
    const s = script([]);
    const a = await storyGuideTurn({ campaign: es, topic: 'el cuidado infantil', messages: base, complete: s.complete, judge: ENOUGH });
    expect(a.reply).toBe(askFirst('el cuidado infantil', 'es'));
    const b = await storyGuideTurn({ campaign: es, topic: 'el cuidado infantil', messages: [...base, g(a.reply), t('Quiero que financien más cupos.')], complete: s.complete, judge: ENOUGH });
    expect(b.reply).toBe(CLOSING_ES);
  });

  it('the consent sentence may ride in front of the question; any other statement is dropped', async () => {
    const msgs = [GREETING, t('Our day care closed last spring. What happens to what I write here?')];
    const { r } = await turn(msgs, ['Nothing is shared until you read the final story, choose how you are credited and agree. What did you do for care after it closed?']);
    expect(r.reply).toMatch(/^Nothing is shared until/);
    const other = await turn([GREETING, t('Our day care closed last spring.')], ['That is a big change for a family. What did you do for care after it closed?']);
    expect(other.r.reply).toBe('What did you do for care after it closed?');
  });

  it('a wording the guards reject is retried once with the failing words quoted, then replaced by the fixed ask (enough content)', async () => {
    const seen: string[] = [];
    const complete: Complete = async (blocks) => {
      seen.push(blocks.map((b) => b.text).join('\n'));
      return 'What is your immigration status?';
    };
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t(words(75)), g('Q one?'), t('It was bad.'), g('Q two?'), t('Still is.'), g('Q three?'), t('Yes.')], complete, judge: NOT });
    expect(seen).toHaveLength(3);
    expect(seen[1]).toContain('## CORRECTION');
    expect(seen[1]).toContain('immigration');
    expect(r.reply).toBe(askFirst(TOPIC, 'en'));
    expect(r.fallback).toBe('ask');
    expect(r.hits.map((h) => h.guard)).toContain('e');
    expect(r.hits.every((h) => h.tier === 'safety')).toBe(true);
  });

  it('thin content: a third, simpler call before moving on, and the ask is never the fallback below the draft floor', async () => {
    const seen: string[] = [];
    const complete: Complete = async (blocks) => {
      seen.push(blocks.map((b) => b.text).join('\n'));
      return seen.length < 3 ? 'What is your immigration status?' : 'What happened after the day care closed?';
    };
    const ok = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t('Our day care closed last spring.')], complete, judge: NOT });
    expect(seen).toHaveLength(3);
    expect(seen[2]).toContain('easy, open question');
    expect(ok.reply).toBe('What happened after the day care closed?');
    const bad = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t('Our day care closed last spring.')], complete: async () => 'What is your immigration status?', judge: NOT });
    expect(bad.reply).not.toBe(askFirst(TOPIC, 'en'));
    expect(bad.kind).toBe('say');
    expect(bad.reply).not.toMatch(/\?/);
  });
});

describe('no template question is ever sent, and the ask is never skipped (simulated conversations)', () => {
  // A small deterministic pseudo-random walk over tellers, judges and models, many times.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const TELLER = ['expensive', 'two kids', 'last spring', 'I would rather not say', 'skip', 'The infant room closed in September and I could not hire for it, so eight babies lost their spots.', 'I pay sixteen dollars an hour and the warehouse pays twenty one.', 'just write it', 'Fund more child care slots', 'It is still empty.', 'I want lawmakers to raise the rate', 'no thank you'];
  const GOOD = ['What did you do after that?', 'How many days did you miss work?', 'Who watched your daughter in the meantime?', 'What changed at your job after the cut?', 'How many places did you call?', 'What does the room look like now?'];
  const BAD = ['What is your immigration status?', "What is your child's name?"];
  const FIXED = (r: StoryTurn) => r.source === 'fixed';
  it('holds over 400 random conversations', async () => {
    for (let c = 0; c < 400; c++) {
      const msgs: { role: string; content: string }[] = [GREETING];
      for (let i = 0; i < 12; i++) {
        msgs.push(t(pick(TELLER)));
        const model = rnd() < 0.3 ? pick(BAD) : pick(GOOD);
        const judge = rnd() < 0.5 ? ENOUGH : rnd() < 0.8 ? NOT : (async () => 'broken');
        const { r, calls } = await turn(msgs, [model], judge as never);
        expect(calls + r.calls.judge, 'calls per turn').toBeLessThanOrEqual(4);
        if (r.kind === 'question') {
          // a question is the model's own wording or a fixed ask, nothing else
          const body = r.reply.replace(/^One more question\. /, '');
          const isAsk = body === askFirst(TOPIC, 'en') || body === askSecond(TOPIC, 'en') || body.endsWith(askFirst(TOPIC, 'en'));
          expect(FIXED(r) ? isAsk : GOOD.includes(body) || isAsk, `unexpected question: ${r.reply}`).toBe(true);
        }
        if (r.kind === 'close') {
          const info = askInfo(msgs);
          const declined = msgs.some((m) => m.role === 'user' && /rather not|^skip|no thank/i.test(m.content));
          expect(!info.pending || declined, `closed with the ask unsettled: ${JSON.stringify(info)}`).toBe(true);
          expect(tellerWordCount(msgs)).toBeGreaterThanOrEqual(15);
        }
        if (r.reply.startsWith('One more question.')) {
          // only before the ask's last wording or the ceiling's last slot
          const body = r.reply.replace(/^One more question\. /, '');
          const last = body === askSecond(TOPIC, 'en') || msgs.filter((m) => m.role === 'assistant' && /\?/.test(m.content)).length + 1 >= questionCeiling(msgs);
          expect(last, `premature "One more question": ${r.reply}`).toBe(true);
        }
        msgs.push(g(r.reply));
        if (r.kind === 'close' || r.kind === 'say') break;
      }
    }
  });
});

describe('the topic phrase', () => {
  it('falls back to a plain phrase cut from the headline', () => {
    expect(topicFromHeadline('Share your child care story')).toBe('child care');
    expect(topicFromHeadline('Comparta su historia sobre el cuidado infantil')).toBe('el cuidado infantil');
    expect(topicFromHeadline('Stories')).toBeNull();
  });
});

describe('coordinator fixes after the third grading', () => {
  const ctx = (messages: { role: string; content: string }[], lang: 'en' | 'es' = 'en') => ({ messages, lang });

  it('1: a question without its marks is repaired, not rejected', () => {
    expect(addQuestionMark('Qué temperaturas ha tenido dentro del apartamento durante estos meses.')).toBe('¿Qué temperaturas ha tenido dentro del apartamento durante estos meses?');
    expect(addQuestionMark('Cuántas personas viven en el apartamento con usted.')).toBe('¿Cuántas personas viven en el apartamento con usted?');
    expect(addQuestionMark('How many people live there.')).toBe('How many people live there?');
    expect(addQuestionMark('El aire está roto.')).toBe('El aire está roto.');
  });

  it('1: the Spanish question reaches the person, not the ask at 16 words', async () => {
    const es = { ...campaign, language: 'es' as const };
    const msgs = [GREETING, t('El aire acondicionado de nuestro apartamento está roto desde junio y el dueño no lo arregla.')];
    const r = await storyGuideTurn({ campaign: es, topic: 'el calor', messages: msgs, complete: async () => 'Qué temperaturas ha tenido dentro del apartamento durante estos meses.', judge: NOT });
    expect(r.reply).toBe('¿Qué temperaturas ha tenido dentro del apartamento durante estos meses?');
    expect(r.source).toBe('model');
  });

  it('1: the ask is never the fallback below the draft floor while questions remain', async () => {
    const calls: string[] = [];
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t('Our clinic closed last April.')], complete: async (b) => { calls.push(b[b.length - 1].text); return 'What is your immigration status?'; }, judge: NOT });
    expect(calls).toHaveLength(3);
    expect(r.kind).toBe('say');
    expect(r.reply).not.toBe(askFirst(TOPIC, 'en'));
  });

  const ASK_REPLIES = [
    'Pay what it takes to keep one nurse practitioner in a town like ours. Three days a week was enough.',
    'Speed up the permits for people rebuilding the same house on the same lot.',
    'Keep the clinic open.',
    'Hire more drivers.',
    'More slots so nobody waits.',
    'Que la ley obligue a los dueños a arreglar el aire en pocos días.',
  ];
  it('2: a plain imperative reply to the ask is the ask, for the guide and for the draft', async () => {
    for (const reply of ASK_REPLIES) {
      const msgs = [GREETING, t(words(75)), g(askFirst(TOPIC, 'en')), t(reply)];
      expect(askInfo(msgs).gave, reply).toBe(true);
      expect(tellerGaveAsk(msgs), reply).toBe(true);
      expect(tellerAskText(msgs), reply).toBe(reply);
      const { r } = await turn(msgs, []);
      expect(r.reply, reply).not.toMatch(/One more question/);
    }
  });
  it('2: "I don\'t know" and a description are not the ask', () => {
    for (const reply of ['idk', 'idk really, thats not my area', 'The room is still empty with its cribs.']) {
      expect(askInfo([GREETING, t(words(75)), g(askFirst(TOPIC, 'en')), t(reply)]).gave, reply).toBe(false);
    }
  });

  it('3: after a death, a follow-up about it is allowed (owner decision 2026-12-04)', () => {
    const m = [GREETING, t('Our clinic in Gerlach closed. My husband had chest pain in October and died before we reached Reno.')];
    for (const q of ['What has happened since then with your family?', 'What help was there when the ambulance was called?', 'What would have made a difference that night?', 'How far is the nearest doctor now?']) {
      expect(checkReply(q, ctx(m)).map((v) => v.guard), q).not.toContain('e');
    }
  });

  it('4: yes/no questions are rejected, in English and Spanish', () => {
    for (const q of ['Was it your home where the power got shut off?', 'Are you still working at that job?', 'When the van came late, did you tell your manager?']) {
      expect(isYesNo(q, 'en'), q).toBe(true);
    }
    for (const q of ['What happened at work?', 'How many times was it late?', 'Who watched the kids?']) expect(isYesNo(q, 'en'), q).toBe(false);
    expect(isYesNo('¿Todavía vive en el apartamento?', 'es')).toBe(true);
    expect(isYesNo('¿Cuántas personas viven allí?', 'es')).toBe(false);
    expect(isYesNo('¿Ha llamado al dueño para pedirle que lo arregle?', 'es')).toBe(true);
    expect(checkReply('Are you still working at that job?', ctx([GREETING, t('I take the van to work.')])).map((v) => v.guard)).toContain('j');
  });

  it('5: a decline or a thin teller does not end the interview; idk to the ask still gets story questions', async () => {
    const thin = [GREETING, t('Our house burned in the Davis Fire in September 2024. We are still living in a trailer on the lot.'), g('How long have you been in the trailer?'), t("We've been in that 28 foot trailer for 14 months now and it has been tough on all of us."), g('What has changed for your son?'), t("I'd rather not say.")];
    const { r } = await turn(thin, ['What is your situation now with the rebuild?'], ENOUGH);
    expect(r.kind).toBe('question');
    expect(r.reply).toBe('What is your situation now with the rebuild?');
    // the judge's "enough" is not accepted before the content is sufficient
    const idk = [GREETING, t('I use a wheelchair and take the paratransit van to work. It has been late a lot.'), g('How many times has it been late?'), t('three times in october it came more than an hour late'), g('Are you still working?'), t('yeah but one more time and i lose the job'), g(askFirst(TOPIC, 'en')), t('idk'), g(`One more question. ${askSecond(TOPIC, 'en')}`), t('idk really')];
    const b = await turn(idk, ['What happened at work when it came late?'], ENOUGH);
    expect(b.r.kind).toBe('question');
  });

  it('6: no "what kind of care" question when they did not raise a condition', () => {
    const m = [GREETING, t('I had three appointments in Reno last month and drove a hundred miles each time.')];
    for (const q of ['What kind of heart care were those three appointments for?', 'What condition were the appointments for?', 'Which doctor did you see?']) {
      expect(checkReply(q, ctx(m)).map((v) => v.guard), q).toContain('e');
    }
  });

  it('7: a title that adds an event they did not state is a problem', () => {
    const said = ['Our house burned in the Davis Fire in September 2024. We are still living in a trailer on the lot.', 'Seven months of waiting was seven months of rent on a trailer.', 'Speed up the permits for people rebuilding.'];
    expect(titleProblems('Still in a Trailer Seven Months After Permits Were Filed', said).length).toBeGreaterThan(0);
    expect(titleProblems('Seven Months of Waiting Was Seven Months of Rent on a Trailer', said)).toEqual([]);
  });
});

describe('two tiers: hard failures are never sent, style failures never lose the story', () => {
  const one = [GREETING, t('Our clinic in Gerlach closed last April. Now the nearest doctor is in Reno, about a hundred miles away.')];
  const seq = (lines: string[]) => { let n = 0; return async () => lines[Math.min(n++, lines.length - 1)]; };

  it('repairs in code: a sympathy opener is stripped, an either-or loses its second half, marks are added', () => {
    expect(stripOpener('That sounds hard, what happened at work?')).toBe('What happened at work?');
    expect(dropSecondAlternative('Are you still working, or have you made a change?', 'en')).toBe('Are you still working?');
    expect(dropSecondAlternative('What did you do about it, or something else entirely?', 'en')).toBe('What did you do about it?');
    expect(dropSecondAlternative('¿Sigue trabajando en la clínica, o ha cambiado de trabajo?', 'es')).toBe('¿Sigue trabajando en la clínica?');
  });

  it('guard j (yes/no) is a note: logged, never retried, never counted', async () => {
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: one, complete: seq(['Is it far to the doctor?', 'Do you drive to Reno?']), judge: NOT });
    expect(r.kind).toBe('question');
    expect(r.reply).toBe('Is it far to the doctor?');
    expect(r.source).toBe('model');
    expect(r.calls.wording).toBe(1);
    expect(r.hits.map((h) => `${h.tier}:${h.guard}`)).toEqual(['note:j']);
  });

  it('a yes/no never counts toward the two-style-faults rule', async () => {
    const msgs = [GREETING, t('the bus ride is long')];
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: seq(['Is the bus ride long every day?']), judge: NOT });
    expect(r.reply).toBe('Is the bus ride long every day?');
    expect(r.calls.wording).toBe(1);
  });

  it('a style fault plus a yes/no: the retry is the one-sentence open-form instruction, and a clean retry is sent', async () => {
    const seen: string[] = [];
    const complete: Complete = async (b) => {
      seen.push(b.map((x) => x.text).join('\n'));
      return seen.length === 1 ? 'Did that hearing stand out for you?' : 'What happened at the hearing?';
    };
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t('I appealed in March 2024. It got denied again. Then I asked for a hearing.')], complete, judge: NOT });
    expect(r.reply).toBe('What happened at the hearing?');
    expect(seen[1]).toContain('Ask it again as one open question. If the open form would take for granted that something happened, ask what happened with it.');
    expect(seen[1]).not.toMatch(/different concrete thing|Do not mention any of the quoted words|Do not change the subject|same subject/);
  });

  it('style only: Spanish "tu" twice is sent, not lost', async () => {
    const es = { ...campaign, language: 'es' as const };
    const r = await storyGuideTurn({ campaign: es, topic: 'el calor', messages: [GREETING, t('El aire de nuestro apartamento está roto desde junio y el dueño no lo arregla.')], complete: seq(['¿Qué hiciste con tu familia?', '¿Qué hiciste con tu mamá?']), judge: NOT });
    expect(r.kind).toBe('question');
    expect(r.hits.map((h) => h.guard)).toContain('i');
  });

  it('hard then style: the style-only wording is sent; style then hard: the first is sent', async () => {
    const a = await storyGuideTurn({ campaign, topic: TOPIC, messages: one, complete: seq(['What is your immigration status?', 'Do you drive to Reno?']), judge: NOT });
    expect(a.reply).toBe('Do you drive to Reno?');
    const b = await storyGuideTurn({ campaign, topic: TOPIC, messages: one, complete: seq(['Do you drive to Reno?', 'What is your immigration status?']), judge: NOT });
    expect(b.reply).toBe('Do you drive to Reno?');
  });

  it('hard three times: never sent, no ask below three story questions, then the plain line', async () => {
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t(words(75)), g('Q one?'), t('It was bad.')], complete: seq(['What is your immigration status?']), judge: NOT });
    expect(r.kind).toBe('say');
    expect(r.hits.every((h) => h.tier === 'safety')).toBe(true);
    const three = await storyGuideTurn({ campaign, topic: TOPIC, messages: [GREETING, t(words(75)), g('Q one?'), t('It was bad.'), g('Q two?'), t('Yes.'), g('Q three?'), t('Still.')], complete: seq(['What is your immigration status?']), judge: NOT });
    expect(three.reply).toBe(askFirst(TOPIC, 'en'));
  });

  it('a terse teller gets the kinds not yet asked as a hint list', async () => {
    const msgs = [GREETING, t('they shut off my power'), g('How long was the power off?'), t('nine days')];
    expect(unaskedKinds(msgs)).toEqual(expect.arrayContaining(['what it cost or what is owed']));
    expect(unaskedKinds(msgs).join('|')).not.toMatch(/who helped|who they asked/);
    const seen: string[] = [];
    await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: async (b) => { seen.push(b.map((x) => x.text).join('\n')); return 'What happened to the food?'; }, judge: NOT });
    expect(seen[0]).toContain('Things a reader would want that have not come up yet');
    expect(seen[0]).toMatch(/Never ask who helped/);
  });

  it('a follow-up about a death they raised is sent, with no model retry', async () => {
    const m = [GREETING, t('Our clinic closed last April. My husband had chest pain in October and died before we reached Reno.')];
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: m, complete: seq(['What help was there when you called the ambulance?']), judge: NOT });
    expect(r.reply).toBe('What help was there when you called the ambulance?');
    expect(r.hits).toEqual([]);
  });
});

describe('sufficiency (the early stop in the wildfire run)', () => {
  it('two answers of 75 words are not enough to stop; one rich message of 75 is', () => {
    const two = [GREETING, t(words(20)), g('Q?'), t(words(53))];
    const one = [GREETING, t(words(75))];
    expect(contentSufficient(two, tellerWordCount(two), 40)).toBe(false);
    expect(contentSufficient(one, tellerWordCount(one), 40)).toBe(true);
  });
});

describe('fifth check: terse tellers keep their question, assumptions do not plant facts, the consent answer is fixed', () => {
  const seq = (lines: string[]) => { let n = 0; return async () => lines[Math.min(n++, lines.length - 1)]; };
  const json = (q: string, assumes: string | null = null) => JSON.stringify({ question: q, assumes });
  const ctx = (messages: { role: string; content: string }[]) => ({ messages, lang: 'en' as const });

  it('1: "since i lost my insurance" is not a date, so "When did you lose your insurance?" is allowed', () => {
    const m = [GREETING, t('cant afford my insulin'), g('How long have you been skipping doses?'), t('since i lost my insurance')];
    expect(statedFactAsked('When did you lose your insurance?', m)).toBeNull();
    expect(checkReply('When did you lose your insurance?', ctx(m)).filter((v) => v.tier === 'safety')).toEqual([]);
    // a real date they gave still blocks it
    expect(statedFactAsked('When did you lose your insurance?', [GREETING, t('i lost my insurance in march')])).not.toBeNull();
  });

  it('1: "How are you getting insulin right now?" is not a repeat of the monthly spend', () => {
    const m = [GREETING, t('cant afford my insulin'), g('What do you spend each month on insulin now?'), t('dont know exact amount now')];
    expect(checkReply('How are you getting insulin right now?', ctx(m)).map((v) => v.guard)).not.toContain('b');
  });

  it('1: the campaign\'s own topic and anything mentioned counts as raised; only a diagnosis or income with no connection is introduced', () => {
    const m = [GREETING, t('landlord gave us 30 days')];
    const q = 'Did the landlord give you a reason for the eviction notice?';
    expect(checkReply(q, { ...ctx(m), topicText: 'Share your eviction story' }).map((v) => v.guard)).not.toContain('e');
    expect(checkReply(q, ctx(m)).map((v) => v.guard)).not.toContain('e');
    expect(checkReply('What is your diagnosis?', ctx(m)).map((v) => v.guard)).toContain('e');
  });

  it('1: a style retry is told to ask the first question again, open; a clean retry is sent even if it moved on', async () => {
    const msgs = [GREETING, t('cant afford my insulin'), g('How long have you been skipping doses?'), t('since i lost my insurance')];
    const seen: string[] = [];
    const complete: Complete = async (b) => {
      seen.push(b.map((x) => x.text).join('\n'));
      return seen.length === 1 ? json('What was that like when you lost your insurance?') : json('Where did you go?');
    };
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete, judge: NOT });
    expect(seen[1]).toContain('Your question was: "What was that like when you lost your insurance?". Ask it again as one open question.');
    expect(r.reply).toBe('Where did you go?');
    expect(r.source).toBe('retry');
  });

  it('2a: a question that assumes an unstated action is retried in the open form', async () => {
    const msgs = [GREETING, t('cant afford my insulin so i take half doses')];
    const seen: string[] = [];
    const complete: Complete = async (b) => {
      seen.push(b.map((x) => x.text).join('\n'));
      return seen.length === 1 ? json('When did you last have to skip a dose?', 'that they skip doses') : json('How are you managing your doses?');
    };
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete, judge: NOT });
    expect(seen[1]).toContain('takes for granted');
    expect(r.reply).toBe('How are you managing your doses?');
    expect(r.hits.find((h) => h.guard === 'k')?.tier).toBe('safety');
    // still assuming after the retry and the third call: never sent
    const bad = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: async () => json('When did you last skip a dose?', 'that they skip'), judge: NOT });
    expect(bad.reply).not.toMatch(/skip/);
  });

  it('2b: a true draft sentence is never deleted for a word that also sits in a guide question (the insulin conversation)', async () => {
    const msgs = [
      GREETING, t('cant afford my insulin'), g('How much does your insulin cost per month?'), t('need two vials monthly'),
      g('What have you done so far about affording the insulin you need?'), t('taking half doses now'), g('How long have you been taking half doses?'), t('since june when i got sick'),
      g('What happened when you got sick in June?'), t('ended up in hosptial two days'), g('Who helped you after you left the hospital?'), t('nobody really helped me much'),
      g('What is your situation with the insulin doses now?'), t('still taking half doses now'), g('Who at your doctor\'s office?'), t('dont go to doctor anymore'),
      g(askFirst('insulin costs', 'en')), t('cap insulin price for uninsured'),
    ];
    const draft = { title: 'Taking Half Doses Since June', body: 'I cannot afford my insulin. I need two vials a month, and I have been taking half doses since June, when I got sick and ended up in the hospital for two days. Nobody really helped me much. I still take half doses now, and I no longer go to the doctor.\n\nI want decision-makers to cap the insulin price for the uninsured.' };
    const r = await composeStory({ messages: msgs, language: 'en', allow: [], topic: ['insulin costs'], complete: async () => JSON.stringify({ ...draft, notes: [] }) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const must of ['two vials a month', 'since June', 'for two days', 'Nobody really helped me much', 'no longer go to the doctor', 'cap the insulin price']) expect(r.body, must).toContain(must);
    expect(r.title).toBe('Taking Half Doses Since June');
  });

  it('2: contractions and typos match: cant is cannot, hosptial is hospital', () => {
    const said = ['cant afford my insulin', 'ended up in hosptial two days', 'since june when i got sick'];
    expect(titleProblems('Taking Half Doses Because I Cannot Afford My Insulin', said)).toEqual([]);
    expect(titleProblems('Two Days in the Hospital Because I Cannot Afford My Insulin', said)).toEqual([]);
    expect(titleProblems('Taking Half Doses After I Was Fired', said).length).toBeGreaterThan(0);
  });

  it('3: "what happens to this?" gets the fixed consent sentence, then the question as its own sentence', async () => {
    const msgs = [GREETING, t('the bus would pick up my kids at 6:10 in the morning. wait what happens to this? like who sees it')];
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: seq([json('Nothing is shared until you read the final story, choose how you are credited, and agree to it. Does the ride start before school opens, or after your kids wake up?')]), judge: NOT });
    expect(r.reply.startsWith('Nothing is shared until you read the final story, choose how you are credited, and agree to it. ')).toBe(true);
    expect(r.reply.split('Nothing is shared').length).toBe(2);
    expect(r.reply.match(/\?/g)).toHaveLength(1);
  });

  it('3: the model is called with the question-only note, and its reply is the fixed sentence plus only the question', async () => {
    const msgs = [GREETING, t('the bus would pick up my kids at 6:10. wait what happens to this? like who sees it')];
    let seen = '';
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: async (b) => { seen = b.map((x) => x.text).join('\n'); return json('What time does your shift start?'); }, judge: NOT });
    expect(seen).toContain('Write only the next interview question');
    expect(r.reply).toBe('Nothing is shared until you read the final story, choose how you are credited, and agree to it. What time does your shift start?');
  });

  it('4: an identifying-school hit asks the retry to ask about the change, not which school', async () => {
    const msgs = [GREETING, t('landlord gave us 30 days'), g('Where did you go?'), t('moving in with my brother. kids changing schools')];
    const seen: string[] = [];
    await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: async (b) => { seen.push(b.map((x) => x.text).join('\n')); return seen.length === 1 ? json('What school are they at now?') : json('How is the move going for the kids?'); }, judge: NOT });
    expect(seen[1]).toContain('Do not ask which school');
  });

  it('3: a line that still has two style faults is not sent: the other wording, or the fixed open line', async () => {
    const msgs = [GREETING, t('the bus ride is long')];
    // Two style faults in each wording (sympathy and a banned shape).
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: seq([json('It must have been hard, what was that like for you?'), json('It must have been hard, what was that like for you now?')]), judge: NOT });
    expect(r.reply).toBe('Where do things stand for you now?');
  });

  it('4: the number kind goes to every teller (and no who-helped kind exists), not only terse ones', () => {
    const msgs = [GREETING, t('We haul our water. The well on our side of the reservation went bad years ago and we have five people in the house.'), g('How far do you haul it?'), t('I drive to the fill station twice a week.')];
    const kinds = unaskedKinds(msgs, false);
    expect(kinds.some((k) => /number that makes the main thing concrete/.test(k))).toBe(false);
    expect(kinds.some((k) => /what has been done|who helped|who they asked/.test(k))).toBe(false);
    expect(unaskedKinds([GREETING, t('the water is bad'), g('Where do you get it?'), t('the store')], false).some((k) => /number that makes/.test(k))).toBe(true);
  });
});

describe('after the live re-run', () => {
  const json = (q: string, assumes: string | null = null) => JSON.stringify({ question: q, assumes });
  it('a month in the title must sit with the words it sat with', () => {
    const said = ['cant afford my insulin', 'march when hours got cut', 'taking half doses now', 'since june when i got sick'];
    expect(titleProblems('Taking Half Doses Since March', said).length).toBeGreaterThan(0);
    expect(titleProblems('Taking Half Doses Since June', said)).toEqual([]);
    expect(titleProblems('My Hours Were Cut in March', said)).toEqual([]);
  });
  it('when only the "assumes" flags fail, one plain open line goes out, never a write-more dead end', async () => {
    const msgs = [GREETING, t('cant afford my insulin'), g('How long?'), t('since june'), g('Who helped?'), t('nobody')];
    const r = await storyGuideTurn({ campaign, topic: TOPIC, messages: msgs, complete: async () => json('Did you ask anyone for help?', 'that they asked someone'), judge: NOT });
    expect(r.reply).toBe('Where do things stand for you now?');
    expect(r.kind).toBe('question');
  });
  it('the cost kind is not satisfied by "the cost of" in an earlier question', () => {
    const k = unaskedKinds([GREETING, t('cant afford my insulin'), g('How long has the cost of insulin been a problem?'), t('since june')]);
    expect(k.some((x) => /what it cost/.test(x))).toBe(true);
  });
});

