import { describe, expect, it } from 'vitest';
import { personalSubject, subjectPool, pooledSubject, withBillRef, subjectProblems } from '../subject-line';
import { buildEnvelope } from '../envelope';
import { buildEnvelope as mainEnvelope } from './helpers/envelope-main-baseline';
import type { Official } from '../types';

const ctxOf = (supporter: string, extra: Partial<Parameters<typeof subjectProblems>[1]> = {}) => ({ supporter, topic: '', ...extra });

describe('truth check on a drafted subject', () => {
  const pass: Array<[string, string, Record<string, unknown>?]> = [
    ['Our high school has 2 counselors for 1,100 students', 'Our high school has two counselors for 1100 students and it is not enough'],
    ['Groceries in our house cost a third more than in 2022', 'Groceries in our house cost a third more than they did in 2022'],
    ['Rent in Reno went up 18 percent', 'My rent in Reno went up 18 percent this year'],
    ['Bus routes were cut on our street', 'They cut bus routes on our street'],
    ['I teach 140 students in one building', 'I teach 140 students in one building'],
    ['Child care costs $1,800 a month', 'Child care costs $1800 a month for us'],
    ['Please support SB 412', 'I care about school buses', { billRef: 'SB 412' }],
    ['Vote yes on SB 412, school bus funding', 'x', { billRef: 'SB 412', topic: 'School bus funding' }],
    ['Our clinic waits are six weeks', 'Our clinic waits are 6 weeks'],
    ['Our library hours were cut', 'The library cut its hours at our branch'],
    ['Potholes on Mill Street', 'There are potholes on Mill Street near my house'],
    ['Cosponsor H.R. 1731', 'x', { billRef: 'H.R. 1731' }],
  ];
  for (const [subj, said, ex] of pass) it(`keeps: ${subj}`, () => expect(subjectProblems(subj, ctxOf(said, ex as never))).toEqual([]));

  const fail: Array<[string, string, string, Record<string, unknown>?]> = [
    ['Medicare left me with a $5,200 hearing aid bill I can\'t pay', 'Medicare quoted me $5,200 for a hearing aid', 'not theirs'],
    ['Our high school has 3 counselors for 1,100 students', 'Our high school has two counselors for 1100 students', 'not theirs'],
    ['Our high school has 2 counselors for 900 students', 'Our high school has two counselors for 1100 students', 'not theirs'],
    ['Why did they cut our counselors', 'They cut our counselors', 'question'],
    ['Our counselors were cut and you lied about it', 'Our counselors were cut', 'accusation'],
    ['Senator Jones ignored our counselors', 'Our counselors were cut', 'names'],
    ['Our counselors were cut by Jane Smith', 'Our counselors were cut by Jane Smith', 'names'],
    ['Counselors cut: a crisis for every family in the state', 'Our counselors were cut', 'not theirs'],
    ['My father died waiting for care', 'My father died waiting for care', 'hardship'],
    ['My wife has cancer and our costs are rising', 'My wife has cancer and our costs are rising', 'hardship'],
    ['A shooting near our school is why I write', 'A shooting near our school', 'hardship'],
    ['Our counselors were cut — families notice', 'Our counselors were cut families notice', 'dash'],
    ['Our counselors were cut - families notice', 'Our counselors were cut families notice', 'dash'],
    ['Our counselors were cut and I want every one of them back at our school this fall for the children', 'Our counselors were cut and I want every one of them back at our school this fall for the children', '90'],
    ['Tuition rose 40 percent', 'Tuition rose 4 percent', 'not theirs'],
    ['Housing', 'Housing', 'short'],
    ['Please support SB 413', 'x', 'not theirs', { billRef: 'SB 412' }],
  ];
  for (const [subj, said, why, ex] of fail) it(`drops: ${subj.slice(0, 40)}`, () => {
    const p = subjectProblems(subj, ctxOf(said, ex as never)).join(' ');
    expect(p.length).toBeGreaterThan(0);
    expect(p.toLowerCase()).toContain(why.toLowerCase().replace('90', '90'));
  });

  it('keeps a sponsor named in the bill context only', () => {
    expect(subjectProblems('Please support the Alvarez bill', ctxOf('x', { sponsors: ['Alvarez'], topic: 'bill' })).join()).not.toContain('names');
  });
  it('personalSubject returns the reason', () => {
    expect(personalSubject('Why?', ctxOf('x')).subject).toBeNull();
    expect(personalSubject('"Our library hours were cut"', ctxOf('Our library hours were cut')).subject).toBe('Our library hours were cut');
  });
});

describe('bill reference in front', () => {
  it('adds it, colon, their line', () => expect(withBillRef('Our high school has 2 counselors for 1,100 students', 'SB 121')).toBe('SB 121: Our high school has 2 counselors for 1,100 students'));
  it('leaves a subject that names it', () => expect(withBillRef('Please support SB 121', 'SB 121')).toBe('Please support SB 121'));
  it('drops when it would not fit', () => expect(withBillRef('x'.repeat(86), 'SB 121')).toBeNull());
});

const sen = (level: Official['level'], chamber: string, title = 'Senator'): Official => ({ name: 'Jane Smith', lastName: 'Smith', title, party: 'D', level, chamber, state: 'NV', id: 'o1' }) as unknown as Official;
const base = { committeeName: null, verb: 'support' as 'support' | 'oppose' | null, billRef: 'SB 412' as string | null, stageGoal: undefined as string | undefined, headline: 'School bus funding', senderName: 'Pat Doe', city: 'Reno', stateCode: 'NV', zip: '89506' };

describe('pool', () => {
  const dirs = [
    ['support', /support|yes|favor/i], ['oppose', /oppos|no on|no$/i], ['cosponsor', /cosponsor|add your name/i],
  ] as const;
  for (const [verb, re] of dirs) {
    it(`has at least six ${verb} variants naming the bill, in the right direction`, () => {
      const pool = subjectPool({ billRef: 'SB 412', verb, topic: 'School bus funding', city: 'Reno' });
      expect(pool.length).toBeGreaterThanOrEqual(6);
      for (const s of pool) { expect(s).toContain('SB 412'); expect(s).toMatch(re); expect(s).not.toMatch(/[—–!]| - /); expect(s.length).toBeLessThanOrEqual(90); }
      if (verb === 'support') for (const s of pool) expect(s).not.toMatch(/oppos|vote no/i);
      if (verb === 'oppose') for (const s of pool) expect(s).not.toMatch(/support|vote yes/i);
    });
  }
  it('Spanish pools are Spanish and directional', () => {
    for (const verb of ['support', 'oppose', 'cosponsor'] as const) {
      const pool = subjectPool({ billRef: 'SB 412', verb, topic: 'Fondos para autobuses', city: 'Reno', language: 'es' });
      expect(pool.length).toBeGreaterThanOrEqual(6);
      for (const s of pool) expect(s).toContain('SB 412');
    }
    expect(subjectPool({ billRef: 'SB 412', verb: 'oppose', topic: '', language: 'es' }).join()).toMatch(/en contra|rechace|opongo/);
    expect(subjectPool({ billRef: null, verb: null, topic: 'Agua limpia', language: 'es' }).join()).toMatch(/constituyente/);
  });
  it('open weigh-ins and no-bill campaigns build on the topic', () => {
    for (const verb of [null, 'support', 'oppose'] as const) {
      const pool = subjectPool({ billRef: null, verb, topic: 'Library hours', city: 'Reno' });
      expect(pool.length).toBeGreaterThanOrEqual(6);
      for (const s of pool) expect(s).toContain('Library hours');
    }
    expect(subjectPool({ billRef: null, verb: null, topic: 'Library hours' }).join()).not.toMatch(/support|oppos/i);
  });
  it('leaves out "vote" for officials who do not vote on bills', () => {
    expect(subjectPool({ billRef: 'SB 412', verb: 'support', topic: 'x', canVote: false }).join()).not.toMatch(/vote/i);
  });
  it('is stable per sender and spreads across 200 senders', () => {
    const o = { billRef: 'SB 412', verb: 'support' as const, topic: 'School bus funding', city: 'Reno' };
    expect(pooledSubject({ ...o, senderKey: 'a@b.com' })).toBe(pooledSubject({ ...o, senderKey: 'A@B.com ' }));
    for (const [bill, verb] of [['SB 412', 'support'], ['SB 412', 'oppose'], ['SB 412', 'cosponsor'], [null, null], [null, 'support']] as const) {
      const counts = new Map<string, number>();
      for (let i = 0; i < 200; i++) {
        const s = pooledSubject({ billRef: bill, verb, topic: 'School bus funding', city: 'Reno', senderKey: `supporter${i}@example.com` });
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
      expect(Math.max(...counts.values()) / 200).toBeLessThanOrEqual(0.35);
      expect(counts.size).toBeGreaterThanOrEqual(5);
    }
  });
});

describe('envelope subject by recipient', () => {
  it('state senator, support: a pool variant, stable for the sender', () => {
    const a = buildEnvelope('CORE', sen('state', 'upper'), { ...base, senderKey: 'pat@x.com' }).subject;
    expect(a).toContain('SB 412');
    expect(buildEnvelope('CORE', sen('state', 'upper'), { ...base, senderKey: 'pat@x.com' }).subject).toBe(a);
  });
  it('oppose and local officials', () => {
    expect(buildEnvelope('C', sen('local', '', 'Council Member'), { ...base, verb: 'oppose', billRef: 'Bill 24-12', senderKey: 'q' }).subject).toMatch(/oppos|no on|no$/i);
  });
  it('a state cosponsor ask to the other chamber is a support subject', () => {
    const s = buildEnvelope('C', sen('state', 'lower', 'Assembly Member'), { ...base, billRef: 'SB 412', stageGoal: 'cosponsor', senderKey: 'k' }).subject;
    expect(s).not.toMatch(/cosponsor/i);
    expect(s).toMatch(/support|yes/i);
    expect(buildEnvelope('C', sen('state', 'upper'), { ...base, stageGoal: 'cosponsor', senderKey: 'k' }).subject).toMatch(/cosponsor|add your name/i);
  });
  it('a mayor never gets a vote variant', () => {
    for (let i = 0; i < 40; i++) expect(buildEnvelope('C', sen('local', '', 'Mayor'), { ...base, senderKey: `s${i}` }).subject).not.toMatch(/vote/i);
  });
  it('open weigh-in and no bill', () => {
    expect(buildEnvelope('C', sen('state', 'upper'), { ...base, billRef: null, verb: null, senderKey: 'z' }).subject).toContain('School bus funding');
  });
  it('a true personal subject gets the bill in front, state and local only', () => {
    const o = { ...base, billRef: 'SB 121', personalSubject: 'Our high school has 2 counselors for 1,100 students', coreSubject: 'Our high school has 2 counselors for 1,100 students', coreSubjectDrafted: true, senderKey: 'x' };
    expect(buildEnvelope('C', sen('state', 'upper'), o).subject).toBe('SB 121: Our high school has 2 counselors for 1,100 students');
    expect(buildEnvelope('C', sen('federal', 'senate'), o).subject).toBe('Please support SB 121');
  });
  it('a personal subject too long with the bill falls to the pool', () => {
    const s = buildEnvelope('C', sen('state', 'upper'), { ...base, billRef: 'SB 121', personalSubject: 'x'.repeat(86), senderKey: 'x' }).subject;
    expect(s).toContain('SB 121');
    expect(s).not.toContain('xxxx');
  });
  it('the subject shown is the subject in the message handed to delivery', () => {
    const m = buildEnvelope('C', sen('state', 'upper'), { ...base, senderKey: 'pat@x.com' });
    expect(m.subject).toBe(m.subject.trim());
    expect(m.subject.length).toBeGreaterThanOrEqual(6);
  });
});

describe('federal recipients: byte-identical to main', () => {
  const fed = [sen('federal', 'senate'), sen('federal', 'house', 'Representative'), { ...sen('federal', 'house', 'Delegate'), state: 'DC' }];
  const bills = [null, 'S. 1731', 'H.R. 2718'];
  const verbs = ['support', 'oppose', null] as const;
  const goals = [undefined, 'cosponsor', 'floor_senate'];
  const frames = [
    { coreSubject: null },
    { coreSubject: 'Our high school has 2 counselors for 1,100 students' },
    { coreSubject: 'Please support S. 1731', coreSubjectDrafted: false },
  ];
  it('same subject and body for every combination of the same input', () => {
    let n = 0;
    for (const o of fed) for (const billRef of bills) for (const verb of verbs) for (const stageGoal of goals) for (const f of frames) for (const signature of [true, false]) {
      const opts = { ...base, billRef, verb, stageGoal, ...f, signature, coreOpening: null, coreAsk: null, campaignText: 'companion H.R. 2718 and S. 1731' };
      // personalSubject / coreSubjectDrafted only matter for a drafted line, which main sent unfiltered; here the line is true.
      const mine = buildEnvelope('CORE', o, { ...opts, personalSubject: f.coreSubject, coreSubjectDrafted: false });
      const main = mainEnvelope('CORE', o, opts);
      expect(mine.subject).toBe(main.subject);
      expect(mine.body).toBe(main.body);
      n++;
    }
    expect(n).toBeGreaterThan(300);
  });
  it('a drafted line that failed the truth check never goes to Congress; main code-built subject instead', () => {
    const out = buildEnvelope('C', sen('federal', 'senate'), { ...base, billRef: null, verb: null, coreSubject: 'Medicare left me with a $5,200 hearing aid bill', coreSubjectDrafted: true, personalSubject: null });
    expect(out.subject).toBe('From your constituent in Reno: School bus funding');
  });
});

import eight from './fixtures/subject-eight.json';
import { sameWord, stem } from '../subject-line';

describe('the eight live drafts', () => {
  const expected: Record<string, string | null> = {
    '01-adult-dental': null, '03-sidewalk-repair': null, '09-smoke-outdoor-workers': null, '12-utility-shutoff-hedge': null,
    '05-postal-standards': 'business', '13-wage-theft-es': 'waiting', '17-medicare-hearing-aids': 'left', '18-public-records-fees-oppose': 'stopped',
  };
  for (const [id, why] of Object.entries(expected)) {
    it(`${id}: ${why ? 'not kept, ' + why : 'kept'}`, () => {
      const e = (eight as Record<string, { said: string; subject: string; billRef: string | null; topic: string }>)[id];
      const r = personalSubject(e.subject, { supporter: e.said, billRef: e.billRef, topic: e.topic, city: 'Reno' });
      if (why) { expect(r.subject).toBeNull(); expect(r.reason).toContain(why); } else expect(r.subject).toBe(e.subject);
    });
  }
  it('the false one still fails', () => {
    const r = personalSubject("Medicare left me with a $5,200 hearing aid bill I can't pay", { supporter: 'I welded for 37 years and I cannot hear my own grandkids. The hearing aids they quoted me, I think it was around $5,200.', topic: 'Medicare should cover hearing aids' });
    expect(r.subject).toBeNull();
    for (const w of ['left', 'bill', 'cantpay']) expect(r.reason).toContain(w);
  });
  it('unable to hear is the same claim as cannot hear', () => {
    expect(subjectProblems('Unable to hear my grandkids', ctxOf('I welded and I cannot hear my own grandkids'))).toEqual([]);
    expect(subjectProblems("I can't hear my grandkids", ctxOf('I am unable to hear my grandkids'))).toEqual([]);
    expect(subjectProblems('Unable to hear my grandkids', ctxOf('I love my grandkids')).join()).toContain('canthear');
  });
});

describe('matching words', () => {
  const same: Array<[string, string]> = [
    ['wage', 'wages'], ['stop', 'stopped'], ['cost', 'costing'], ['business', 'businesses'], ['weld', 'welding'], ['weld', 'welded'], ['teacher', 'teachers'],
    ['lose', 'losing'], ['school', 'schools'], ['counselor', 'counselors'], ['student', 'students'], ['rent', 'rented'], ['bus', 'buses'], ['family', 'families'],
    ['pay', 'paying'], ['clinic', 'clinics'], ['tooth', 'tooth'], ['sidewalk', 'sidewalks'], ['repair', 'repairs'], ['repair', 'repaired'], ['complaint', 'complaints'],
    ['wait', 'waiting'], ['borrow', 'borrowed'], ['month', 'months'], ['roof', 'roofing'], ['smoke', 'smoking'], ['notice', 'notices'], ['Medicaid', 'medicaid'],
    ['filling', 'fillings'], ['route', 'routes'], ['Avenue', 'avenue'], ['hear', 'hearing'], ['find', 'finding'], ['grandkid', 'grandkids'],
  ];
  for (const [a, b] of same) it(`${a} = ${b}`, () => { expect(sameWord(a, b)).toBe(true); expect(sameWord(b, a)).toBe(true); });
  const diff: Array<[string, string]> = [['bill', 'pay'], ['left', 'lift'], ['cost', 'coast'], ['wage', 'wig'], ['car', 'cart'], ['stop', 'step'], ['high', 'higher'.slice(0, 2)], ['rent', 'rental'.slice(0, 3)], ['die', 'dye'], ['plan', 'plant'], ['sick', 'six']];
  for (const [a, b] of diff) it(`${a} != ${b}`, () => expect(sameWord(a, b)).toBe(false));
  it('stems the same way on both sides', () => { expect(stem('Wages')).toBe(stem('wage')); expect(stem("Student's")).toBe(stem('students')); });
  it('numbers compare by value, not by stem', () => { expect(subjectProblems('2 counselors here', ctxOf('two counselors here'))).toEqual([]); expect(subjectProblems('20 counselors here', ctxOf('two counselors here')).join()).toContain('20'); });
  it('light words are not claims', () => { expect(subjectProblems('Rent came with a notice while we waited', ctxOf('rent notice waited')).join()).not.toContain('came'); });
  it('a colon in a kept line becomes a comma behind the bill reference', () => expect(withBillRef('Hygienist for 16 years: adults lose teeth', 'SB 233')).toBe('SB 233: Hygienist for 16 years, adults lose teeth'));
});

describe('round five: true own lines that were rejected', () => {
  it('"cost" with their own number is not a new claim (My twins cost me $165 a month in diapers)', () => {
    expect(subjectProblems('My twins cost me $165 a month in diapers, please pass AB 266', ctxOf('About $165 a month for my twins, and that is a big chunk of our budget. diapers', { billRef: 'AB 266', topic: 'pass diaper sales tax bill' }))).toEqual([]);
  });
  it('an age with year-old and a past tense of their verb (My 88-year-old dad\'s meal driver found him after a fall)', () => {
    const said = 'My dad is 88 and gets these meals. Last winter he fell and the meal driver was the one who found him';
    expect(subjectProblems("My 88-year-old dad's meal driver found him after a fall", ctxOf(said, { topic: 'home-delivered meals' }))).toEqual([]);
  });
  it('tested positive for what they said was in the water (Our well tested positive for arsenic and a filter costs $2,400)', () => {
    const said = 'We have a well and the water came out with arsenic. I am buying bottled water, about $60 a month. A filter costs $2,400 and I cannot pay for it.';
    expect(subjectProblems('Our well tested positive for arsenic and a filter costs $2,400', ctxOf(said, { topic: 'well water testing' }))).toEqual([]);
  });
  it('a spelled amount is the same amount in digits (My lot rent was $785)', () => {
    expect(subjectProblems('My lot rent was $785, please pass SB 318', ctxOf('it was seven hundred eighty five', { billRef: 'SB 318', topic: 'pass lot rent' }))).toEqual([]);
    expect(subjectProblems('I pay $1,225 a month', ctxOf('one thousand two hundred twenty five a month'))).toEqual([]);
    expect(subjectProblems('I pay $785 a month', ctxOf('seven hundred eighty six a month')).join()).toContain('785');
    expect(subjectProblems('Our rent went up 25 percent', ctxOf('our rent went up twenty-five percent'))).toEqual([]);
  });
  it('"nearly" and "almost" are one word (Truck nearly hit my daughter)', () => {
    expect(subjectProblems('Truck nearly hit my daughter at the Prater Way crossing', ctxOf('a truck almost hit my daughter at the school crosswalk. prater way crossing'))).toEqual([]);
  });
  it('still rejects the false ones', () => {
    expect(subjectProblems("Medicare left me with a $5,200 hearing aid bill I can't pay", ctxOf('Medicare quoted me $5,200 for a hearing aid')).join()).toContain('not theirs');
    expect(subjectProblems('My 90-year-old dad fell', ctxOf('My dad is 88 and fell')).join()).toContain('90');
    expect(subjectProblems('Our well tested positive for lead', ctxOf('the water came out with arsenic')).join()).toContain('lead');
    expect(subjectProblems('My twins cost me $200 a month', ctxOf('About $165 a month for my twins')).join()).toContain('200');
  });
  for (const [a, b] of [['fall', 'fell'], ['pay', 'paid'], ['spend', 'spent'], ['drive', 'drove']] as const) it(`${a} = ${b}`, () => expect(sameWord(a, b)).toBe(true));
});

describe('round five: pool subjects built on the headline', () => {
  const senders = Array.from({ length: 60 }, (_, i) => `person${i}@example.com`);
  const all = (o: Omit<Parameters<typeof pooledSubject>[0], 'senderKey'>) => senders.map((k) => pooledSubject({ ...o, senderKey: k }));
  const base = { billRef: 'AB 371', verb: 'support' as const, city: 'Reno' };

  it('a question headline is never in a subject', () => {
    const subs = all({ ...base, topic: 'Should Nevada offer a rebate for buying an e-bike?' });
    for (const s of subs) expect(s).not.toMatch(/should nevada|rebate/i);
    expect(new Set(subs).size).toBeGreaterThanOrEqual(5);
  });
  it('a headline that does not fit whole is never clipped', () => {
    const topic = 'Stop runaway lot rents in mobile home parks across the whole state of Nevada right now';
    for (const s of all({ ...base, billRef: 'SB 318', topic })) { expect(s).not.toMatch(/lot rents|mobile home/i); expect(s.length).toBeLessThanOrEqual(90); }
  });
  it('a headline that fits whole is used whole', () => {
    const subs = all({ ...base, billRef: 'SB 318', topic: 'Stop runaway lot rents in mobile home parks' });
    expect(subs.some((s) => s === 'Support SB 318, stop runaway lot rents in mobile home parks')).toBe(true);
    for (const s of subs) if (/lot rents/.test(s)) expect(s).toContain('mobile home parks');
  });
  it('a Spanish headline never lands in an English subject, and an English one never in a Spanish subject', () => {
    for (const s of all({ ...base, billRef: 'AB 189', topic: 'Agua de pozo segura para las familias' })) expect(s).not.toMatch(/agua|pozo|familias/i);
    for (const s of all({ ...base, billRef: 'AB 189', language: 'es', topic: 'Safe well water for every family' })) expect(s).not.toMatch(/well water/i);
    expect(all({ ...base, billRef: 'AB 189', language: 'es', topic: 'Agua de pozo segura para las familias' }).some((s) => /agua de pozo/i.test(s))).toBe(true);
  });
  it('senders are still spread, deterministically', () => {
    const o = { ...base, topic: 'Should Nevada offer a rebate for buying an e-bike?' };
    expect(all(o)).toEqual(all(o));
    const counts = new Map<string, number>();
    for (const s of all(o)) counts.set(s, (counts.get(s) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBeLessThan(senders.length * 0.4);
  });
  it('no bill: a bad headline gives a plain constituent line, never the headline', () => {
    for (const verb of ['support', 'oppose', null] as const) {
      for (const s of all({ billRef: null, verb, city: 'Reno', topic: 'Should the county keep the pool open?' })) { expect(s).not.toMatch(/pool/i); expect(s).toMatch(/constituent/i); }
    }
  });
  it('no bill: a good headline is used whole', () => {
    expect(all({ billRef: null, verb: 'support', topic: 'Keep senior meals five days a week' }).some((s) => s.includes('Keep senior meals five days a week'))).toBe(true);
  });
});

describe('the topic phrase stands in when the headline cannot be used whole', () => {
  const senders = Array.from({ length: 40 }, (_, i) => `p${i}@example.com`);
  const all = (o: Omit<Parameters<typeof pooledSubject>[0], 'senderKey'>) => senders.map((k) => pooledSubject({ ...o, senderKey: k }));
  const longHeadline = 'Should Sparks put benches and shelters at every bus stop that serves a school?';
  it('benches and shelters', () => {
    const subs = all({ billRef: null, verb: 'support', city: 'Reno', topic: longHeadline, topicPhrase: 'benches at bus stops' });
    expect(subs.every((s) => s.includes('benches at bus stops'))).toBe(true);
    expect(subs.some((s) => s === 'A constituent in support: benches at bus stops')).toBe(true);
  });
  it('no phrase keeps the plain wording', () => {
    expect(all({ billRef: null, verb: 'support', topic: longHeadline, topicPhrase: null }).every((s) => /constituent/i.test(s) && !/bench/i.test(s))).toBe(true);
  });
  it('a Spanish phrase on an English subject falls through, and fits a Spanish one', () => {
    expect(all({ billRef: null, verb: 'support', topic: longHeadline, topicPhrase: 'bancas para las paradas de autobus' }).some((s) => /bancas/.test(s))).toBe(false);
    expect(all({ billRef: null, verb: 'support', language: 'es', topic: longHeadline, topicPhrase: 'bancas para las paradas de autobus' }).some((s) => /bancas/.test(s))).toBe(true);
  });
});
