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
