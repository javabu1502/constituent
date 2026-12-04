/**
 * Round 2, B6 and B7: the sentences the graded letters invented or misattributed, and the two the owner approved.
 * Each row is labelled pass or fail with a reason; the fidelity check must agree.
 */
import { describe, expect, it } from 'vitest';
import { letterSentenceProblem, stripLetterProblems, pointBlockRun, CAUSAL_WHY, PERSONAL_WHY, type LetterContext } from '@/lib/letter-fidelity';
import { parseTalkingPoints } from '@/lib/talking-points';

const HOSP_POINTS = 'Rural hospitals are cutting services because Medicare and Medicaid payments do not cover what care costs in a small town. When a labor and delivery unit or an emergency room closes, patients drive hours for care that used to be minutes away. Nurses and doctors leave, and the hospital that remains moves closer to closing for good. H.R. 3390 gives critical access hospitals five years of operating support so they can keep those units open.';
const hospital: LetterContext = {
  supporter: "I am a nurse at a small hospital and we lost our labor and delivery unit this year. It would let us reopen labor and delivery. We closed it in March and now pregnant women have to drive two and a half hours to Reno to deliver. Since then we've had four babies born in our emergency department because women didn't make it in time. With steady funding we could hire permanent staff instead of relying on travel nurses to fill gaps. Right now I'm working nights where I'm the only RN for the whole ED. That's not safe for anyone.",
  material: `Keep rural hospitals open Ask Congress to pass H.R. 3390, which funds operating support for small rural hospitals.\n${HOSP_POINTS}`,
  billRef: 'H.R. 3390', points: parseTalkingPoints(HOSP_POINTS),
};
const bail: LetterContext = {
  supporter: 'My brother sat in jail for 23 days because we could not pay his bail. He wouldn\'t have lost his job. He was working at a tire shop and couldn\'t keep the position once he was inside. By the time we got him out, they had already replaced him.',
  material: 'End cash bail for low-level charges\nAsk your state legislators to support AB 88, which ends cash bail for nonviolent misdemeanors and requires a release hearing within 48 hours.\nAbout 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial.\nHolding one person in a county jail costs taxpayers about $145 a day.\nIn places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.',
  billRef: 'AB 88', points: ['About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial.', 'Holding one person in a county jail costs taxpayers about $145 a day.', 'In places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.'],
};
const rentals: LetterContext = {
  supporter: 'I rent out my basement to guests a few nights a month and I do not agree with this cap. About 8 nights a month on average.',
  material: 'Should the city cap short-term rentals at 2 percent of homes in each neighborhood?\nHomes turned into full-time short-term rentals are homes taken away from people who want to live here.\nNeighbors deal with noise, trash and parking from guests who change every few days.',
  points: [],
};
const crisis: LetterContext = {
  supporter: 'My son had a crisis in March and when I called 911 the police came. I want people who speak Spanish and know about mental health, not just police with guns.',
  material: 'Mental health crisis teams for our county\nAsk the County Commission to fund mobile crisis teams that respond instead of police.\nWhen someone has a mental health crisis, it is the police who show up today and not a health professional.\nMobile crisis teams resolve most calls on the scene, without an arrest and without a trip to the emergency room.\nThe county can fund two teams using state funds that are already available.',
  points: [],
};
const AB1: LetterContext = {
  supporter: 'my father works at the department of corrections. they need new vehicles to be safe. the vans they use break down a lot',
  material: 'Support AB1\nRevises provisions relating to certain vehicles used by the Department of Corrections.', billRef: 'AB1', points: [],
};

interface Row { id: string; ctx: LetterContext; sentence: string; label: 'pass' | 'fail'; why?: string; reason: string }
const rows: Row[] = [
  { id: 'r6-shortfall', ctx: hospital, sentence: 'Medicare and Medicaid payments do not cover what it costs to run a small-town hospital, and that shortfall is why units like ours close.', label: 'fail', why: PERSONAL_WHY, reason: 'a point written as the nurse\'s own experience (units like ours): rewritten in neutral form, a separate check from the cause check' },
  { id: 'r6-staffing', ctx: hospital, sentence: 'That staffing gap exists because we cannot hold onto permanent staff and have to depend on travel nurses instead.', label: 'pass', reason: 'PR 1 (checks do no harm): permanent staff and travel nurses are her own words, taken as a whole; when unsure the sentence stays' },
  { id: 'r6-fine', ctx: hospital, sentence: 'We closed our labor and delivery unit in March, and women now drive two and a half hours to Reno to deliver.', label: 'pass', reason: 'her own facts, no cause added' },
  { id: 'r4-income', ctx: rentals, sentence: 'Part-time rentals like mine add income for homeowners.', label: 'pass', reason: 'a general fact with no specific in it: kept (round 5)' },
  { id: 'r7-money', ctx: bail, sentence: 'Around 60 percent of the people held in Nevada county jails right now have not been convicted of anything, and they are waiting for trial because they cannot come up with money.', label: 'pass', reason: 'no specific in the added clause: kept (round 5)' },
  { id: 'r7-harm', ctx: bail, sentence: 'Keeping one person in that situation costs taxpayers roughly $145 a day, and the harm to their lives keeps going long after they get out.', label: 'pass', reason: 'a trailing clause with no specific: filler, kept (round 5)' },
  { id: 'r7-fine', ctx: bail, sentence: 'Keeping one person in a county jail costs taxpayers about $145 a day.', label: 'pass', reason: 'the point, exact' },
  { id: 'r7-own-because', ctx: bail, sentence: 'My brother sat in jail for 23 days because we could not pay his bail.', label: 'pass', reason: 'the cause is theirs' },
  { id: 'r8-money', ctx: crisis, sentence: 'The county can fund two teams using state funds that are already available, so the money does not have to come from somewhere else.', label: 'pass', reason: 'a trailing clause with no specific: filler, kept (round 5)' },
  { id: 'ask-clause', ctx: bail, sentence: 'Costs like that are real, and that is why I am asking you to vote yes on AB 88.', label: 'pass', reason: 'a clause about what the writer asks is not a claim about the world' },
  { id: 'r6-drove', ctx: hospital, sentence: 'Medicare and Medicaid payments do not cover what it costs to run a unit like ours in a small town, and that gap is what drove the closure.', label: 'pass', reason: 'a cause with no specific: kept (round 5)' },
  { id: 'spec-place', ctx: hospital, sentence: 'Medicare and Medicaid payments do not cover what it costs to run a small-town hospital, and that shortfall is why the clinic in Elko closed.', label: 'fail', why: CAUSAL_WHY, reason: 'a named place nobody gave' },
  { id: 'spec-number', ctx: bail, sentence: 'Keeping one person in a county jail costs taxpayers about $145 a day, and the harm lasts an average of 14 years after release.', label: 'fail', why: CAUSAL_WHY, reason: 'a number nobody gave' },
  { id: 'spec-org', ctx: bail, sentence: 'Keeping one person in a county jail costs taxpayers about $145 a day, which is why the Pretrial Justice Institute calls it waste.', label: 'fail', why: CAUSAL_WHY, reason: 'a named organization nobody gave' },
  { id: 'r3-research', ctx: bail, sentence: 'Research shows that people held before trial lose their jobs.', label: 'fail', why: 'invented study', reason: 'no study is cited anywhere' },
  { id: 'r3-which', ctx: bail, sentence: 'Holding one person in a county jail costs taxpayers about $145 a day, which is bad for the economy overall.', label: 'pass', reason: 'a trailing clause with no specific: kept (round 5)' },
  { id: 'owner-1', ctx: AB1, sentence: 'The current situation puts staff at risk when the equipment they depend on is not up to the job.', label: 'pass', reason: 'the owner approved this connecting sentence' },
  { id: 'owner-2', ctx: AB1, sentence: 'AB1 addresses that directly by revising the vehicle provisions for the department.', label: 'pass', reason: 'the owner approved this sentence' },
  { id: 'personal-point', ctx: hospital, sentence: 'I see that critical access hospitals need five years of operating support.', label: 'fail', why: PERSONAL_WHY, reason: 'an organization point written as the writer\'s own experience, with nothing of hers in it' },
  { id: 'personal-point-ok', ctx: hospital, sentence: 'In my work in March I saw four babies born in our emergency department.', label: 'pass', reason: 'her own specific' },
];

describe('B6 and B7 fidelity table', () => {
  for (const r of rows) {
    it(`${r.label} ${r.id}: ${r.sentence.slice(0, 70)} (${r.reason})`, () => {
      const why = letterSentenceProblem(r.sentence, r.ctx);
      if (r.label === 'pass') expect(why).toBeNull();
      else expect(why).toBe(r.why);
    });
  }
  it('a clause that brings a specific nobody gave is cut back to the part that stands; one without a specific stays', () => {
    expect(stripLetterProblems('Medicare and Medicaid payments do not cover what it costs to run a small-town hospital, and that shortfall is why the clinic in Elko closed.', hospital)).toBe('Medicare and Medicaid payments do not cover what it costs to run a small-town hospital.');
    expect(stripLetterProblems('Keeping one person in that situation costs taxpayers roughly $145 a day, and the harm lasts an average of 14 years after release.', bail)).toBe('Keeping one person in that situation costs taxpayers roughly $145 a day.');
    const filler = 'Keeping one person in that situation costs taxpayers roughly $145 a day, and the harm to their lives keeps going long after they get out.';
    expect(stripLetterProblems(filler, bail)).toBe(filler);
  });
  it('an organization point written as their experience is rewritten in neutral form', () => {
    const out = stripLetterProblems('I see that H.R. 3390 gives critical access hospitals five years of operating support.', hospital);
    expect(out).toBe('H.R. 3390 gives critical access hospitals five years of operating support so they can keep those units open.');
  });
});

describe('B1: points are worked in, not appended as a block', () => {
  const person = bail;
  const block = 'My brother sat in jail for 23 days because we could not pay his bail. About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial. Holding one person in a county jail costs taxpayers about $145 a day. In places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.';
  it('three consecutive point sentences with nothing of theirs is a block', () => {
    expect(pointBlockRun(block, person)?.length).toBe(3);
  });
  it('points attached to their statements are not', () => {
    const woven = 'My brother sat in jail for 23 days because we could not pay his bail. About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial, like him. He lost his tire shop job. Holding one person costs taxpayers about $145 a day. By the time we got him out they had replaced him. In places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.';
    expect(pointBlockRun(woven, person)).toBeNull();
  });
  it('is not applied when the person gave nothing of their own', () => {
    expect(pointBlockRun(block, { ...person, supporter: '' })).toBeNull();
  });
});

describe('round five: a relative word that is the campaign subject is not a claim about the writer', () => {
  const diapers: LetterContext = {
    supporter: 'I have twins and we spend about $165 a month on diapers. Families like mine do okay but every dollar counts.',
    material: 'Remove the sales tax from children\'s diapers\nAB 266 removes the state portion of the sales tax on diapers for children.',
    billRef: 'AB 266', points: [],
  };
  it('keeps "I am writing as a constituent who supports AB 266 ... children\'s diapers"', () => {
    expect(letterSentenceProblem("I am writing as a constituent who supports AB 266, which would remove the state sales tax from children's diapers.", diapers)).toBeNull();
    expect(letterSentenceProblem("I am a constituent writing about the sales tax on children's diapers.", diapers)).toBeNull();
  });
  it('still flags a relative the supporter never named', () => {
    const why = 'personal detail the supporter did not give';
    expect(letterSentenceProblem('My brother works in corrections and I see the cost.', diapers)).toBe(why);
    expect(letterSentenceProblem('My son needs diapers every night.', diapers)).toBe(why);
  });
});
