import { describe, it, expect, vi } from 'vitest';

const sent: string[] = [];
vi.mock('../claude', async (orig) => {
  const real = await orig<typeof import('../claude')>();
  return { ...real, callClaude: vi.fn(async (_s: string, text: string) => (sent.push(text), JSON.stringify({ english: 'I want the help not to take so long.' }))) };
});

import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';
import { lengthNoteFor, settleTitle, fixMoney } from '../story-compose';
import { restoredAskText, draftHasAsk } from '../story-ask';
import { renderStoryEnglish } from '../language';
const g = (content: string) => ({ role: 'assistant' as const, content });
const t = (content: string) => ({ role: 'user' as const, content });

describe('the Spanish ask and the other voice rules', () => {
  it('the compose prompt names the Spanish frame and the subjunctive', () => {
    expect(STORY_COMPOSE_PROMPT).toMatch(/quienes toman decisiones" unless they did/);
    expect(STORY_COMPOSE_PROMPT).toContain('Quiero que la ayuda no tarde tanto');
    expect(STORY_COMPOSE_PROMPT).toContain('never "Quiero que quienes toman decisiones entiendan que ..."');
    for (const g of [true, 'judge'] as const) expect(lengthNoteFor(30, g, 'que la ayuda no tarde tanto')).toMatch(/in correct subjunctive/);
  });
  it('a dropped Spanish ask comes back as their sentence, no frame', () => {
    const back = restoredAskText('que la ayuda no tarde tanto');
    expect(back).toBe('Que la ayuda no tarde tanto.');
    expect(back).not.toMatch(/toman decisiones/);
    expect(draftHasAsk('Esperé cinco meses.\n\nQue la ayuda no tarde tanto.', 'que la ayuda no tarde tanto')).toBe(true);
  });
  it('an ambiguous fragment is left out and asked about in notes (prompt)', () => {
    expect(STORY_COMPOSE_PROMPT).toContain('"borrowed it. my mom"');
    expect(STORY_COMPOSE_PROMPT).toMatch(/do not turn it into a sentence/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/put a question about it in "notes"/);
  });
  it('the English rendering is a plain translation and adds no decision-makers sentence', async () => {
    const r = await renderStoryEnglish('Esperé cinco meses por la ayuda. Que la ayuda no tarde tanto. Gracias por escuchar a mi familia.');
    expect(r.language).toBe('es');
    expect(r.body_en).toBe('I want the help not to take so long.');
    expect(sent[0]).not.toMatch(/decision/i);
  });
});

describe('money in titles', () => {
  const teller = 'Pagamos $2,300 de renta y la luz son 1450 al mes.';
  it('fixMoney restores their form', () => {
    expect(fixMoney('Pagamos 2300 de renta', teller)).toBe('Pagamos $2,300 de renta');
    expect(fixMoney('La luz es $1,450 al mes', teller)).toBe('La luz es 1450 al mes');
  });
  it('the first title is fixed too, when the judge passes it', async () => {
    const log: string[] = [];
    const judge = async () => JSON.stringify({ true: true, fault: null, plain: '' });
    const t = await settleTitle('Pagamos 2300 de renta', 'Pagamos $2,300 de renta.', { judge, tellerText: teller, tellerMsgs: [teller], topic: [], declinedNote: '', log });
    expect(t).toBe('Pagamos $2,300 de renta');
    // no judge at all
    expect(await settleTitle('Pagamos 2300 de renta', 'x', { tellerText: teller, tellerMsgs: [teller], topic: [], declinedNote: '', log })).toBe('Pagamos $2,300 de renta');
  });
});

import { isVerblessAsk } from '../story-ask';
describe('an ask typed as a fragment reads as a want', () => {
  it('detects verbless replies and leaves sentences alone', () => {
    expect(isVerblessAsk('more daycares open please, near work')).toBe(true);
    expect(isVerblessAsk('more slots so nobody waits')).toBe(false);
    expect(isVerblessAsk('open saturdays again')).toBe(false);
    expect(isVerblessAsk('Put the stop back.')).toBe(false);
    expect(isVerblessAsk('I want the clinic open')).toBe(false);
    expect(isVerblessAsk('Help for grandparents like me.')).toBe(false);
    expect(isVerblessAsk('que la ayuda no tarde tanto')).toBe(false);
    expect(isVerblessAsk('más guarderías abiertas cerca del trabajo')).toBe(true);
  });
  it('restores a fragment with I want / Quiero and a sentence unframed', () => {
    expect(restoredAskText('more daycares open please, near work')).toBe('I want more daycares open, near work.');
    expect(restoredAskText('más guarderías abiertas cerca del trabajo')).toBe('Quiero más guarderías abiertas cerca del trabajo.');
    expect(restoredAskText('open saturdays again')).toBe('Open saturdays again.');
    expect(restoredAskText('que la ayuda no tarde tanto')).toBe('Que la ayuda no tarde tanto.');
  });
  it('the prompt, the ask notes and the summary say so', () => {
    expect(STORY_COMPOSE_PROMPT).toContain('"I want more daycares open, near work."');
    for (const g of [true, 'judge'] as const) expect(lengthNoteFor(30, g, 'x')).toContain('I want more daycares open, near work.');
  });
});

describe('titles: money, computed figures, verbs, trailing period', () => {
  const teller = 'We pay $28 a week for bought water. The well went dry. Rent was $1,250 and now it is $1,575.';
  it('spelled-out dollars become their form', () => {
    expect(fixMoney('We pay 28 dollars a week for water', teller)).toBe('We pay $28 a week for water');
    expect(fixMoney('We pay 30 dollars a week', teller)).toBe('We pay 30 dollars a week');
  });
  it('a trailing period is stripped on the first title too', async () => {
    const judge = async () => JSON.stringify({ true: true, fault: null, plain: '' });
    expect(await settleTitle('My well went dry and I pay $28 a week for water.', 'x', { judge, tellerText: teller, tellerMsgs: [teller], topic: [], declinedNote: '', log: [] })).toBe('My well went dry and I pay $28 a week for water');
  });
  it('the rules are in the compose prompt, the retry and the judge', async () => {
    expect(STORY_COMPOSE_PROMPT).toContain('"$28 a week", not "28 dollars weekly"');
    expect(STORY_COMPOSE_PROMPT).toMatch(/no difference, total or ratio you work out/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/THEY attached it to/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/has a verb and no period at the end/);
    expect(STORY_COMPOSE_PROMPT).toContain('never "$140 dólares"');
    const seen: string[] = [];
    const judge = async (system: string) => (seen.push(system), JSON.stringify({ true: false, fault: '$325', plain: 'My rent went up' }));
    await settleTitle('Rent went up $325', 'b', { judge, tellerText: teller, tellerMsgs: [teller], topic: [], declinedNote: '', log: [] });
    const all = seen.join('\n');
    expect(all).toMatch(/Fault a title with no verb/);
    expect(all).toMatch(/no difference, total or ratio you work out/);
    expect(all).toMatch(/THEY attached it to/);
  });
});

import { composeStory, ambiguousFragments, sentencesBuiltOnFragments } from '../story-compose';
describe('an ambiguous short fragment is not turned into a sentence', () => {
  const msgs = [
    g('Hi'), t('My mom needs care since her stroke in March and I cut my hours to 20 a week.'),
    g('Did anyone help with the care?'), t('had to. my sister'),
    g('What do you want decision-makers to understand or do?'), t('Pay family caregivers.'),
  ];
  const teller = msgs.filter((m) => m.role === 'user').map((m) => m.content);
  it('detects only fragments that point at something unsaid', () => {
    expect(ambiguousFragments(['had to. my sister', 'borrowed it. my mom', 'pawned it. dads'])).toHaveLength(3);
    for (const ok of ['none yet', '2 miles each way', 'she walks now', 'Called everywhere. Waitlists.', 'Two days. Mon and Tue', 'I called the office 6 times. Nobody answered.']) expect(ambiguousFragments([ok])).toEqual([]);
  });
  it('flags a sentence built on the fragment and not an ordinary one', () => {
    expect(sentencesBuiltOnFragments('My sister stepped in to help with care. I cut my hours.', teller)).toHaveLength(1);
    expect(sentencesBuiltOnFragments('My mom needs care since her stroke in March. I cut my hours to 20 a week.', teller)).toEqual([]);
  });
  it('one retry names the fragment; the draft without the sentence wins', async () => {
    const prompts: string[] = [];
    let n = 0;
    const withIt = 'My mom needs care since her stroke in March. I cut my hours to 20 a week. My sister stepped in to help with care.\n\nPay family caregivers.';
    const without = 'My mom needs care since her stroke in March. I cut my hours to 20 a week.\n\nPay family caregivers.';
    const r = await composeStory({
      messages: msgs, language: 'en', topic: ['family caregiving'],
      complete: async (blocks: unknown) => (prompts.push(JSON.stringify(blocks)), JSON.stringify({ title: 'I cut my hours to care for my mom', body: n++ === 0 ? withIt : without, ask: 'Pay family caregivers.', notes: ['You wrote "had to. my sister". What did your sister do?'] })),
    } as never);
    expect(n).toBe(2);
    expect(prompts[1]).toMatch(/They wrote \\"had to\. my sister\\"\. Do not turn it into a sentence/);
    expect(prompts[1]).toMatch(/Leave it out and ask about it in notes/);
    expect(r.ok && r.body).not.toMatch(/sister/);
    expect(r.ok && r.body).toMatch(/Pay family caregivers\./);
  });
  it('no retry for an ordinary short answer', async () => {
    let n = 0;
    const m = [g('Hi'), t('The bus stop was cut in August.'), g('How far?'), t('2 miles each way'), g('What do you want decision-makers to understand or do?'), t('Put the stop back.')];
    await composeStory({ messages: m, language: 'en', topic: ['bus'], complete: async () => (n++, JSON.stringify({ title: 'The stop was cut', body: 'The bus stop was cut in August. The walk is 2 miles each way.\n\nPut the stop back.', ask: 'Put the stop back.', notes: [] })) } as never);
    expect(n).toBe(1);
  });
});
