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

import { changedCountedNouns } from '../story-faithful';
import { repairDraft } from '../story-draft-check';
describe('the count repair never takes a preposition, article or month as the counted noun', () => {
  const teller = 'I missed two in june because my truck was down.';
  it('"missed two in june" is not a counted pair', () => {
    expect(changedCountedNouns('I missed two appointments in June.', teller)).toEqual([]);
    expect(repairDraft('I missed two appointments in June.', [teller]).body).toBe('I missed two appointments in June.');
    expect(repairDraft('I missed two in June.', [teller]).body).toBe('I missed two in June.');
  });
  it('a real changed noun is still put back', () => {
    expect(repairDraft('We lost eight families.', ['We lost eight babies.']).body).toBe('We lost eight babies.');
  });
});
