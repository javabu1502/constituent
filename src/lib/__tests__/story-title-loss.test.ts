import { describe, it, expect } from 'vitest';
import { composeStory, declinedNoteFor, declinedExchanges } from '../story-compose';
import { STORY_COMPOSE_PROMPT } from '../story-interview-prompt';
import { titleProblems } from '../story-faithful';
import { repairDraft } from '../story-draft-check';
import type { SystemBlock } from '../system-blocks';

const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const GREETING = g('Tell us about a time a clinic closing affected you.');
const BODY = 'Our clinic closed in March. The nearest doctor is a hundred miles away now. I want decision-makers to keep rural clinics open.';

const widow = [
  GREETING,
  t('Our clinic closed in March. My husband died waiting for an ambulance that took 50 minutes to reach us. The nearest doctor is a hundred miles away now.'),
  g('What do you want decision-makers to understand or do about this?'),
  t('I want decision-makers to keep rural clinics open.'),
];
const declined = [
  GREETING,
  t('Our clinic closed in March and the nearest doctor is a hundred miles away. My husband died this spring.'),
  g('What happened when your husband died?'),
  t("I'd rather not get into that."),
  g('What do you want decision-makers to understand or do about this?'),
  t('I want decision-makers to keep rural clinics open.'),
];

function mock(title: string, body = BODY) {
  const seen: SystemBlock[][] = [];
  return { seen, complete: async (blocks: SystemBlock[]) => (seen.push(blocks), JSON.stringify({ title, body, notes: [] })) };
}
const tail = (seen: SystemBlock[][]) => seen[0].map((b) => b.text).join('\n');

describe('story titles may name a loss the teller stated', () => {
  it('the prompt says so, with the limits', () => {
    expect(STORY_COMPOSE_PROMPT).toMatch(/MAY name a death/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/tragic/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/at most about 12 words/);
    expect(STORY_COMPOSE_PROMPT).toMatch(/declined/);
  });

  it('keeps a title that names the death they said, and does not touch it', async () => {
    const m = mock('My husband died waiting for an ambulance after our clinic closed');
    const r = await composeStory({ messages: widow, language: 'en', topic: ['rural clinics'], complete: m.complete });
    expect(r.ok && r.title).toBe('My husband died waiting for an ambulance after our clinic closed');
    expect(titleProblems('My husband died waiting for an ambulance after our clinic closed', [widow[1].content, widow[3].content])).toEqual([]);
  });

  it('still replaces a title with an event they never gave', async () => {
    const m = mock('We were evicted after our clinic closed');
    const r = await composeStory({ messages: widow, language: 'en', topic: ['rural clinics'], complete: m.complete });
    expect(r.ok && r.title).not.toMatch(/evicted/);
  });

  it('passes the declined questions to the compose prompt', async () => {
    const m = mock('Our clinic closed and the nearest doctor is a hundred miles away');
    await composeStory({ messages: declined, language: 'en', topic: ['rural clinics'], complete: m.complete });
    const text = tail(m.seen);
    expect(text).toContain('DECLINED TOPICS');
    expect(text).toContain('What happened when your husband died?');
    expect(text).toContain('My husband died this spring.');
    expect(text).toContain("I'd rather not get into that.");
    expect(declinedExchanges(declined)).toHaveLength(1);
    expect(text).toMatch(/the title MUST NOT name or point to that hardship/);
  });

  it('adds nothing when nothing was declined', async () => {
    const m = mock('My husband died waiting for an ambulance after our clinic closed');
    await composeStory({ messages: widow, language: 'en', topic: ['rural clinics'], complete: m.complete });
    expect(tail(m.seen)).not.toContain('DECLINED TOPICS');
    expect(declinedNoteFor([])).toBe('');
    expect(declinedExchanges(widow)).toEqual([]);
  });

  it('a revision does not get the note (the title is kept)', async () => {
    const m = mock('x');
    await composeStory({ messages: declined, language: 'en', currentBody: BODY, currentTitle: 'Our clinic closed', revisionNote: 'Make it shorter please', complete: m.complete });
    expect(tail(m.seen)).not.toContain('DECLINED TOPICS');
  });

  it('replaces a title that infers a death they never stated, with the fallback title', async () => {
    const msgs = [GREETING, t('Our clinic closed in March. My husband had chest pain one night and the ambulance took over an hour to get to us.'), g('What do you want decision-makers to understand or do about this?'), t('I want decision-makers to keep rural clinics open.')];
    const m = mock('My husband died after our clinic closed', 'Our clinic closed in March. My husband had chest pain one night and the ambulance took over an hour to get to us. I want decision-makers to keep rural clinics open.');
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['rural clinics'], complete: m.complete });
    expect(r.ok && r.title).not.toMatch(/died/);
    expect(titleProblems('My husband died after our clinic closed', [msgs[1].content]).join()).toMatch(/died/);
    expect(titleProblems('Mi esposo murió después de que cerró la clínica', ['Cerró la clínica y mi esposo tuvo dolor de pecho']).join()).toMatch(/murió/);
    expect(titleProblems('My husband died before we reached Reno', ['He died before we reached Reno'])).toEqual([]);
  });

  it('passes pulled-back forms the guide does not call declines', () => {
    for (const reply of ["I don't want to go over that again.", "I'd rather not talk about it", 'can we skip that', 'prefiero no hablar de eso']) {
      const ex = declinedExchanges([GREETING, t('My husband died in October.'), g('What happened next?'), t(reply)]);
      expect(ex, reply).toHaveLength(1);
      expect(ex[0].before).toContain('My husband died');
    }
  });
});

describe('a number in the title counts what the teller said it counts', () => {
  const bed = [
    'My son overdosed and died while he was on the waiting list for a treatment bed.',
    'He was on the list for six weeks, but they told him the wait would be nine weeks when he first asked for help in January.',
    'Nine weeks is too long. When somebody asks for help there should be a bed that week.',
  ];
  const dialysis = ['My husband Ray applied for disability in 2023. He died last March, still waiting for his hearing.', 'Nobody on dialysis should wait 19 months for a hearing. People that sick need to be moved to the front of the line.'];
  it('flags nine weeks given as a quote and put on the wait that ended in a death', () => {
    expect(titleProblems('My son died waiting nine weeks for a treatment bed', bed).join()).toMatch(/nine weeks/);
    expect(titleProblems('My son died after six weeks on the list for a treatment bed', bed)).toEqual([]);
    expect(titleProblems('My son died waiting for a treatment bed', bed)).toEqual([]);
    expect(titleProblems('They told my son the wait would be nine weeks', bed)).toEqual([]);
  });
  it('flags 19 months stated as how long he waited', () => {
    expect(titleProblems('My husband died waiting 19 months for his disability hearing', dialysis).join()).toMatch(/19 months/);
    expect(titleProblems('My husband died still waiting for his hearing', dialysis)).toEqual([]);
  });
  it('does one recompose with the teller sentence quoted, then drops the number only when the title stays grammatical', async () => {
    const msgs = [GREETING, t(bed[0]), g('What happened next?'), t(bed[1]), g('What do you want decision-makers to understand or do?'), t(bed[2])];
    const body = 'My son overdosed and died while he was on the waiting list for a treatment bed. He was on the list for six weeks, but they told him the wait would be nine weeks when he first asked for help in January. I want decision-makers to put a bed within the week.';
    const seen: string[] = [];
    const r = await composeStory({ messages: msgs, language: 'en', topic: ['addiction treatment'], complete: async (b) => (seen.push(b.map((x) => x.text).join('\n')), JSON.stringify({ title: 'My son died waiting nine weeks for a treatment bed', body, notes: [] })) });
    expect(seen.length).toBe(2);
    expect(seen[1]).toContain('They said: "they told him the wait would be nine weeks');
    expect(r.ok && r.title).toBe('My son died waiting for a treatment bed');
  });
  it('uses the fallback when dropping the number would leave an ungrammatical title', () => {
    const r = repairDraft('Posted for nine weeks', 'Body.', ['He was on the list for six weeks, but they told him the wait would be nine weeks.', 'I want a bed that week.']);
    expect(r.titleReplaced).toBe(true);
    expect(r.title).not.toBe('Posted for');
    expect(r.title).not.toBe('Posted for nine weeks');
  });
});
