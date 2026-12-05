import { describe, expect, it } from 'vitest';
import { carriesPersonFact, detectUnsupportedIdentityClaims, scrubUnsupportedIdentityClaims, stripUnsourcedStats } from '../message-quality';
import { dedupeStanding, letterSentenceProblem, restorePersonSentences, stripLetterProblemsDetailed, missingSupporterFigures, type LetterContext } from '../letter-fidelity';
import { personalSubject, subjectPool, pooledSubject, shortHeadline } from '../subject-line';
import { validIssueEnglish, tryParseInterviewResult } from '../interview-handoff';
import { asksHowItWorks } from '../contact-guide-guards';

// Round 7: the quoted cases. A check after the draft may not erase the person's story.
const DEPOSIT_SAID = 'landlord kept my deposit / seven weeks ago, still waiting / i could\'ve paid my brother back';
const DEPOSIT_SENTENCE = 'My landlord kept my deposit seven weeks ago and I am still waiting, which means I could have paid my brother back by now if the law required a faster return.';
const MOLD_SAID = 'No sé si esto sirve. Mi departamento tenía moho en el baño y mi hijo tenía 4 años cuando empezó con la tos. Pues, yo avicé al dueño en marzo por escrito, pero tardó cinco meses en mandar a alguien. Yo tuve que gastar doscientos cuarenta dólares en cloro, pintura y un deshumidificador.';
const MOLD_SENTENCE = 'I notified my landlord in writing in March about mold in my bathroom, and it took five months before anyone came.';

describe('identity claims: a noun of theirs, in either language, supports the claim', () => {
  it('"landlord kept my deposit" is a renter speaking', () => {
    expect(detectUnsupportedIdentityClaims(DEPOSIT_SENTENCE, DEPOSIT_SAID)).toEqual([]);
  });
  it('the Spanish mold letter: dueño and departamento support "my landlord"', () => {
    expect(detectUnsupportedIdentityClaims(MOLD_SENTENCE, MOLD_SAID)).toEqual([]);
  });
  it('rent, tenant, inquilino, renta, casero all support it', () => {
    for (const said of ['the rent is too high', 'tenants in my building', 'soy inquilino', 'la renta subió', 'el casero no responde']) {
      expect(detectUnsupportedIdentityClaims('My landlord raised it.', said)).toEqual([]);
    }
  });
  it('still fails with no such noun, and the sensitive claims are untouched', () => {
    expect(detectUnsupportedIdentityClaims('My landlord raised it.', 'i worry about the economy')).toEqual(['renter / homeowner']);
    expect(detectUnsupportedIdentityClaims('I served this country and earned these benefits.', 'veterans deserve better healthcare access')).not.toEqual([]);
    // a son in their words does not make a bereavement
    expect(detectUnsupportedIdentityClaims('I lost my son last year.', 'my son uses a wheelchair')).not.toEqual([]);
  });
});

describe('no check removes a sentence that holds the person\'s own facts', () => {
  it('carriesPersonFact: numbers by value, names, their nouns', () => {
    expect(carriesPersonFact(DEPOSIT_SENTENCE, DEPOSIT_SAID)).toBe(true);
    expect(carriesPersonFact(MOLD_SENTENCE, MOLD_SAID)).toBe(true);
    expect(carriesPersonFact('The sum was four thousand.', 'I paid 4000 last year')).toBe(true);
    expect(carriesPersonFact('Nevada landlords currently have 30 days to return a deposit.', 'I worry about taxes')).toBe(false);
  });
  it('scrubUnsupportedIdentityClaims keeps a sentence with their facts and drops one without', () => {
    const text = `${DEPOSIT_SENTENCE} I am a veteran and I served this country.`;
    const out = scrubUnsupportedIdentityClaims(text, 'landlord kept my deposit, seven weeks, my brother');
    expect(out).toContain('seven weeks ago');
    expect(out).not.toContain('veteran');
  });
  it('stripUnsourcedStats keeps a sentence with their facts when given their words', () => {
    const text = 'My landlord kept my deposit for seven weeks. Studies say 45% of deposits are kept.';
    const out = stripUnsourcedStats(text, 'landlord kept my deposit seven weeks', 'landlord kept my deposit seven weeks');
    expect(out).toContain('seven weeks');
    expect(out).not.toContain('45%');
    const both = 'My landlord kept my deposit for seven weeks and 45% of tenants wait that long.';
    expect(stripUnsourcedStats(both, 'landlord kept my deposit seven weeks', 'landlord kept my deposit seven weeks')).toBe(both);
  });
  const ctx = (supporter: string, material = 'Nevada landlords now have 30 days to return a deposit.'): LetterContext => ({ supporter, material, points: [material], billRef: 'SB 155' });
  it('stripLetterProblems leaves a person-carrying sentence whose connecting clause fails', () => {
    const body = `I support SB 155. ${DEPOSIT_SENTENCE} Nevada landlords now have 30 days to return a deposit.`;
    const r = stripLetterProblemsDetailed(body, ctx(DEPOSIT_SAID));
    expect(r.body).toContain('seven weeks ago');
  });
});

describe('the invariant: a letter never goes out with none of the person\'s story', () => {
  it('deposit: the model\'s first-draft sentence goes back', () => {
    const first = `I support SB 155. ${DEPOSIT_SENTENCE} Nevada landlords currently have 30 days to return a deposit, and SB 155 would cut that to 14 days.`;
    const final = 'I support SB 155. Nevada landlords currently have 30 days to return a deposit, and SB 155 would cut that to 14 days.';
    const ctx: LetterContext = { supporter: DEPOSIT_SAID, material: 'Nevada landlords now have 30 days to return a deposit.', points: [], billRef: 'SB 155' };
    const r = restorePersonSentences(final, first, DEPOSIT_SAID, ctx);
    expect(r.restored).toEqual([DEPOSIT_SENTENCE]);
    expect(r.body).toContain('seven weeks ago');
    expect(r.body.startsWith('I support SB 155.')).toBe(true);
  });
  it('mold (Spanish): the notice in March goes back', () => {
    const first = `I support AB 262. ${MOLD_SENTENCE} Nevada currently has no deadline for a landlord to repair mold.`;
    const final = 'I support AB 262. Nevada currently has no deadline for a landlord to repair mold.';
    const ctx: LetterContext = { supporter: MOLD_SAID, material: 'Nevada no tiene hoy ningún plazo para que un dueño repare el moho.', points: [], billRef: 'AB 262', foreignMaterial: true };
    const r = restorePersonSentences(final, first, MOLD_SAID, ctx);
    expect(r.body).toContain('in writing in March');
  });
  it('does nothing when the final body already has their facts, or when they gave nothing', () => {
    const ctx: LetterContext = { supporter: DEPOSIT_SAID, material: '', points: [] };
    expect(restorePersonSentences(`I support it. ${DEPOSIT_SENTENCE}`, DEPOSIT_SENTENCE, DEPOSIT_SAID, ctx).restored).toEqual([]);
    expect(restorePersonSentences('I support S. 1210. Pell grants cover long programs.', 'I support S. 1210. Pell grants cover long programs.', 'Nothing personal to add really.', ctx).restored).toEqual([]);
  });
});

describe('facts lost: Spanish units count as figures', () => {
  it('"tenía 4 años" is a figure the letter must carry', () => {
    expect(missingSupporterFigures('I support AB 262.', ['Mi hijo tenía 4 años cuando empezó con la tos.']).length).toBe(1);
    expect(missingSupporterFigures('My son was 4 years old when the cough started.', ['Mi hijo tenía 4 años cuando empezó con la tos.'])).toEqual([]);
  });
});

describe('subjects', () => {
  const ctx = (supporter: string) => ({ supporter, topic: 'warehouse worker quotas', city: 'Reno' });
  it('keeps own-line subjects with contractions, irregular past forms and prepositions', () => {
    expect(personalSubject("Six years picking orders and I still don't know my quota number", ctx("I have picked orders for six years. I didn't know what the new number was until I got written up, I never knew my quota number")).subject).not.toBeNull();
    expect(personalSubject('Six years picking orders, I never knew my quota number', ctx("I have picked orders for six years. I didn't know my quota number, I don't know it")).subject).not.toBeNull();
    expect(personalSubject('My brother lost his SSI check for saving $2,600 toward a wheelchair van', { supporter: "My brother lost his SSI check. He had $2,600 saved for a wheelchair van.", topic: 'SSI savings limits' }).subject).not.toBeNull();
    expect(personalSubject("I'm still waiting and we've paid twice", ctx("I'm still waiting, we pay twice")).subject).not.toBeNull();
  });
  it('the irregular past form needs their verb', () => {
    expect(personalSubject('I knew about the quota', ctx('I picked orders for six years')).subject).toBeNull();
  });
  it('the false Medicare example still fails', () => {
    expect(personalSubject("Medicare left me with a $5,200 hearing aid bill I can't pay", { supporter: 'Medicare quoted me $5,200 for a hearing aid', topic: '' }).subject).toBeNull();
  });
  it('a 51-character phrase fits where the variant leaves room', () => {
    const phrase = 'paid crossing guards at elementary school crossings';
    expect(phrase.length).toBe(51);
    const pool = subjectPool({ billRef: null, verb: 'support', topic: 'Put a paid crossing guard at every elementary school crossing on a four-lane road', topicPhrase: phrase, city: 'Reno', language: 'en' });
    expect(pool.some((x) => x.includes(phrase))).toBe(true);
    expect(pooledSubject({ senderKey: 'pat@example.com', billRef: null, verb: 'support', topic: 'x', topicPhrase: phrase, city: 'Reno', language: 'en' })).not.toBe('A constituent in support');
  });
  it('a short headline form only where a tail begins, in the subject\'s language', () => {
    expect(shortHeadline('Put a paid crossing guard at every elementary school crossing on a four-lane road', 'en', 61)).toBe('Put a paid crossing guard at every elementary school crossing');
    expect(shortHeadline('Put a paid crossing guard at every elementary school crossing on a four-lane road', 'en', 30)).toBe('Put a paid crossing guard');
    expect(shortHeadline('Viviendas sin moho para las familias que rentan', 'en', 20)).toBeNull();
    expect(shortHeadline('Fund every elementary school crossing guard', 'en', 20)).toBeNull();
  });
  it('a Spanish headline in an English subject falls back to the plain wording', () => {
    const s = pooledSubject({ senderKey: 'a@b.c', billRef: null, verb: 'support', topic: 'Viviendas sin moho para las familias que rentan', topicPhrase: null, city: '', language: 'en' });
    expect(s).not.toMatch(/moho/);
  });
});

describe('/contact', () => {
  it('"is this where i write my senator" gets the how-it-works answer', () => {
    expect(asksHowItWorks('hello? is this where i write my senator')).toBe(true);
    expect(asksHowItWorks('can i write my senator here')).toBe(true);
    expect(asksHowItWorks('the bus route got cut')).toBe(false);
  });
  it('issueEnglish: only for a Spanish label, only a short noun phrase', () => {
    const es = 'falta de intérpretes en la clínica del condado';
    expect(validIssueEnglish('the lack of interpreters at the county clinic', es)).toBe('the lack of interpreters at the county clinic');
    expect(validIssueEnglish('the lack of interpreters at the county clinic', 'the county clinic')).toBe('');
    expect(validIssueEnglish('There is no interpreter at the clinic.', es)).toBe('');
    expect(validIssueEnglish('falta de intérpretes', es)).toBe('');
    expect(validIssueEnglish('the clinic has too few interpreters and nobody cares about it at all', es)).toBe('');
    const r = tryParseInterviewResult(`\`\`\`json\n{"ready":true,"issue":"${es}","issueEnglish":"the lack of interpreters at the county clinic","issueCategory":"Healthcare","ask":"x","personalWhy":"","suggestedTone":"professional"}\n\`\`\``);
    expect(r?.issueEnglish).toBe('the lack of interpreters at the county clinic');
  });
});

describe('an English relative word is not a made-up family member when the campaign is in Spanish', () => {
  it('"asthma in children" beside "my son" raises nothing', () => {
    const ctx: LetterContext = { supporter: 'My apartment had mold and my son was 4 years old when he started coughing.', material: 'El moho en casa empeora el asma en los ni\u00f1os.', points: [], foreignMaterial: true };
    expect(letterSentenceProblem('Mold in the home worsens asthma in children, and my son was four years old when his cough started.', ctx)).toBeNull();
  });
});

describe('the standing dedupe leaves no pronoun without its person', () => {
  it('"..., and they raised my rate" keeps the sentence whole', () => {
    const body = 'I have picked orders in a warehouse for six years and they raised my rate without ever telling me the number. I support SB 266.';
    const r = dedupeStanding(body, { phrase: 'I have picked orders in a warehouse for six years' } as never);
    expect(r.body).toBe(body);
  });
});
