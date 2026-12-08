import { pointsNotVerbatim } from '@/lib/letter-fidelity';
/**
 * Round 2, B1 to B3: a letter keeps its ask, subject and opening, an 8-point letter is not cut for length, and points
 * pasted as a block are sent back once. The model is mocked with the recorded failing outputs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queue: string[] = [];
const calls: { system: string; user: string }[] = [];
vi.mock('@/lib/claude', async () => {
  const actual = await vi.importActual<typeof import('@/lib/claude')>('@/lib/claude');
  return {
    ...actual,
    callClaude: vi.fn(async (system: string, user: string, _m: number, opts: { feature?: string } = {}) => {
      if (opts.feature === 'person-stance') return '{}';
      if (opts.feature === 'point-check') return 'YES';
      if (opts.feature === 'claim-judge') return '{"unsupported":[],"stance_ok":true}';
      calls.push({ system, user });
      return queue.length > 1 ? queue.shift()! : queue[0];
    }),
  };
});

import { draftCoreMessage } from '@/lib/core-draft';

const out = (o: Record<string, unknown>) => JSON.stringify({ jurisdiction: { federal: 0, state: 2, local: 0 }, jurisdiction_reason: 'x', federal_chamber: 'both', ...o });
const base = { is_official: false, direction: 'support', bill_title: null, stage_goal: null, bill_level: 'federal', target_level: 'federal', talking_points_coverage: 'all' };
const G = { role: 'assistant' as const, content: 'To start: when it comes to student loan interest relief, how does it affect you?' };
const run = async (campaign: object, lines: string[]) => {
  const interview = lines.flatMap((l, i) => [i === 0 ? G : { role: 'assistant' as const, content: 'What has happened to the balance?' }, { role: 'user' as const, content: l }]);
  const res = await draftCoreMessage({ campaignSlug: 'x', personalWhy: lines.join(' '), interview } as never, campaign as never);
  return { status: res.status, json: (await res.json()) as Record<string, string | null> };
};
beforeEach(() => { queue.length = 0; calls.length = 0; });

describe('B3: never lose the ask, subject or opening', () => {
  const loans = { ...base, headline: 'Stop interest from burying student borrowers', description: 'Ask Congress to pass H.R. 2718, which caps interest on federal student loans at 2 percent.', bill_ref: 'H.R. 2718', ask: 'Cosponsor H.R. 2718.', message_template: 'Interest, not the amount borrowed, is what keeps many borrowers in debt for decades.' };
  const body = 'I have student loans and I support H.R. 2718. I have paid for eighteen months and my balance has only gone down about nine hundred. Interest, not the amount borrowed, is what keeps many borrowers in debt for decades. I could actually pay down principal if the interest were capped.';
  it('keeps the organization\'s own "cosponsor" ask and a subject that spells its numbers out', async () => {
    queue.push(out({ body, subject: '18 months of payments and my balance dropped only $900', opening: 'I am a borrower writing as your constituent about student loans.', ask: 'Please cosponsor H.R. 2718.' }));
    const r = await run(loans, ['i have student loans', 'eighteen months so far', 'only gone down about nine hundred', 'i could actually pay down principal']);
    expect(r.json.ask).toBe('Please cosponsor H.R. 2718.');
    expect(r.json.subject).toBe('18 months of payments and my balance dropped only $900');
  });
  it('builds the ask from the campaign when the model gave none, and no stock opening when no city was given', async () => {
    queue.push(out({ body, subject: '', opening: '', ask: '' }));
    const r = await run(loans, ['i have student loans', 'eighteen months so far', 'only gone down about nine hundred']);
    expect(r.json.ask).toBe('Please cosponsor H.R. 2718.');
    expect(r.json.opening).toBeNull();
    expect(r.json.subject).toBe('Please support H.R. 2718');
  });
  it('an opening that shares only the campaign\'s topic words with the body is kept', async () => {
    const pfl = { ...base, bill_level: 'state', target_level: 'state', headline: 'Paid family leave for every Nevada worker', description: 'Ask your state legislators to support AB 164.', bill_ref: 'AB 164', ask: 'Vote yes on AB 164.', message_template: 'Most Nevada workers have no paid family leave through their job.' };
    queue.push(out({ body: 'I support AB 164 and want paid family leave for Nevada workers. My daughter was born in September and I was back at work five days later. Most Nevada workers have no paid family leave through their job.', subject: 'Back at work five days after my daughter was born', opening: 'I am a Nevada constituent writing about paid family leave.', ask: 'Please vote yes on AB 164.' }));
    const r = await run(pfl, ['My daughter was born in September and I was back at work five days later.']);
    expect(r.json.opening).toBe('I am a Nevada constituent writing about paid family leave.');
  });
});

describe('B2: an 8-point letter is not cut for length', () => {
  const pts = ['Most Nevada workers have no paid family leave through their job.', 'AB 164 provides up to 12 weeks of paid leave for a new child or a serious illness.', 'The program is funded by a small payroll contribution shared by workers and employers.', 'Businesses with fewer than 50 employees get help covering a worker who is on leave.', 'Fathers who take leave stay more involved in caring for their children for years afterward.', 'Mothers recover better after birth when a partner can be home.', 'Thirteen states already run paid leave programs.', 'Workers who have paid leave are more likely to return to the same employer.'];
  const camp = { ...base, bill_level: 'state', target_level: 'state', headline: 'Paid family leave', description: 'Ask your state legislators to support AB 164.', bill_ref: 'AB 164', ask: 'Vote yes on AB 164.', message_template: pts.join('\n') };
  const long = 'My daughter was born in September and I was back at work five days later, with only five vacation days. Most Nevada workers have no paid family leave through their jobs, and I was one of them. My wife had a C-section and could not lift anything heavier than the baby for six weeks. Her mother drove up from Las Vegas to help for two weeks, and I did what I could in the evenings. AB 164 would give up to 12 weeks of paid leave for a new child or a serious illness. It would be funded by a small payroll contribution that workers and employers share. Businesses with fewer than 50 employees would get help covering a worker who is out, which matters because my company has 22 people. Fathers who take leave stay more involved in caring for their children for years afterward. My wife could have used exactly that kind of help at home. Mothers also recover better after birth when a partner can be home. I stayed back from work only five days, yet thirteen states already run paid leave programs. This is not untested. Workers who have paid leave are more likely to return to the same employer, and I would rather give my employer that loyalty than leave when a baby comes. Later our daughter was readmitted with jaundice, and I took one unpaid week, which cost us about $1,900 in pay that we do not have to spare. I would have stayed home for the first six weeks if I could have.';
  it('a 250-word draft keeps his story and ends with every point word for word', async () => {
    const words = long.split(/\s+/).length;
    expect(words).toBeGreaterThan(235);
    queue.push(out({ body: long, subject: 'Five days after my daughter was born I was back at work', opening: 'I am writing as your constituent about family leave.', ask: 'Please vote yes on AB 164.' }));
    const r = await run(camp, ['My daughter was born in September and I was back at work five days later.', 'My wife had a C-section and could not lift anything heavier than the baby for six weeks, and I used five vacation days. Her mother drove up from Las Vegas to help for two weeks.', 'My company has 22 people. Later our daughter was readmitted with jaundice and I took one unpaid week, which cost us about $1,900. I would have stayed home the first six weeks.']);
    expect(r.status).toBe(200);
    expect(calls.length).toBeLessThanOrEqual(2);
    expect(pointsNotVerbatim(r.json.body ?? "", pts)).toEqual([]);
    expect(r.json.body).toContain('thirteen states');
  });
  it('the prompt allows more room for the points, up to 320', async () => {
    queue.push(out({ body: long, subject: 'x subject here', opening: 'I am writing as your constituent about family leave.', ask: 'Please vote yes on AB 164.' }));
    await run(camp, ['My daughter was born in September and I was back at work five days later.']);
    expect(calls[0].system).toMatch(/may run to 320 words/);
  });
});

describe('points go in word for word (Jared 2026-12-07)', () => {
  const pt = 'Programs are turning families away because they cannot staff classrooms at the pay they can offer today.';
  const camp = { ...base, bill_level: 'state', target_level: 'state', headline: 'Child care in the state budget', description: 'Ask your state legislators to fund child care in the budget.', bill_ref: null, ask: 'Fund child care in the budget.', message_template: `${pt}\nChild care costs many families more than their housing.` };
  const said = ['I direct a child care center in Eau Claire.', 'We have 64 kids and a waitlist of 40 families because I cannot hire assistant teachers at fourteen dollars an hour.'];
  const story = 'We have 64 kids and a waitlist of 40 families because I cannot hire assistant teachers at fourteen dollars an hour.';
  const reworded = `${story} Centers like mine turn families away when we cannot fill a classroom at the wages we can pay. Child care costs many families more than their housing.`;
  const exact = `${story} ${pt} Child care costs many families more than their housing.`;
  it('a draft with every point word for word is taken as it is, in one draft', async () => {
    queue.push(out({ body: exact, subject: 'A waitlist of 40 families in Eau Claire', opening: 'I direct a child care center in Eau Claire.', ask: 'Please fund child care in the budget.' }));
    const r = await run(camp, said);
    expect(r.status).toBe(200);
    expect(calls.length).toBe(1);
    expect(r.json.body).toContain(pt);
  });
  it('a reworded point is sent back once, naming it, and the exact draft is taken', async () => {
    queue.push(out({ body: reworded, subject: 'A waitlist of 40 families in Eau Claire', opening: 'I direct a child care center in Eau Claire.', ask: 'Please fund child care in the budget.' }), out({ body: exact, subject: 'A waitlist of 40 families in Eau Claire', opening: 'I direct a child care center in Eau Claire.', ask: 'Please fund child care in the budget.' }));
    const r = await run(camp, said);
    expect(calls.length).toBe(2);
    expect(calls[1].system).toMatch(/LEFT OUT OR REWORDED/);
    expect(calls[1].system).toContain(pt);
    expect(r.json.body).toContain(pt);
  });
  it('when the model rewords it again, code puts the point back as written in place of the reworded sentence', async () => {
    queue.push(out({ body: reworded, subject: 'A waitlist of 40 families in Eau Claire', opening: 'I direct a child care center in Eau Claire.', ask: 'Please fund child care in the budget.' }));
    const r = await run(camp, said);
    expect(r.status).toBe(200);
    expect(r.json.body).toContain(pt);
    expect(r.json.body).not.toContain('wages we can pay');
    expect(r.json.body).toContain('64 kids');
  });
});

describe('B1: points pasted as a block are sent back once', () => {
  const camp = { ...base, bill_level: 'state', target_level: 'state', headline: 'End cash bail', description: 'Ask your state legislators to support AB 88.', bill_ref: 'AB 88', ask: 'Vote yes on AB 88.', message_template: 'About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial.\nHolding one person in a county jail costs taxpayers about $145 a day.\nIn places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.' };
  const block = 'My brother sat in jail for 23 days because we could not pay his bail and he lost his job at a tire shop. About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial. Holding one person in a county jail costs taxpayers about $145 a day. In places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.';
  const woven = 'My brother sat in jail for 23 days because we could not pay his bail. About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial. He lost his job at a tire shop in that time. Holding one person in a county jail costs taxpayers about $145 a day. In places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.';
  it('retries with a correction naming the block, then takes the woven draft', async () => {
    queue.push(out({ body: block, subject: 'My brother sat in jail 23 days', opening: 'I am writing as your constituent about bail.', ask: 'Please vote yes on AB 88.' }), out({ body: woven, subject: 'My brother sat in jail 23 days', opening: 'I am writing as your constituent about bail.', ask: 'Please vote yes on AB 88.' }));
    const r = await run(camp, ['My brother sat in jail for 23 days because we could not pay his bail.', 'He wouldn\'t have lost his job. He was working at a tire shop and couldn\'t keep the position once he was inside.']);
    expect(calls.length).toBe(2);
    expect(calls[1].system).toMatch(/PASTED THE ORGANIZATION'S POINTS AS A BLOCK/);
    expect(r.json.body).toBe(woven);
  });
});
