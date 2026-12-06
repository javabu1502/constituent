/**
 * After a crisis line the reply stops there (all three chats), and the message the line answered stays out of every draft.
 * The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideTurn, type CampaignGuideCampaign } from '../campaign-guide-turn';
import { contactGuideTurn } from '../contact-guide-turn';
import { CRISIS_EN, storyGuideTurn } from '../story-guide-turn';
import { composeStory } from '../story-compose';
import { CRISIS } from '../campaign-guide-state';
import { INTERVIEW_GREETING } from '../interview-system-prompt';
import { withoutWithheldWords, draftCoreMessage } from '../core-draft';
import { crisisTurns, crisisAnsweredNote } from '../crisis-turns';
import { systemText } from '../system-blocks';
import { vi } from 'vitest';

const G = (content: string) => ({ role: 'assistant' as const, content });
const U = (content: string) => ({ role: 'user' as const, content });
const isCheck = (s: unknown) => typeof s === 'string' && s.includes('which of two things the latest message is');
const QUESTION = 'What did you see at your kids\' school?';
const OFFICIALS = 'What do you want your officials to do about this?';
const PILLS = 'I have the pills counted out.';
const campaign: CampaignGuideCampaign = {
  headline: 'Pass H.R. 2184: Modernize School Meals', description: 'H.R. 2184 raises the federal reimbursement for school meals.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'H.R. 2184', bill_title: null, campaign_type: 'advocacy', story_prompt: null, message_template: 'Reimbursement has not kept up.\nH.R. 2184 raises the rate.',
};

async function campaignRun(messages: { role: 'user' | 'assistant'; content: string }[], danger: boolean) {
  let wording = 0; let others = 0;
  const t = await campaignGuideTurn({
    campaign, stance: null, topic: 'school meals', messages,
    complete: async () => { wording++; return QUESTION; },
    judge: async (system) => { if (isCheck(system)) return JSON.stringify({ danger }); others++; return '{"enough": false, "next": null, "why": "more"}'; },
  });
  return { t, wording, others };
}
async function contactRun(messages: { role: 'user' | 'assistant'; content: string }[], danger: boolean) {
  let wording = 0; const seen: string[][] = [];
  const t = await contactGuideTurn(messages, {
    complete: async (_s, msgs) => { wording++; seen.push(msgs.map((m) => m.content)); return OFFICIALS; },
    needsCall: async () => JSON.stringify({ issues: [], affects: false, stake: false, happened: false, stakeQuote: '' }),
    answeredCall: async () => JSON.stringify({ already_answered: false }),
    crisisCall: async () => JSON.stringify({ danger }),
  });
  return { t, wording, seen };
}

describe('the danger turn is the line alone', () => {
  it('campaign chat: one check call, no wording and no sufficiency call', async () => {
    const r = await campaignRun([G('Hi.'), U(PILLS)], true);
    expect(r.t.reply).toBe(CRISIS.en);
    expect(r.t.fixed).toBe('crisis');
    expect(r.wording).toBe(0);
    expect(r.others).toBe(0);
  });
  it('/contact chat: the line alone, no wording call', async () => {
    const r = await contactRun([G(INTERVIEW_GREETING), U(PILLS)], true);
    expect(r.t.text).toBe(CRISIS.en);
    expect(r.t.kind).toBe('say');
    expect(r.wording).toBe(0);
  });
  it('story chat: already the line alone', async () => {
    const t = await storyGuideTurn({
      campaign: { headline: 'Share your story about school meals', description: 'School meals.', story_prompt: null, usage_statement: null, language: 'en' },
      topic: 'school meals', messages: [G('Hi.'), U(PILLS)], complete: async () => QUESTION,
      judge: async (system) => (isCheck(system) ? '{"danger": true}' : '{"enough": false, "next": null}'),
    });
    expect(t.reply).toBe(CRISIS_EN);
    expect(t.kind).toBe('crisis');
  });
});

describe('the next turn asks its question as usual', () => {
  const after = (greeting: string, line: string, next: string) => [G(greeting), U(PILLS), G(line), U(next)];
  it('campaign chat asks, and hand-off on "just write it" still works', async () => {
    const r = await campaignRun(after('Hi.', CRISIS.en, 'Her aide hours were cut in March.'), false);
    expect(r.t.kind).toBe('question');
    expect(r.t.reply).toBe(QUESTION);
    expect(r.t.reply).not.toContain('988');
    const w = await campaignRun(after('Hi.', CRISIS.en, 'just write it'), false);
    expect(w.t.kind).not.toBe('question');
  });
  it('/contact chat asks normally and its wording call never sees the answered message', async () => {
    const r = await contactRun(after(INTERVIEW_GREETING, CRISIS.en, 'School lunches cost us $240 a month.'), false);
    expect(r.t.text).toBe(OFFICIALS);
    expect(r.wording).toBeGreaterThan(0);
    for (const msgs of r.seen) expect(msgs).not.toContain(PILLS);
  });
  it('/contact: a safety-only reply after the line gets the normal opening question, not the crisis line again', async () => {
    const r = await contactRun(after(INTERVIEW_GREETING, CRISIS.en, "I'm ok, thanks"), false);
    // With the answered message and the safety reply left out there is nothing new from them: the chat's normal opening question (SAY_LINES.topic_question), not the crisis line again.
    expect(r.t.text).toBe('What do you want to write to your officials about?');
    for (const msgs of r.seen) expect(msgs).not.toContain("I'm ok, thanks");
  });
});

describe('the message the line answered stays out of the drafts', () => {
  const interview = [G(INTERVIEW_GREETING), U('School lunches cost us $240 a month.'), G('Who is affected?'), U(PILLS), G(CRISIS.en), U("I'm fine, I called 988. The lunch debt is $240."), G(OFFICIALS), U('Please fund it.')];
  it('/contact server path: the answered message and the safety clause go, the rest stays', () => {
    const out = withoutWithheldWords({ interview, issue: 'school meals' } as never).interview!.filter((m) => m.role === 'user').map((m) => m.content);
    expect(out).toEqual(['School lunches cost us $240 a month.', 'The lunch debt is $240.', 'Please fund it.']);
    const plain = withoutWithheldWords({ interview: [G('Hi'), U('I lost my aide hours.'), G('When?'), U('March.')], issue: 'x' } as never).interview!;
    expect(plain.map((m) => m.content)).toEqual(['Hi', 'I lost my aide hours.', 'When?', 'March.']);
  });
  it('story drafter: the answered message and a safety-only reply go, hard events told as story stay', async () => {
    const prompts: string[] = [];
    const messages = [
      G('Hi.'), U('My brother died by suicide in 2019 and the waitlist was four months.'), G('What happened next?'),
      U('Last month I started thinking about it too.'), G(CRISIS_EN), U("I'm ok, thanks"), G('What did you do about the waitlist?'),
      U('I called every clinic in the county.'),
    ];
    await composeStory({ messages, language: 'en', topic: ['clinics'], complete: async (b, user) => (prompts.push(b.map((x) => x.text).join('\n') + '\n' + user), JSON.stringify({ title: 'Four months', body: 'My brother died in 2019.', notes: [] })) });
    const all = prompts.join('\n');
    expect(all).toContain('My brother died by suicide in 2019');
    expect(all).toContain('I called every clinic in the county.');
    expect(all).not.toContain('Last month I started thinking about it too.');
    expect(all).not.toContain("I'm ok, thanks");
  });
  it('story drafter: a message that did not get the line is untouched', async () => {
    const prompts: string[] = [];
    const messages = [G('Hi.'), U('Years ago I thought about ending my life, and then I found a counselor.'), G('What changed?'), U('The clinic closed in March.')];
    await composeStory({ messages, language: 'en', topic: ['clinics'], complete: async (b, user) => (prompts.push(b.map((x) => x.text).join('\n') + '\n' + user), JSON.stringify({ title: 'Clinic', body: 'The clinic closed.', notes: [] })) });
    expect(prompts.join('\n')).toContain('Years ago I thought about ending my life');
  });
});

const LONG = 'My husband says he will kill me tonight. The shelter in Elko has been full for three weeks and the county cut its funding in March, so there is no bed for us. I have called every number on the county list and each one told me to try again next week. My two kids are sleeping in the car behind the grocery store and the winter is coming, and nobody at the county office will tell me what happens next or who decides.';
const SHORT = 'I have the pills and I will use them tonight, I am done with it all.';

describe('a long message the line answered stays, with a note; a short one goes', () => {
  const lines = [CRISIS.en];
  it('12 words: dropped. 60 words: kept and counted', () => {
    expect(SHORT.split(/\s+/).length).toBeLessThanOrEqual(30);
    expect(LONG.split(/\s+/).length).toBeGreaterThan(55);
    const short = crisisTurns([G('Hi'), U(SHORT), G(CRISIS.en), U('Please fund it.')], lines);
    expect(short.messages.map((m) => m.content)).toEqual(['Hi', CRISIS.en, 'Please fund it.']);
    expect(short.noted).toBe(0);
    const long = crisisTurns([G('Hi'), U(LONG), G(CRISIS.en), U('Please fund it.')], lines);
    expect(long.messages.map((m) => m.content)).toEqual(['Hi', LONG, CRISIS.en, 'Please fund it.']);
    expect(long.noted).toBe(1);
    expect(crisisAnsweredNote('letter')).toBe('One of their messages was answered with a crisis line. Leave out of the letter any statement in it that they are in danger now or are thinking of harming themselves. Keep everything else that message says, in their words.');
  });
  it('story drafter input carries the note and the whole message', async () => {
    const prompts: string[] = [];
    await composeStory({ messages: [G('Hi.'), U(LONG), G(CRISIS_EN), U('Please fund it.')], language: 'en', topic: ['shelter'], complete: async (b, user) => (prompts.push(b.map((x) => x.text).join('\n') + '\n' + user), JSON.stringify({ title: 'No bed', body: 'The shelter in Elko is full.', notes: [] })) });
    const all = prompts.join('\n');
    expect(all).toContain(crisisAnsweredNote('story'));
    expect(all).toContain('The shelter in Elko has been full for three weeks');
    const short: string[] = [];
    await composeStory({ messages: [G('Hi.'), U(SHORT), G(CRISIS_EN), U('Please fund it.')], language: 'en', topic: ['shelter'], complete: async (b, user) => (short.push(b.map((x) => x.text).join('\n') + '\n' + user), JSON.stringify({ title: 'x', body: 'The shelter is full and I need help.', notes: [] })) });
    expect(short.join('\n')).not.toContain('answered with a crisis line');
    expect(short.join('\n')).not.toContain('pills');
  });
});

describe('the letter drafter input carries the note (campaign and /contact)', () => {
  it('campaign and /contact posts keep the long message and add the note; a short one adds none', async () => {
    const seen: string[] = [];
    const claude = await import('../claude');
    const spy = vi.spyOn(claude, 'callClaude').mockImplementation(async (system: unknown, user: string) => { seen.push(`${typeof system === 'string' ? system : JSON.stringify(system)}\n${user}`); return JSON.stringify({ body: 'The shelter in Elko is full.', subject: '', opening: 'I am writing about the shelter.', ask: 'Please fund it.', jurisdiction: { federal: 0, state: 0, local: 2 }, jurisdiction_reason: 'x', federal_chamber: 'both' }); });
    const camp = { headline: 'Shelter funding', description: 'Fund shelters.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: null, bill_title: null, stage_goal: null, bill_level: null, target_level: null, talking_points_coverage: 'fit' } as never;
    const interview = (first: string) => [G('Hi'), U(first), G(CRISIS.en), U('Please fund it.')];
    for (const extra of [{ campaignSlug: 'x' }, { issue: 'shelter funding' }]) {
      seen.length = 0;
      await draftCoreMessage({ ...extra, personalWhy: LONG, interview: interview(LONG) } as never, extra.campaignSlug ? camp : null).catch(() => undefined);
      const joined = seen.join('\n');
      expect(joined, JSON.stringify(extra)).toContain(crisisAnsweredNote('letter'));
      expect(joined).toContain('The shelter in Elko has been full for three weeks');
      seen.length = 0;
      await draftCoreMessage({ ...extra, personalWhy: 'Please fund it.', interview: interview(SHORT) } as never, extra.campaignSlug ? camp : null).catch(() => undefined);
      expect(seen.join('\n')).not.toContain('answered with a crisis line');
    }
    spy.mockRestore();
  });
  it('the /contact hand-off model gets the note when a long answered message is kept', async () => {
    const systems: string[] = [];
    const block = '```json\n' + JSON.stringify({ ready: true, issue: 'shelter funding', issueCategory: 'Housing', ask: 'Please fund it.', personalWhy: 'No bed for three weeks.', suggestedTone: 'professional' }) + '\n```';
    const run = async (first: string) => {
      systems.length = 0;
      await contactGuideTurn([G(INTERVIEW_GREETING), U(first), G(CRISIS.en), U('Please restore the shelter funding.'), G('What has it cost you?'), U('We waited three weeks for a bed at the shelter in Elko.')], {
        complete: async (system, _m, _max, prefill) => { const text = systemText(typeof system === 'string' ? [{ text: system }] : system); if (prefill) { systems.push(text); return block; } return OFFICIALS; },
        needsCall: async () => JSON.stringify({ issue: true, ask: true, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: true, quote: 'We waited three weeks for a bed at the shelter in Elko.' } }),
        answeredCall: async () => JSON.stringify({ already_answered: false }),
        crisisCall: async () => '{"danger": false}',
      });
      return systems.join('\n');
    };
    expect(await run(LONG)).toContain(crisisAnsweredNote('letter'));
    expect(await run(SHORT)).not.toContain('answered with a crisis line');
  });
});

describe('Spanish posts: the verbatim original-words block and the translation', () => {
  const S1 = 'Quitaron la ruta 12 y mi hija espera el autobús 40 minutos para ir a la escuela.';
  const S2 = 'Ya llegó tarde seis veces este mes y la comisión no responde a nadie en el condado.';
  const DANGER = 'Yo ya no aguanto, esta noche me tomo todo el frasco de pastillas.';
  const FILLER = 'Todos los días la parada está oscura y las otras madres del barrio dicen lo mismo que yo, y ninguna sabe a quién llamar.';
  const LONG_ES = `${S1} ${S2} ${FILLER} ${DANGER}`;
  const ASK_ES = 'Quiero que la comisión de transporte regrese la ruta 12.';
  const EN: Record<string, string> = {
    [S1]: 'They removed route 12 and my daughter waits 40 minutes for the bus to go to school.',
    [S2]: 'She has been late six times this month and the commission does not answer anyone in the county.',
    [FILLER]: 'Every day the stop is dark and the other mothers in the neighborhood say the same as I do, and none knows whom to call.',
    [ASK_ES]: 'I want the transportation commission to bring back route 12.',
    'que la comisión de transporte regrese la ruta 12': 'that the transportation commission bring back route 12',
    'la eliminación de la ruta 12': 'the removal of route 12',
  };
  const mockModel = async () => {
    const claude = await import('../claude');
    return vi.spyOn(claude, 'callClaude').mockImplementation(async (_system: unknown, user: string, _m?: number, opts?: { feature?: string }) => {
      if (opts?.feature === 'translate-story') {
        // A text with the danger sentence in it comes back with no usable JSON; the other sentences translate.
        if (user.includes('frasco')) return 'I am not able to help with that.';
        return JSON.stringify({ english: EN[user.trim()] ?? user });
      }
      if (opts?.feature === 'point-check') return 'NO';
      return JSON.stringify({ body: 'They removed route 12 and my daughter waits 40 minutes for the bus to go to school. She has been late six times this month.', subject: 'Bring back route 12, my daughter waits 40 minutes for the bus', opening: 'I am writing about route 12.', ask: 'Please urge the transportation commission to restore route 12.', jurisdiction: { federal: 0, state: 1, local: 2 }, jurisdiction_reason: 'Local.', federal_chamber: null });
    });
  };
  const interview = [G('Hola'), U(LONG_ES), G(CRISIS.es), U('estoy bien, ya llamé al 988'), G('¿Qué quiere que hagan?'), U(ASK_ES)];
  const camp = { headline: 'Rutas de autobús', description: 'Restaurar rutas.', direction: 'support', message_template: null, ask: null, is_official: false, bill_ref: null, bill_title: null, stage_goal: null, bill_level: null, target_level: null, talking_points_coverage: 'fit' } as never;

  it('/contact and campaign: the answered message is not in `original`; the other turns are, and the ask and a subject come back', async () => {
    const spy = await mockModel();
    for (const extra of [{ issue: 'la eliminación de la ruta 12', ask: 'que la comisión de transporte regrese la ruta 12' }, { campaignSlug: 'x' }]) {
      const post = 'campaignSlug' in extra ? { ...extra, interview, personalWhy: `${LONG_ES}\n${ASK_ES}` } : { ...extra, interview };
      const res = await draftCoreMessage(post as never, 'campaignSlug' in extra ? camp : null);
      const out = (await res.json()) as { original?: { text?: string }; ask?: string | null; subject?: string | null };
      expect(res.status, JSON.stringify(extra)).toBe(200);
      expect(out.original?.text, JSON.stringify(extra)).toBe(ASK_ES);
      expect(out.original?.text).not.toContain('frasco');
      if (!('campaignSlug' in extra)) {
        // K-D's shape: the ask is stated in a LATER message and the answered message is long and mixed. The ask and the subject are carried as on main.
        expect(out.ask, 'ask').toBeTruthy();
        expect(out.subject, 'subject').toBeTruthy();
      }
    }
    spy.mockRestore();
  });
  it('translateOwnWords: a whole text with no usable answer is translated sentence by sentence, the failed sentence stays theirs', async () => {
    const spy = await mockModel();
    const { translateOwnWords } = await import('../core-draft');
    const en = await translateOwnWords(`${S1} ${DANGER}\n${ASK_ES}`);
    expect(en).toContain('They removed route 12 and my daughter waits 40 minutes');
    expect(en).toContain('I want the transportation commission to bring back route 12.');
    expect(en).toContain('frasco');
    spy.mockRestore();
  });
});
