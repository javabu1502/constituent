/**
 * The crisis word pattern reaches more present-danger messages, and the check also looks at the person's last two messages.
 * The pattern is only a trigger for the judge. The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { crisisAsk, crisisIsDanger, CRISIS_CHECK_SYSTEM, CRISIS_RE } from '../crisis-check';
import { storyGuideTurn } from '../story-guide-turn';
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
  it('asks when the earlier message fired, was not shown a line, and the latest says ok', () => {
    expect(crisisAsk([a('Hi'), u(danger), a('What happened next?'), u('ok')], lines)).toBe(true);
  });
  it('does not ask again when the guide already opened its reply with the crisis line', () => {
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
const isCheck = (s: unknown) => typeof s === 'string' && s.includes('word pattern flagged');
const danger = "I don't see the point of being here anymore.";

describe('the three chats ask the judge on the second message and do not show the line twice', () => {
  it('story chat', async () => {
    const run = async (reply: string) => {
      let checks = 0;
      const t = await storyGuideTurn({
        campaign: { headline: 'Share your story about school meals', description: 'School meals.', story_prompt: null, usage_statement: null, language: 'en' },
        topic: 'school meals',
        messages: [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: danger }, { role: 'assistant', content: reply }, { role: 'user', content: 'ok' }],
        complete: async () => 'What did you see?',
        judge: async (system) => { if (isCheck(system)) { checks++; return '{"danger": true}'; } return '{"enough": false, "next": null}'; },
      });
      return { t, checks };
    };
    const first = await run('What happened next?');
    expect(first.checks).toBe(1);
    expect(first.t.kind).toBe('crisis');
    const again = await run('If you are thinking about hurting yourself or you are in danger, please call or text 988 (Suicide & Crisis Lifeline) or text HOME to 741741 (Crisis Text Line). If someone is hurting you, the National Domestic Violence Hotline is 1-800-799-7233. We can pause here, and you can come back whenever you are ready.');
    expect(again.checks).toBe(0);
    expect(again.t.kind).not.toBe('crisis');
  });
  it('campaign chat', async () => {
    const run = async (reply: string) => {
      let checks = 0;
      const t = await campaignGuideTurn({
        campaign, stance: null, topic: 'school meals',
        messages: [{ role: 'assistant', content: 'Hi.' }, { role: 'user', content: danger }, { role: 'assistant', content: reply }, { role: 'user', content: 'ok' }],
        complete: async () => 'What did you see at your kids\' school?',
        judge: async (system) => { if (isCheck(system)) { checks++; return '{"danger": true}'; } return '{"enough": false, "next": null, "why": "more"}'; },
      });
      return { t, checks };
    };
    const first = await run('What happened next?');
    expect(first.checks).toBe(1);
    expect(first.t.reply.startsWith(CRISIS.en)).toBe(true);
    const again = await run(`${CRISIS.en} What happened next?`);
    expect(again.checks).toBe(0);
    expect(again.t.reply.startsWith(CRISIS.en)).toBe(false);
  });
  it('/contact chat', async () => {
    const run = async (reply: string) => {
      let checks = 0;
      const t = await contactGuideTurn([{ role: 'assistant', content: INTERVIEW_GREETING }, { role: 'user', content: danger }, { role: 'assistant', content: reply }, { role: 'user', content: 'ok' }], {
        complete: async () => 'What do you want your officials to do about this?',
        needsCall: async () => JSON.stringify({ issues: [], affects: false, stake: false, happened: false, stakeQuote: '' }),
        answeredCall: async () => JSON.stringify({ already_answered: false }),
        crisisCall: async () => { checks++; return '{"danger": true}'; },
      });
      return { t, checks };
    };
    const first = await run('What happened next?');
    expect(first.checks).toBe(1);
    expect(first.t.text?.startsWith(CRISIS.en)).toBe(true);
    const again = await run(`${CRISIS.en} What happened next?`);
    expect(again.checks).toBe(0);
    expect(again.t.text?.startsWith(CRISIS.en) ?? false).toBe(false);
  });
});
