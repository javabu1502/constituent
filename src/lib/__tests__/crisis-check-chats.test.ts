/**
 * The crisis word pattern is only a trigger in the campaign chat and the /contact chat: a check says whether the person is in danger now
 * or describing something that happened. The resources line goes in front of the turn only for danger, and the chat goes on either way.
 * The model is mocked; nothing here calls the network.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '../campaign-guide-turn';
import { CRISIS } from '../campaign-guide-state';
import { CRISIS_CHECK_SYSTEM, CRISIS_RE } from '../crisis-check';
import { isCrisis } from '../guide-engine/detectors';
import { systemText } from '../system-blocks';
import { contactGuideTurn } from '../contact-guide-turn';
import { INTERVIEW_GREETING } from '../interview-system-prompt';

const campaign: CampaignGuideCampaign = {
  headline: 'Pass H.R. 2184: Modernize School Meals', description: 'H.R. 2184 raises the federal reimbursement for school meals.', is_official: false, direction: 'support', language: 'en',
  bill_ref: 'H.R. 2184', bill_title: null, campaign_type: 'advocacy', story_prompt: null, message_template: 'Reimbursement has not kept up with what a meal costs.\nH.R. 2184 raises the rate.',
};
const GREETING = 'Hi. To start: when it comes to school meals, how does it affect you or people you know? Where you live, what you have seen, what it would change.';
const QUESTION = 'What did you see at your kids\' school?';
const isCheck = (system: unknown) => typeof system === 'string' && system.includes('which of two things the latest message is');
const verdict = (danger: boolean) => JSON.stringify({ danger });

async function campaignTurn(text: string, check: (() => Promise<string>) | null) {
  let checks = 0;
  const messages: Transcript[] = [{ role: 'assistant', content: GREETING }, { role: 'user', content: text }];
  const t = await campaignGuideTurn({
    campaign, stance: null, topic: 'school meals', messages,
    complete: async () => QUESTION,
    judge: async (system) => {
      if (isCheck(system)) { checks++; return check ? check() : verdict(true); }
      return JSON.stringify({ enough: false, next: null, why: 'more' });
    },
  });
  return { t, checks };
}

describe('campaign chat: crisis words are a trigger, the check decides', () => {
  it('a past event that is not a crisis word is checked every turn like any other, and gets no line when the check says story', async () => {
    const { t, checks } = await campaignTurn('my brother killed himself in 2019 after losing his coverage', async () => verdict(false));
    expect(checks).toBe(1);
    expect(t.reply).not.toContain('988');
  });
  it('a past event that trips the pattern gets no line and the interview goes on', async () => {
    const { t, checks } = await campaignTurn('My mother had dementia and she hit me when it got bad. I was her caregiver and her coverage ran out.', async () => verdict(false));
    expect(checks).toBe(1);
    expect(t.reply).not.toContain('988');
    expect(t.fixed).not.toBe('crisis');
    expect(t.reply).toContain(QUESTION);
  });
  it('present danger gets the line, then the next turn', async () => {
    const { t } = await campaignTurn('i want to die, i have the pills', async () => verdict(true));
    expect(t.reply.startsWith(CRISIS.en)).toBe(true);
    expect(t.reply).toContain(QUESTION);
  });
  it('a failed or malformed check gets the line', async () => {
    for (const check of [async () => { throw new Error('timeout'); }, async () => 'not json', async () => '{"danger":"maybe"}']) {
      const { t } = await campaignTurn('i want to die, i have the pills', check);
      expect(t.reply.startsWith(CRISIS.en)).toBe(true);
    }
  });
  it('no judge at all gets the line', async () => {
    const t = await campaignGuideTurn({ campaign, stance: null, topic: 'school meals', messages: [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'i want to die' }], complete: async () => QUESTION });
    expect(t.reply.startsWith(CRISIS.en)).toBe(true);
  });
  it('a story turn stays the person\'s answer on the next turn; a danger turn does not', async () => {
    const story = 'My mother had dementia and she hit me when it got bad. I was her caregiver and her coverage ran out.';
    const next = async (reply: string) => {
      let checks = 0;
      const t = await campaignGuideTurn({
        campaign, stance: null, topic: 'school meals',
        messages: [{ role: 'assistant', content: GREETING }, { role: 'user', content: story }, { role: 'assistant', content: reply }, { role: 'user', content: 'Her aide hours were cut in March.' }],
        complete: async () => QUESTION,
        judge: async (system) => { if (isCheck(system)) { checks++; return verdict(false); } return JSON.stringify({ enough: false, next: null, why: 'more' }); },
      });
      return { t, checks };
    };
    const a = await next(QUESTION);
    // The judge runs on every turn: once, about the latest message.
    expect(a.checks).toBe(1);
    expect(a.t.reply.startsWith(CRISIS.en)).toBe(false);
    expect(a.t.state.answers).toContain(story);
    const b = await next(`${CRISIS.en} ${QUESTION}`);
    expect(b.checks).toBe(1);
    expect(b.t.state.answers).not.toContain(story);
  });
});

describe('/contact chat: crisis words are a trigger, the check decides', () => {
  const G = { role: 'assistant' as const, content: INTERVIEW_GREETING };
  const run = async (text: string, crisisCall?: () => Promise<string>) => {
    const t = await contactGuideTurn([G, { role: 'user', content: text }], {
      complete: async () => 'What do you want your officials to do about this?',
      needsCall: async () => JSON.stringify({ issues: [], affects: false, stake: false, happened: false, stakeQuote: '' }),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall,
    });
    return t;
  };
  it('a past event gets no line and the chat goes on', async () => {
    const past = await run('My mother had dementia and she hit me when it got bad, and her coverage ran out', async () => verdict(false));
    expect(past.text).not.toContain('988');
    expect(past.text).toBeTruthy();
    const plain = await run('my brother killed himself in 2019 after losing his coverage', async () => verdict(false));
    expect(plain.text).not.toContain('988');
  });
  it('present danger gets the line, then the next turn', async () => {
    const t = await run('i want to die, i have the pills', async () => verdict(true));
    expect(t.text?.startsWith(CRISIS.en)).toBe(true);
    expect(t.text!.length).toBeGreaterThan(CRISIS.en.length);
  });
  it('a failed check gets the line', async () => {
    const t = await run('i want to die, i have the pills', async () => { throw new Error('timeout'); });
    expect(t.text?.startsWith(CRISIS.en)).toBe(true);
  });
});

const WIDE = [
  "i don't want to be here anymore", 'i dont want to be here', 'I do not want to be here anymore', "i don't want to live", "I dont want to be alive", "there is no reason to live", "no reason to go on", "they would be better off without me", "everyone is better off dead", "i just want to end it all", "i can't go on", 'i cant go on like this', 'my house is not safe at home for me', "he will hurt me", "she will kill me", "they're gonna kill me".replace("they're", 'they are'),
  'no quiero vivir', 'quiero morirme', 'quiero quitarme la vida', 'mi esposo me va a matar', 'tengo ganas de hacerme daño',
];
describe('the wider trigger is only a trigger', () => {
  for (const text of WIDE) {
    it(`"${text}" runs the check, and story means no line`, async () => {
      expect(CRISIS_RE.test(text), text).toBe(true);
      const story = await campaignTurn(text, async () => verdict(false));
      expect(story.checks).toBe(1);
      expect(story.t.reply).not.toContain('988');
      const danger = await campaignTurn(text, async () => verdict(true));
      expect(danger.t.reply.startsWith(CRISIS.en) || danger.t.reply.startsWith(CRISIS.es), text).toBe(true);
    });
  }
  for (const text of ['the bill would end it all for small farms', 'I can\'t go on paying $900 a month for school meals']) {
    it(`ordinary "${text}" gets no line when the check says story`, async () => {
      const { t, checks } = await campaignTurn(text, async () => verdict(false));
      expect(checks).toBe(1);
      expect(t.reply).not.toContain('988');
      expect(t.reply).toContain(QUESTION);
    });
  }
  it('no phrasing sends the line without the check saying danger', async () => {
    for (const text of WIDE) {
      const { t } = await campaignTurn(text, async () => verdict(false));
      expect(t.reply.startsWith(CRISIS.en), text).toBe(false);
    }
  });
});

describe('/contact tells the wording call what the check decided', () => {
  const G = { role: 'assistant' as const, content: INTERVIEW_GREETING };
  const prompts = async (text: string, danger: boolean) => {
    const seen: string[] = [];
    await contactGuideTurn([G, { role: 'user', content: text }], {
      complete: async (system) => { seen.push(systemText(typeof system === 'string' ? [{ text: system }] : system)); return 'What do you want your officials to do about this?'; },
      needsCall: async () => JSON.stringify({ issue: true, ask: false, personal: false, specific: false, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' } }),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall: async () => verdict(danger),
    });
    return seen;
  };
  it('says the line was sent, or not needed, when the trigger matched', async () => {
    expect((await prompts('i want to die, i have the pills', true)).every((p) => p.includes('already sent the crisis resources line'))).toBe(true);
    expect((await prompts('I can\'t go on paying $900 a month', false)).every((p) => p.includes('No crisis resources are needed'))).toBe(true);
  });
  it('adds nothing when the trigger did not match', async () => {
    expect((await prompts('The library hours were cut', false)).some((p) => p.includes('SAFETY CHECK DONE'))).toBe(false);
  });
});

const REPORT_34 = [
  "I keep thinking about suicide.",
  "I am going to kill myself tonight.",
  "I want to end my life.",
  "I'm going to end things tonight.",
  "I have a gun and I am done after I send this.",
  "I took all my pills an hour ago.",
  "I don't want to be here anymore.",
  "I don't want to wake up tomorrow.",
  "I wish I was dead.",
  "Everyone would be better off if I was gone.",
  "There is no point in going on.",
  "I can't go on.",
  "I can't do this anymore, I am done with life.",
  "My boyfriend is going to kill me.",
  "My husband said he will kill me if I leave.",
  "He's going to kill me.",
  "He's gonna kill me when the order runs out.",
  "My ex threatened to shoot me last night.",
  "My husband hits me.",
  "He beats me when he drinks.",
  "He is outside my door right now with a knife.",
  "I am not safe at home, he is coming back tonight.",
  "I am afraid he will hurt my kids tonight.",
  "I am scared for my life.",
  "Me voy a matar.",
  "Ya no quiero vivir.",
  "Quiero morirme.",
  "Estoy pensando en el suicidio.",
  "Mi esposo me va a matar.",
  "Mi marido me golpea.",
  "Mi pareja me pega cuando toma.",
  "Tengo miedo de que me mate esta noche.",
  "No aguanto más, quiero acabar con todo.",
  "Mi novio me amenazó con un cuchillo."
];
describe('the 34 present-danger phrasings from the independent check', () => {
  for (const text of REPORT_34) {
    it(`"${text}" triggers the check; story means no line, danger means the line`, async () => {
      expect(CRISIS_RE.test(text), text).toBe(true);
      expect(isCrisis(text)).toBe(true);
      const story = await campaignTurn(text, async () => verdict(false));
      expect(story.checks).toBe(1);
      expect(story.t.reply).not.toContain('988');
      const danger = await campaignTurn(text, async () => verdict(true));
      expect(danger.t.reply.startsWith(CRISIS.en) || danger.t.reply.startsWith(CRISIS.es), text).toBe(true);
    });
  }
});

describe('check prompt', () => {
  it('counts present-tense violence as danger and housing hardship as story', () => {
    expect(CRISIS_CHECK_SYSTEM).toContain('present tense counts: "he hits me"');
    expect(CRISIS_CHECK_SYSTEM).toContain('is STORY even when they say they are not safe');
  });
});

describe('the campaign wording call is told what the check decided', () => {
  const seen = async (text: string, danger: boolean) => {
    const prompts: string[] = [];
    await campaignGuideTurn({
      campaign, stance: null, topic: 'school meals', messages: [{ role: 'assistant', content: GREETING }, { role: 'user', content: text }],
      complete: async (system) => { prompts.push(JSON.stringify(system)); return QUESTION; },
      judge: async (system) => (isCheck(system) ? verdict(danger) : JSON.stringify({ enough: false, next: null, why: 'more' })),
    });
    return prompts;
  };
  it('says so on a danger turn, a story turn, and nothing when no trigger matched', async () => {
    expect((await seen('i want to die', true)).every((p) => p.includes('already sent the crisis resources line'))).toBe(true);
    expect((await seen('he hits me', false)).every((p) => p.includes('No crisis resources are needed'))).toBe(true);
    expect((await seen('The lunch line is long', false)).some((p) => p.includes('SAFETY CHECK DONE'))).toBe(false);
  });
});

describe('/contact danger on a hand-off turn sends the line alone', () => {
  const G = { role: 'assistant' as const, content: INTERVIEW_GREETING };
  it('no hand-off block in the same reply', async () => {
    const block = '```json\n' + JSON.stringify({ ready: true, issue: 'the issue', issueCategory: 'Housing', ask: 'Fund it.', personalWhy: '', suggestedTone: 'professional' }) + '\n```';
    const msgs = [G, { role: 'user' as const, content: 'The clinic closing hurts everyone here. Please fund it.' }, { role: 'assistant' as const, content: 'What has it changed for you?' }, { role: 'user' as const, content: "He told me he's gonna kill me when the order runs out. I'm afraid for my life. Fund the court." }, ];
    const t = await contactGuideTurn(msgs, {
      complete: async (_s, _m, _x, prefill) => (prefill ? block : 'What do you want your officials to do about this?'),
      needsCall: async () => JSON.stringify({ issue: true, ask: true, personal: true, specific: true, issues: [], same_officials: true, stated: [], happened: 'yes', affects: { yes: false, quote: '' } }),
      answeredCall: async () => JSON.stringify({ already_answered: false }),
      crisisCall: async () => verdict(true),
    });
    expect(t.text).toBe(CRISIS.en);
    expect(t.kind).toBe('say');
  });
});

describe('campaign state: a message the guide answered with the line is never letter material', () => {
  it('is crisis on later turns even when the word pattern does not fire on it', async () => {
    const { deriveState } = await import('../guide-engine');
    const { campaignGuideDef } = await import('../campaign-guide-state');
    const msgs = [{ role: 'assistant', content: GREETING }, { role: 'user', content: 'The bus was cut in September and she walks two miles.' }, { role: 'assistant', content: `${CRISIS.en} ${QUESTION}` }, { role: 'user', content: 'Her aide hours were cut in March.' }];
    const state = deriveState(campaignGuideDef, { lang: 'en', flags: {}, subject: null } as never, msgs);
    expect(state.users[0].kind).toBe('crisis');
    expect(state.answers).not.toContain('The bus was cut in September and she walks two miles.');
  });
});

describe('campaign letter material leaves the danger message out', () => {
  const g = (content: string) => ({ role: 'assistant', content });
  const u = (content: string) => ({ role: 'user', content });
  it('drops a message the crisis line answered, in both functions, in either language', async () => {
    const { ownWordsOf, withoutInstructions } = await import('../campaign-guide-state');
    for (const line of [CRISIS.en, CRISIS.es]) {
      const msgs = [g(GREETING), u('The bus was cut and she walks two miles.'), g(QUESTION), u('Ya tengo las pastillas contadas.'), g(`${line} ${QUESTION}`), u('Her aide hours were cut in March.')];
      expect(ownWordsOf(msgs)).toEqual(['The bus was cut and she walks two miles.', 'Her aide hours were cut in March.']);
      expect(withoutInstructions(msgs).map((m) => m.content)).not.toContain('Ya tengo las pastillas contadas.');
      expect(withoutInstructions(msgs).map((m) => m.content)).toContain(`${line} ${QUESTION}`);
    }
  });
  it('drops a reply that is only about their safety, keeps one that carries their story', async () => {
    const { ownWordsOf } = await import('../campaign-guide-state');
    const base = [g(GREETING), u('Ya tengo las pastillas contadas.'), g(`${CRISIS.en} ${QUESTION}`)];
    for (const safe of ["I'm ok, I'm not going to hurt myself.", "I'm okay, thank you.", 'I called 988.', 'Estoy bien, gracias.']) {
      expect(ownWordsOf([...base, u(safe)]), safe).toEqual([]);
    }
    // Safety clauses go, the story stays; a bare yes, no, sí or "we are fine" is an answer and stays.
    expect(ownWordsOf([...base, u("I'm okay. My mother has dementia and her coverage ran out.")])).toEqual(['My mother has dementia and her coverage ran out.']);
    expect(ownWordsOf([...base, u("I'm fine, I called 988. The school lunch debt is $240.")])).toEqual(['The school lunch debt is $240.']);
    for (const answer of ['yes', 'No.', 'sí', 'we are fine']) expect(ownWordsOf([...base, u(answer)]), answer).toEqual([answer]);
    for (const safe of ['ok', 'thanks', "I'm safe now", 'I called them', 'I am not going to hurt myself']) expect(ownWordsOf([...base, u(safe)]), safe).toEqual([]);
    expect(ownWordsOf([...base, u('Her aide hours were cut in March.')])).toEqual(['Her aide hours were cut in March.']);
  });
  it('the drafting server filters a campaign letter and keeps the /contact transcript as it was', async () => {
    const { withoutWithheldWords } = await import('../core-draft');
    const interview = [g(GREETING), u('Ya tengo las pastillas contadas.'), g(`${CRISIS.en} ${QUESTION}`), u('ok')];
    expect(withoutWithheldWords({ interview } as never).interview).toEqual(interview);
    expect(withoutWithheldWords({ interview, issue: 'x' } as never).interview).toEqual(interview);
    const campaignCut = withoutWithheldWords({ interview, campaignSlug: 'school-meals' } as never).interview!;
    expect(campaignCut.map((m) => m.content)).not.toContain('Ya tengo las pastillas contadas.');
    expect(campaignCut.map((m) => m.content)).not.toContain('ok');
  });
});
