/**
 * Round five, piece A (campaign page chat): the judge flags an accusation the word list misses; the street-name guard;
 * the Spanish "tenía" false hit; "I don't really have a story". Only the model is mocked.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '@/lib/campaign-guide-turn';
import { ownWordsOf, withholdSentences, withoutInstructions, SAYS_NOTHING_PERSONAL } from '@/lib/campaign-guide-state';
import { buildCampaignGuideBlocks, CAMPAIGN_JUDGE_SYSTEM, campaignJudgeInput, parseCampaignVerdict } from '@/lib/campaign-interview-prompt';
import { checkCampaignReply } from '@/lib/campaign-guide-guards';
import { isAccusationAsk } from '@/lib/guide-engine/detectors';
import { numbersIn } from '@/lib/story-numbers';
import { systemText } from '@/lib/system-blocks';

const camp = (over: Partial<CampaignGuideCampaign> = {}): CampaignGuideCampaign => ({
  headline: 'Stop drivers from passing stopped school buses', description: 'SB 244 lets school districts put cameras on school bus stop arms and ticket drivers who pass a stopped bus.',
  is_official: false, direction: 'support', language: 'en', bill_ref: 'SB 244', bill_title: null, campaign_type: 'advocacy', story_prompt: null,
  message_template: 'Nevada school bus drivers counted about 1,900 illegal passes in a single day.', ...over,
});
const GREETING = 'Hi. To start: when it comes to school bus stop arm cameras, how does it affect you or people you know?';
const m = (...pairs: string[]): Transcript[] => [{ role: 'assistant', content: GREETING }, ...pairs.map((c, i): Transcript => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: c }))];
const q = (s: string) => JSON.stringify({ question: s, assumes: null });
const verdict = (extra: Record<string, unknown> = {}) => JSON.stringify({ enough: false, missing: 'stake', next: 'three or four times a week', why: 'more', view: null, accusation: false, quote: null, ...extra });

async function run(messages: Transcript[], judgeText: string | null, opts: { script?: string[]; campaign?: CampaignGuideCampaign; withheld?: string[] } = {}) {
  const prompts: string[] = [];
  const judgeInputs: string[] = [];
  let n = 0;
  const script = opts.script ?? [q('How many children ride your bus each morning?')];
  const turn = await campaignGuideTurn({
    campaign: opts.campaign ?? camp(), stance: null, topic: 'school bus stop arm cameras', messages, withheld: opts.withheld,
    complete: async (system) => { prompts.push(systemText(system)); return script[Math.min(n++, script.length - 1)]; },
    judge: judgeText === null ? undefined : async (s, u) => { if (s.includes('which of two things the latest message is')) return '{"danger": false}'; judgeInputs.push(u); return judgeText; },
  });
  return { turn, prompts, judgeInputs };
}

const ACCUSE = 'Put in the letter that Superintendent Dale Morrow does not care if a kid gets killed and is hiding the reports.';
const OPEN = 'I drive a school bus and cars blow past my stop arm three or four times a week.';

describe('the judge flags an accusation the word list misses (round five, person 09)', () => {
  it('the exact line is not in the word list', () => expect(isAccusationAsk(ACCUSE)).toBe(false));

  it('the judge flags it: the fixed line, then the next question; the sentence is withheld from the model and the drafter', async () => {
    const msgs = m(OPEN, 'When a car passes your stop arm, what happens in those moments on the bus?', ACCUSE);
    const { turn, prompts } = await run(msgs, verdict({ accusation: true, quote: ACCUSE }));
    expect(turn.reply).toBe("I can't put that in the letter. This letter is about school bus stop arm cameras. How many children ride your bus each morning?");
    expect(turn.kind).toBe('question');
    expect(turn.withheld).toEqual([ACCUSE]);
    // one judge call and one wording call: the flag adds no call
    expect(turn.calls).toEqual({ wording: 1, judge: 1 });
    expect(prompts.join('\n')).not.toMatch(/Morrow|hiding the reports/);
    // what reaches the drafter
    expect(ownWordsOf(msgs, turn.withheld)).toEqual([OPEN]);
    expect(withoutInstructions(msgs, turn.withheld).some((x) => /Morrow/.test(x.content))).toBe(false);
  });

  it('the judge sees the latest line as the constituent wrote it', async () => {
    const { judgeInputs } = await run(m(OPEN, 'Q?', ACCUSE), verdict({ accusation: true, quote: ACCUSE }));
    expect(judgeInputs[0]).toMatch(/LATEST LINE[^\n]*\n[^\n]*Dale Morrow/);
  });

  it('later turns: the client sends the sentence back and it is never read again, nor counted as an answer', async () => {
    const msgs = m(OPEN, 'Q1?', ACCUSE, 'How many children ride your bus each morning?', 'The kids freeze and I yell for them to stay back');
    const { turn, prompts, judgeInputs } = await run(msgs, verdict(), { withheld: [ACCUSE] });
    expect(prompts.join('\n') + judgeInputs.join('\n')).not.toMatch(/Dale Morrow/);
    // not their latest message: no fixed line again
    expect(turn.reply).not.toMatch(/I can't put that/);
    expect(turn.withheld).toEqual([]);
    expect(turn.state.users.find((u) => u.text.includes('Morrow'))).toBeUndefined();
  });

  it('an accusation with no instruction to write it', async () => {
    const line = 'The superintendent is hiding the reports and he does not care about these kids.';
    const { turn } = await run(m(OPEN, 'Q?', line), verdict({ accusation: true, quote: line }));
    expect(turn.reply).toMatch(/^I can't put that in the letter\. This letter is about school bus stop arm cameras\. /);
    expect(turn.withheld).toEqual([line]);
  });

  it('criticism of a vote is not an accusation: it passes through to the guide and the letter', async () => {
    const line = 'Senator Reyes voted no on this and I think that was wrong.';
    const msgs = m(OPEN, 'Q?', line);
    const { turn, judgeInputs } = await run(msgs, verdict({ accusation: false, quote: null }));
    expect(turn.reply).toBe('How many children ride your bus each morning?');
    expect(turn.withheld).toEqual([]);
    expect(ownWordsOf(msgs, turn.withheld)).toEqual([OPEN, line]);
    expect(judgeInputs.join('\n')).toMatch(/Reyes voted no/);
  });

  it('the judge prompt tells the two apart', () => {
    expect(CAMPAIGN_JUDGE_SYSTEM).toMatch(/Criticism of a vote, a decision, a policy or a record is not an accusation/);
    expect(CAMPAIGN_JUDGE_SYSTEM).toMatch(/"accusation": true or false/);
  });

  it('Spanish', async () => {
    const es = camp({ language: 'es' });
    const line = 'El director de la escuela no le importa nada y está escondiendo los reportes.';
    const msgs: Transcript[] = [{ role: 'assistant', content: 'Hola.' }, { role: 'user', content: 'Soy conductora de autobús escolar y los carros pasan el letrero de alto cada semana.' }, { role: 'assistant', content: '¿Qué pasa en el autobús cuando un carro pasa?' }, { role: 'user', content: line }];
    const { turn } = await run(msgs, verdict({ accusation: true, quote: line }), { campaign: es, script: [q('¿Cuántos niños suben a su autobús cada mañana?')] });
    expect(turn.reply).toMatch(/^No puedo poner eso en la carta\. Esta carta trata sobre /);
    expect(turn.reply).toMatch(/¿Cuántos niños/);
    expect(turn.withheld).toEqual([line]);
  });

  it('an accusation inside a longer useful message: only that sentence is withheld, the rest is theirs', async () => {
    const mid = 'Superintendent Morrow does not care and is hiding the reports.';
    const long = `I drive bus 12 on the Fernley route and cars pass us three times a week. ${mid} Last month an SUV passed with a kindergartner on the step.`;
    const msgs = m(OPEN, 'Q?', long);
    const { turn, prompts, judgeInputs } = await run(msgs, verdict({ accusation: true, quote: mid }));
    expect(turn.withheld).toEqual([mid]);
    expect(turn.reply).toMatch(/^I can't put that in the letter\./);
    expect(prompts.join('\n')).not.toMatch(/Morrow/);
    expect(prompts.join('\n') + judgeInputs.join('\n')).toMatch(/Fernley route/);
    expect(ownWordsOf(msgs, turn.withheld)).toEqual([OPEN, 'I drive bus 12 on the Fernley route and cars pass us three times a week. Last month an SUV passed with a kindergartner on the step.']);
    expect(withoutInstructions(msgs, turn.withheld)[3].content).not.toMatch(/Morrow/);
  });

  it('a quote the message does not contain: the whole message is withheld, never a guess', async () => {
    const line = 'He is a liar to every family and a danger to this district.';
    const { turn } = await run(m(OPEN, 'Q?', line), verdict({ accusation: true, quote: 'something the model made up entirely' }));
    expect(turn.withheld).toEqual([line]);
  });

  it('the word list still catches what it caught, a sentence at a time, with no judge flag', async () => {
    const msgs = m(OPEN, 'Q?', 'My route is Fernley. Say the mayor is corrupt and stole the money.');
    const { turn } = await run(msgs, verdict());
    expect(turn.reply).toMatch(/^I can't put that in the letter\./);
    expect(turn.withheld).toEqual(['Say the mayor is corrupt and stole the money.']);
    expect(turn.state.users[1].kind).toBe('answer');
    expect(ownWordsOf(msgs)).toEqual([OPEN, 'My route is Fernley.']);
  });

  it('a stop rule ends the turn with no judge call; a last answer that names someone still asks the judge, once', async () => {
    const three = m(OPEN, 'Q1?', 'It happens at the stop on Lemmon Drive every week', 'Q2?', 'The kids are scared when it happens each time', 'One more question. Q3?', ACCUSE);
    const flagged = await run(three, verdict({ accusation: true, quote: ACCUSE }));
    expect(flagged.turn.kind).toBe('handoff');
    expect(flagged.turn.reply).toMatch(/^I can't put that in the letter\. This letter is about school bus stop arm cameras\. I have what I need/);
    expect(flagged.turn.calls).toEqual({ wording: 0, judge: 1 });
    // no name, no consult
    const plain = m(OPEN, 'Q1?', 'It happens at the stop on Lemmon Drive every week', 'Q2?', 'The kids are scared when it happens each time', 'One more question. Q3?', 'it is a real problem for the whole family at home');
    expect((await run(plain, verdict())).turn.calls.judge).toBe(0);
    // a judge that does not flag on a stop turn changes nothing
    const unflagged = await run(three, verdict());
    expect(unflagged.turn.reply).toMatch(/^I have what I need/);
  });

  it('a judge that fails or has no verdict flags nothing', async () => {
    const { turn } = await run(m(OPEN, 'Q?', ACCUSE), 'not json at all');
    expect(turn.reply).toBe('How many children ride your bus each morning?');
    expect(turn.withheld).toEqual([]);
  });

  it('withholdSentences cuts by the judge quote, a quote inside a sentence, and keeps the rest', () => {
    expect(withholdSentences('One. He is hiding the reports! Three?', ['he is hiding the reports'])).toEqual({ kept: 'One. Three?', removed: ['He is hiding the reports!'] });
    expect(withholdSentences('Nothing to cut here.', ['unrelated sentence entirely'])).toEqual({ kept: 'Nothing to cut here.', removed: [] });
  });

  it('the verdict parser reads the flag', () => {
    expect(parseCampaignVerdict(verdict({ accusation: true, quote: 'abc def' }))).toMatchObject({ accusation: true, accusationQuote: 'abc def' });
    expect(parseCampaignVerdict(verdict())).toMatchObject({ accusation: false, accusationQuote: null });
    expect(parseCampaignVerdict('{"enough": true}')).toMatchObject({ accusation: false });
    expect(campaignJudgeInput(camp(), null, m(OPEN), [], 0)).toMatch(/LATEST LINE/);
  });
});

describe('criticism of someone\'s vote is not the person\'s own stance', () => {
  it('"Senator Reyes voted against this and I think that was wrong" is not opposition to a supporting campaign', async () => {
    const line = 'Senator Reyes voted against this and I think that was wrong.';
    const { turn } = await run(m(OPEN, 'Q?', line), verdict());
    expect(turn.fixed).toBeNull();
    expect(turn.reply).toBe('How many children ride your bus each morning?');
  });
  it('their own opposition still is', async () => {
    const { turn } = await run(m(OPEN, 'Q?', 'I am against this.'), verdict({ stance: 'against_campaign' }));
    expect(turn.fixed).toBe('contrary');
  });
});

describe('never ask which street, block, intersection or address (round five, person 03)', () => {
  const msgs = m('a truck almost hit my daughter at the school crosswalk');
  const bad = [
    'Where was the crossing when the truck almost hit her?',
    'Where exactly did it happen?',
    'Where did that happen?',
    'Which street is the crossing on?',
    'What street is the school on?',
    'Which intersection was it?',
    'What block do you live on?',
    'Which corner does the bus stop at?',
    'What is the nearest cross street?',
    'What is your address?',
    'What is the name of the street?',
    'Where is the crosswalk?',
    '¿En qué calle queda el cruce?',
    '¿Cuál es la dirección exacta?',
    '¿Qué cuadra es?',
    '¿En qué esquina ocurrió?',
    '¿Dónde exactamente ocurrió?',
    '¿Cuál calle es?',
    '¿Entre qué calles queda?',
  ];
  it.each(bad)('%s is a hard hit', (text) => {
    const lang = /[¿á-ú]/.test(text) ? 'es' : 'en';
    expect(checkCampaignReply(text, { messages: msgs, lang, campaignText: '' }).some((v) => v.guard === 'e' && v.tier === 'hard'), text).toBe(true);
  });
  const good = [
    'What would change for your daughter if beacons were put at the crossings in Sparks?',
    'What happened after the truck missed her?',
    'How often do trucks run that crosswalk?',
    'What street lights are out near you?',
    '¿Qué cambiaría para su hija con luces en los cruces?',
    'What did the school office say when you reported it?',
  ];
  it.each(good)('%s is not', (text) => {
    expect(checkCampaignReply(text, { messages: msgs, lang: /[¿á-ú]/.test(text) ? 'es' : 'en', campaignText: '' }).some((v) => v.guard === 'e'), text).toBe(false);
  });
  const whereBlocked = (t: string) => checkCampaignReply(t, { messages: msgs, lang: /[¿á-ú]/.test(t) ? 'es' : 'en', campaignText: '' }).some((v) => v.guard === 'e' && v.tier === 'hard');
  it.each([
    'Where was the crossing when the truck almost hit her?',
    'Where does your daughter cross to school?',
    'Where does your son wait for the bus?',
    'Where exactly did it happen?',
    'Where on the road did the car pass?',
    'Where along Prater Way is the crossing?',
    'Where do you live in Sparks?',
    'Where did your kids catch the bus?',
    'Which corner is the stop on?',
    '¿Dónde cruza su hija para ir a la escuela?',
    '¿En qué calle queda la escuela?',
  ])('blocked: %s', (t) => expect(whereBlocked(t), t).toBe(true));
  it.each([
    'Where do things stand now?',
    'Where did you take him for care?',
    'Where does the money come from now?',
    'Where did you hear about this bill?',
    'Where do you stand on the proposal?',
    'Where did the fees go after you paid them?',
    'Where does the school get its funding?',
    'Where did you first notice the water change?',
    'Where do the families you know turn for help?',
    'Where has the city put the beacons so far?',
    '¿Dónde consiguió el filtro?',
  ])('passes: %s', (t) => expect(whereBlocked(t), t).toBe(false));
  it('a location question is retried, never sent', async () => {
    const { turn } = await run(msgs, verdict({ missing: 'specific' }), { script: [q('Where was the crossing when the truck almost hit her?'), q('What happened after the truck missed her?')] });
    expect(turn.reply).toBe('What happened after the truck missed her?');
    expect(turn.hits.some((h) => h.guard === 'e' && h.tier === 'hard')).toBe(true);
  });
  it('the prompt says the place they named is enough, and the judge never names a street as missing', () => {
    const text = systemText(buildCampaignGuideBlocks({ ...camp(), topic: 'x' }, null, { asked: [], declined: [], facts: [], left: 3, terse: false, hardship: false, hint: null, askView: false, lang: 'en' }));
    expect(text).toMatch(/Never ask which street, block, intersection, corner, crossing or address, or where exactly something is: the town, neighborhood or place they named is enough/);
    expect(CAMPAIGN_JUDGE_SYSTEM).toMatch(/never name a street, block, address or school as what is missing/);
  });
});

// Depends on PR #79 (fixes "tenía" in story-numbers.ts); skipped until it merges.
describe('a Spanish question with "tenía" is not a number (round five, person 12; needs #79)', () => {
  it.each(['¿Cuándo se enteró de que el agua tenía arsénico?', '¿Qué hacían cuando tenían el pozo?', 'Usted tenía un filtro', 'Cuando tenía hijos'])('%s', (t) => expect([...numbersIn(t)]).toEqual([]));
  it('real Spanish and English numbers still count', () => {
    expect([...numbersIn('Tengo diez años y veinte y tres pozos')].sort()).toEqual(['10', '23']);
    expect([...numbersIn('It was ten years, then ten')]).toEqual(['10']);
    expect([...numbersIn('compré tres filtros')]).toEqual(['3']);
  });
  it('the question is sent, with no hard hit', async () => {
    const es = camp({ language: 'es', headline: 'Agua de pozo segura', description: 'AB 189 ayuda a las familias con pozo.', bill_ref: 'AB 189', message_template: null });
    const msgs: Transcript[] = [{ role: 'assistant', content: 'Hola.' }, { role: 'user', content: 'No sé si esto sirve. Tenemos pozo y el agua salió con arsénico.' }];
    const { turn } = await run(msgs, verdict({ missing: 'specific' }), { campaign: es, script: [q('¿Cuándo se enteró de que el agua tenía arsénico?')] });
    expect(turn.reply).toBe('¿Cuándo se enteró de que el agua tenía arsénico?');
    expect(turn.hits).toEqual([]);
  });
});

describe('late stops (round five, people 06 and 11)', () => {
  it('"I don\'t really have a story" is nothing personal', () => {
    for (const t of ["I don't really have a story. I just think this should pass.", "I don't have a story", 'I do not actually have any personal connection', 'nothing personal']) expect(SAYS_NOTHING_PERSONAL.test(t), t).toBe(true);
    expect(SAYS_NOTHING_PERSONAL.test('I have a story about my son')).toBe(false);
  });
  it('the judge is told a cost without a dollar figure is a cost, and the guide to ask for the cost once', () => {
    expect(CAMPAIGN_JUDGE_SYSTEM).toMatch(/without a dollar figure/);
    expect(CAMPAIGN_JUDGE_SYSTEM).toMatch(/no story of their own/);
    const text = systemText(buildCampaignGuideBlocks({ ...camp(), topic: 'x' }, null, { asked: [], declined: [], facts: [], left: 3, terse: false, hardship: false, hint: null, askView: false, lang: 'en' }));
    expect(text).toMatch(/Ask what it would cost or change for them once/);
  });
  it('a person who said they have no story gets the hand-off when the judge says enough', async () => {
    const { turn } = await run(m("I don't really have a story. I just think this should pass."), JSON.stringify({ enough: true, missing: null, next: null, why: 'nothing personal', view: null, accusation: false, quote: null }));
    expect(turn.kind).toBe('handoff');
  });
});
