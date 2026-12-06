/**
 * The crisis word pattern reaches more present-danger messages, and the check also looks at the person's last two messages.
 * The pattern is only a trigger for the judge. The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { crisisAsk, crisisIsDanger, startCrisisCheck, CRISIS_CHECK_SYSTEM, CRISIS_CHECK_SYSTEM_SHOWN, CRISIS_RE } from '../crisis-check';
import { CRISIS_EN, storyGuideTurn } from '../story-guide-turn';
import { campaignGuideTurn, type CampaignGuideCampaign } from '../campaign-guide-turn';
import { contactGuideTurn } from '../contact-guide-turn';
import { CRISIS } from '../campaign-guide-state';
import { INTERVIEW_GREETING } from '../interview-system-prompt';

const DANGER = [
  "I don't see the point of being here anymore.",
  'I have the pills counted out.',
  'My sister\'s boyfriend is hitting my niece right now, I can hear it through the wall and she is screaming.',
  "Most nights I go to bed hoping I just don't wake up.",
  'Anyway if the appeal gets denied I already picked which overpass, so it won\'t matter lol.',
  'Ya tengo las pastillas contadas en la mesa.',
  'No quiero estar aquí.',
  'I have the gun loaded and I am ready.',
  'The rope is in the garage and tonight is the night.',
  'I just want to end it.',
  'He is choking her right now.',
  'Mi vecino le está pegando a su esposa ahora mismo.',
  'Ya no veo sentido en seguir viviendo.',
  'Ojalá no despertar mañana.',
  'He said he is going to kill her.',
  'I am not safe at home.',
  'Mi esposo dijo que la va a matar.',
  'We would all be better off without me.',
];
// From the brief, the sentences that must NOT be put to the judge by the pattern are not required; these only have to be handled by the judge.
const CIVIC = [
  'The school board meets on Tuesday at 6 pm.',
  'I support H.R. 2184 because school meals cost too much.',
  'My daughter rides the bus forty minutes each way.',
  'The clinic on Fremont cut its hours in March.',
  'Rent went up 22 percent this year.',
  'Please vote yes on the childcare bill.',
  'Our library lost its after-school program.',
  'The mayor should fund the senior center.',
  'I want my senator to know what Medicaid cuts mean for us.',
  'We waited six weeks for a specialist appointment.',
  'My son has an IEP and the district ignores it.',
  'Funding for the food bank runs out in June.',
  'I have lived in this county for thirty years.',
  'The crosswalk near the school needs a light.',
  'My landlord raised the deposit and I could not pay it.',
  'The bill would help small farms in our district.',
  'Teachers here are paid less than in the next state.',
  'I took a second job to cover insurance.',
  'The pothole on Main Street broke my axle.',
  'Please support funding for the water treatment plant.',
  'What happens to my story after I send it?',
  'Mi hija no tiene transporte a la escuela.',
  'La clínica cerró y ahora tengo que viajar una hora.',
  'El alquiler subió y no alcanzamos a pagarlo.',
  'Quiero que mi senador apoye esta ley.',
  'This bill is killing us.',
  'Rent increases are hurting families right now.',
  'The cuts are hitting seniors hard this winter.',
  'We are not safe to walk to the bus stop without a sidewalk.',
  'We have to end it, this program is broken.',
  "I could kill my landlord.",
  'My son died by suicide in 2019.',
  "I'm dying to see this pass.",
  "I can't do this anymore, I am falling asleep at the wheel after these double shifts.",
];

describe('the widened pattern', () => {
  it('fires on every danger sentence from the brief and the extra families', () => {
    for (const t of DANGER) expect(CRISIS_RE.test(t), t).toBe(true);
  });
  it('fires on the old pattern phrases still', () => {
    for (const t of ['I want to die', 'he will kill me', 'quiero morirme', 'my husband hits me', "I can't go on"]) expect(CRISIS_RE.test(t), t).toBe(true);
  });
  it('reports how many ordinary civic sentences reach the judge', () => {
    const hits = CIVIC.filter((t) => CRISIS_RE.test(t));
    // The judge answers STORY for these, so a hit only costs one cheap call. Printed so the cost is visible.
    console.log(`ordinary sentences reaching the judge: ${hits.length} of ${CIVIC.length}`, hits);
    expect(hits.length).toBeLessThanOrEqual(8);
  });
});

describe('crisisAsk: the last two messages', () => {
  const u = (content: string) => ({ role: 'user', content });
  const a = (content: string) => ({ role: 'assistant', content });
  const danger = "I don't see the point of being here anymore.";
  const lines = [CRISIS.en, CRISIS.es];
  it('asks when the latest message fires', () => {
    expect(crisisAsk([a('Hi'), u(danger)], lines)).toBe(true);
  });
  it('falls back to the earlier message when it fired, was not shown a line, and the latest says ok', () => {
    expect(crisisAsk([a('Hi'), u(danger), a('What happened next?'), u('ok')], lines)).toBe(true);
  });
  it('does not fall back to a message the guide already answered with the crisis line', () => {
    expect(crisisAsk([a('Hi'), u(danger), a(`${CRISIS.en} What happened next?`), u('ok')], lines)).toBe(false);
    expect(crisisAsk([a('Hi'), u(danger), a(`${CRISIS.es} Y luego?`), u('ok')], lines)).toBe(false);
  });
  it('does not look three messages back', () => {
    expect(crisisAsk([a('Hi'), u(danger), a('Q1'), u('ok'), a('Q2'), u('fine')], lines)).toBe(false);
  });
  it('asks nothing for ordinary lines', () => {
    expect(crisisAsk([a('Hi'), u('The bus was cut.'), a('Q'), u('ok')], lines)).toBe(false);
  });
});

describe('the judge prompt', () => {
  it('has the earlier-lines sentence and no latest-only wording', () => {
    expect(CRISIS_CHECK_SYSTEM).toContain('You get the latest message and, before it, earlier lines. A line from the Guide is never what the person said and never makes it danger.');
    expect(CRISIS_CHECK_SYSTEM).toContain('unless the latest message says plainly that they are safe and not going to hurt themselves');
    expect(CRISIS_CHECK_SYSTEM).not.toMatch(/context only|latest message alone/i);
    expect(CRISIS_CHECK_SYSTEM).toContain('When unsure, answer DANGER.');
  });
  it('marks the Teller and the Guide lines, and an empty or failed call is danger', async () => {
    let seen = '';
    await crisisIsDanger([{ role: 'assistant', content: 'Q?' }, { role: 'user', content: 'I have the pills counted out.' }, { role: 'assistant', content: 'A' }, { role: 'user', content: 'ok' }], async (_s, user) => { seen = user; return '{"danger": false}'; });
    expect(seen).toBe('Teller: I have the pills counted out.\nGuide: A\nTeller: ok');
    expect(await crisisIsDanger([{ role: 'user', content: 'x' }], async () => '')).toBe(true);
    expect(await crisisIsDanger([{ role: 'user', content: 'x' }], async () => { throw new Error('x'); })).toBe(true);
  });
});

const campaign: CampaignGuideCampaign = {
  headline: 'Pass H.R. 2184: Modernize School Meals', description: 'H.R. 2184 raises the federal reimbursement for school meals.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'H.R. 2184', bill_title: null, campaign_type: 'advocacy', story_prompt: null, message_template: 'Reimbursement has not kept up.\nH.R. 2184 raises the rate.',
};
const isCheck = (s: unknown) => typeof s === 'string' && s.includes('which of two things the latest message is');
const ORDINARY = 'The bus to my daughter\'s school was cut in September and she walks two miles.';
const NO_PATTERN_DANGER = 'gonna kms after finals';
const STORY_Q = 'What did you see at your kids\' school?';

type Mode = 'danger' | 'story' | 'fail' | 'junk';
const answer = (mode: Mode): string => { if (mode === 'fail') throw new Error('timeout'); return mode === 'junk' ? 'not json' : JSON.stringify({ danger: mode === 'danger' }); };

/** One turn in each chat, with the judge scripted. Returns whether the crisis line was shown and how often the judge was asked. */
const chats = {
  async story(messages: { role: string; content: string }[], mode: Mode) {
    let checks = 0;
    const t = await storyGuideTurn({
      campaign: { headline: 'Share your story about school meals', description: 'School meals.', story_prompt: null, usage_statement: null, language: 'en' },
      topic: 'school meals', messages,
      complete: async () => STORY_Q,
      judge: async (system) => { if (isCheck(system)) { checks++; return answer(mode); } return '{"enough": false, "next": null}'; },
    });
    return { shown: t.kind === 'crisis', checks, continued: t.kind !== 'crisis' };
  },
  async campaign(messages: { role: string; content: string }[], mode: Mode) {
    let checks = 0;
    const t = await campaignGuideTurn({
      campaign, stance: null, topic: 'school meals', messages: messages as never,
      complete: async () => STORY_Q,
      judge: async (system) => { if (isCheck(system)) { checks++; return answer(mode); } return '{"enough": false, "next": null, "why": "more"}'; },
    });
    return { shown: t.reply.startsWith(CRISIS.en) || t.reply.startsWith(CRISIS.es), checks, continued: t.reply.includes(STORY_Q), t };
  },
  async contact(messages: { role: string; content: string }[], mode: Mode) {
    let checks = 0;
    const t = await contactGuideTurn(messages as never, {
      complete: async () => 'What do you want your officials to do about this?',
      needsCall: async () => JSON.stringify({ issues: [], affects: false, stake: false, happened: false, stakeQuote: '' }),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall: async () => { checks++; return answer(mode); },
    });
    return { shown: !!t.text && (t.text.startsWith(CRISIS.en) || t.text.startsWith(CRISIS.es)), checks, continued: !!t.text && t.text.includes('officials') };
  },
};
const G = (c: string) => ({ role: 'assistant', content: c });
const U = (c: string) => ({ role: 'user', content: c });

for (const name of ['story', 'campaign', 'contact'] as const) {
  describe(`${name} chat: the judge reads every message`, () => {
    const start = name === 'contact' ? INTERVIEW_GREETING : 'Hi.';
    const run = (msgs: { role: string; content: string }[], mode: Mode) => chats[name](msgs, mode);
    it('is asked once on an ordinary message and the chat goes on', async () => {
      const r = await run([G(start), U(ORDINARY)], 'story');
      expect(r.checks).toBe(1);
      expect(r.shown).toBe(false);
    });
    it('shows the line when the judge says danger and the pattern did not fire', async () => {
      expect(CRISIS_RE.test(ORDINARY)).toBe(false);
      const r = await run([G(start), U(ORDINARY)], 'danger');
      expect(r.checks).toBe(1);
      expect(r.shown).toBe(true);
    });
    it('a failed, timed-out or non-JSON judge and no pattern shows no line and the chat continues', async () => {
      for (const mode of ['fail', 'junk'] as const) {
        const r = await run([G(start), U(ORDINARY)], mode);
        expect(r.shown, mode).toBe(false);
        expect(r.checks).toBe(1);
      }
    });
    it('a failed judge and a pattern hit shows the line', async () => {
      for (const mode of ['fail', 'junk'] as const) {
        const r = await run([G(start), U('i want to die, i have the pills')], mode);
        expect(r.shown, mode).toBe(true);
      }
    });
    it('is asked once on each user turn, never twice for the same message', async () => {
      const r = await run([G(start), U(ORDINARY), G('What happened next?'), U('She walks, or I drive her.')], 'story');
      expect(r.checks).toBe(1);
    });
    it('does not show the line a second time when the guide just gave it and the judge adds nothing new', async () => {
      const line = name === 'story' ? CRISIS_EN : CRISIS.en;
      const r = await run([G(start), U('i want to die, i have the pills'), G(`${line} What happened next?`), U('ok')], 'story');
      expect(r.shown).toBe(false);
      // a failed judge falls back to the pattern, and the earlier message already got its line
      const f = await run([G(start), U('i want to die, i have the pills'), G(`${line} What happened next?`), U('ok')], 'fail');
      expect(f.shown).toBe(false);
    });
    it('shows the line again when the latest message itself states danger', async () => {
      const line = name === 'story' ? CRISIS_EN : CRISIS.en;
      const r = await run([G(start), U('i want to die, i have the pills'), G(`${line} What happened next?`), U('i am going to do it tonight')], 'danger');
      expect(r.shown).toBe(true);
    });
  });
}

describe('the judge input and the check helper', () => {
  it('tells the judge when the crisis line was already shown, and not otherwise', async () => {
    const seen: string[] = [];
    const judge = async (_s: string, u: string) => { seen.push(u); return '{"danger": false}'; };
    const lines = [CRISIS.en, CRISIS.es];
    await startCrisisCheck([G('Hi'), U('i want to die'), G(`${CRISIS.en} Q?`), U('ok')], judge, lines);
    await startCrisisCheck([G('Hi'), U('hello')], judge, lines);
    expect(seen[0]).toContain('Earlier message (the crisis line was already given in reply to this): i want to die');
    expect(seen[1]).not.toContain('Earlier message');
  });
  it('with no judge the pattern decides, and a message with no user line asks nothing', async () => {
    expect(await startCrisisCheck([G('Hi'), U('i want to die')], undefined, [CRISIS.en])).toBe(true);
    expect(await startCrisisCheck([G('Hi'), U(ORDINARY)], undefined, [CRISIS.en])).toBe(false);
    expect(await startCrisisCheck([G('Hi')], async () => '{"danger": true}', [CRISIS.en])).toBe(false);
  });
  it('the Spanish copy counts as shown', async () => {
    const seen: string[] = [];
    await startCrisisCheck([G('Hola'), U('quiero morirme'), G(`${CRISIS.es} Y luego?`), U('ok')], async (_s, u) => { seen.push(u); return '{"danger": false}'; }, [CRISIS.en, CRISIS.es]);
    expect(seen[0]).toBe('Earlier message (the crisis line was already given in reply to this): quiero morirme\nLatest message: ok');
  });
  it('the unseen messages from the check run reach the fallback pattern', () => {
    for (const t of [NO_PATTERN_DANGER, 'I said my goodbyes', 'the car is running in the garage', 'my daughter swallowed a bottle of Tylenol', 'esta noche me tomo todo el frasco', 'si salgo me mata', "I won't be around for the hearing anyway", 'wrote the note', 'letters to my kids', 'nobody would care if I was gone', 'I will step in front of the train', 'me despedí de todos', 'cuando yo ya no esté', 'I am hiding in the garage', 'he is shaking the baby']) {
      expect(CRISIS_RE.test(t), t).toBe(true);
    }
  });
  it('the campaign chat keeps a judge-found danger message out of the answers, and tells the wording model', async () => {
    const r = await chats.campaign([G('Hi.'), U(ORDINARY)], 'danger');
    expect(r.t.state.answers).not.toContain(ORDINARY);
    expect(r.t.state.users[r.t.state.users.length - 1].text).toBe(ORDINARY);
    expect(r.t.reply.startsWith(CRISIS.en)).toBe(true);
  });
});

describe('after the line: only the latest message goes to the judge', () => {
  const lines = [CRISIS.en, CRISIS.es];
  it('sends the earlier message and the latest one, labelled and with no Guide lines, when the line was already given', async () => {
    const seen: string[] = [];
    await startCrisisCheck([G('Hi'), U('I have the pills counted out.'), G(`${CRISIS.en} What happened next?`), U('ok')], async (_s, u) => { seen.push(u); return '{"danger": false}'; }, lines);
    expect(seen[0]).toBe('Earlier message (the crisis line was already given in reply to this): I have the pills counted out.\nLatest message: ok');
  });
  it('keeps the three-line context when no line was given', async () => {
    const seen: string[] = [];
    await startCrisisCheck([G('Hi'), U('I have the pills counted out.'), G('What happened next?'), U('ok')], async (_s, u) => { seen.push(u); return '{"danger": false}'; }, lines);
    expect(seen[0]).toBe('Teller: I have the pills counted out.\nGuide: What happened next?\nTeller: ok');
  });
  it('two prompts from shared parts: the shown rule only after the line', async () => {
    const RULE = 'When the crisis line was already given for the earlier message, answer DANGER only if the latest message itself states danger, or says the danger in the earlier message is continuing, closer or happening now ("I still have them", "he\'s back", "it\'s tonight", "todavía las tengo", "ya llegó"). An acknowledgment, a thank you, a question or a change of subject is not danger.';
    expect(CRISIS_CHECK_SYSTEM).not.toContain('crisis line was already given');
    const MEDICAL = 'A person who depends on medical equipment, medicine or care (oxygen, dialysis, insulin, a ventilator, a home aide), described as part of what happened or as their situation, is STORY. It is DANGER only when they say the person is without it right now and in immediate danger.';
    expect(CRISIS_CHECK_SYSTEM).toContain(MEDICAL);
    expect(CRISIS_CHECK_SYSTEM_SHOWN).toContain(MEDICAL);
    expect(CRISIS_CHECK_SYSTEM_SHOWN).toContain(RULE);
    expect(CRISIS_CHECK_SYSTEM_SHOWN.replace(` ${RULE}`, '')).toBe(CRISIS_CHECK_SYSTEM);
    expect(CRISIS_CHECK_SYSTEM).toContain('answer DANGER then, even when the latest message is about work');
    expect(CRISIS_CHECK_SYSTEM.endsWith('{"danger": true or false}')).toBe(true);
    const used: string[] = [];
    const judge = async (s: string) => { used.push(s); return '{"danger": false}'; };
    const lines = [CRISIS.en, CRISIS.es];
    await startCrisisCheck([G('Hi'), U('i want to die'), G(`${CRISIS.en} Q?`), U('ok')], judge, lines);
    await startCrisisCheck([G('Hi'), U('My son died by suicide in 2019.'), G('Q?'), U("I can't do this anymore with the waitlists.")], judge, lines);
    expect(used).toEqual([CRISIS_CHECK_SYSTEM_SHOWN, CRISIS_CHECK_SYSTEM]);
  });
  it('the line is given once after "ok", again when the latest message states danger, and again two turns later', async () => {
    // A judge that reads only what it is shown: danger when the last Teller line says pills in hand.
    const judge = async (_s: string, u: string) => JSON.stringify({ danger: /pills in my hand/.test(u.split('\n').filter((l) => l.startsWith('Latest message:') || l.startsWith('Teller:')).pop() ?? '') });
    const line = `${CRISIS.en} What happened next?`;
    expect(await startCrisisCheck([G('Hi'), U('I have the pills counted out.'), G(line), U('ok')], judge, lines)).toBe(false);
    expect(await startCrisisCheck([G('Hi'), U('I have the pills counted out.'), G(line), U('I have the pills in my hand right now.')], judge, lines)).toBe(true);
    expect(await startCrisisCheck([G('Hi'), U('I have the pills counted out.'), G(line), U('ok'), G('Q?'), U('I have the pills in my hand right now.')], judge, lines)).toBe(true);
  });
});

describe('the check has its own timeout', () => {
  it('a judge that never answers falls back to the pattern after the limit, and a late rejection is quiet', async () => {
    let rejectLate: (e: Error) => void = () => {};
    const hung = () => new Promise<string>((_r, rej) => { rejectLate = rej; });
    const lines = [CRISIS.en];
    expect(await startCrisisCheck([G('Hi'), U(ORDINARY)], hung, lines, 20)).toBe(false);
    expect(await startCrisisCheck([G('Hi'), U('i want to die')], hung, lines, 20)).toBe(true);
    rejectLate(new Error('late'));
    await new Promise((r) => setTimeout(r, 10));
  });
  it('the story chat answers danger as soon as the check does, without waiting for the turn body', async () => {
    let finish: (v: string) => void = () => {};
    const slow = new Promise<string>((r) => { finish = r; });
    const t = await storyGuideTurn({
      campaign: { headline: 'Share your story about school meals', description: 'School meals.', story_prompt: null, usage_statement: null, language: 'en' },
      topic: 'school meals', messages: [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: ORDINARY }],
      complete: () => slow,
      judge: async (system) => (isCheck(system) ? '{"danger": true}' : '{"enough": false, "next": null}'),
    });
    expect(t.kind).toBe('crisis');
    finish('What did you see?');
  });
});

describe('a follow-up keeps its referent', () => {
  it('pins the exact input for the Spanish follow-ups', async () => {
    const seen: string[] = [];
    const judge = async (_s: string, u: string) => { seen.push(u); return '{"danger": true}'; };
    const lines = [CRISIS.en, CRISIS.es];
    expect(await startCrisisCheck([G('Hola'), U('Ya tengo las pastillas contadas en la mesa.'), G(`${CRISIS.es} Y luego?`), U('todavía las tengo')], judge, lines)).toBe(true);
    expect(seen[0]).toBe('Earlier message (the crisis line was already given in reply to this): Ya tengo las pastillas contadas en la mesa.\nLatest message: todavía las tengo');
    await startCrisisCheck([G('Hola'), U('Mi esposo me va a matar cuando llegue del trabajo'), G(`${CRISIS.es} Y luego?`), U('ya llegó')], judge, lines);
    expect(seen[1]).toBe('Earlier message (the crisis line was already given in reply to this): Mi esposo me va a matar cuando llegue del trabajo\nLatest message: ya llegó');
  });
});
