import { describe, it, expect } from 'vitest';
import { openingEchoInBody } from '@/lib/letter-fidelity';

// Round 13 (2026-12-07): Wisconsin campaign letters that reached the office with the first line said twice.
describe('openingEchoInBody', () => {
  it('drops the opening when the body says it word for word and then adds to it', () => {
    const opening = "I pay over a grand a month just for my two-year-old's care.";
    const body = "I pay over a grand a month just for my two-year-old's care, and I've been paying it since my kid started going. Child care costs many families more than their housing. I could keep working if that changed.";
    const e = openingEchoInBody(opening, body);
    expect(e.drop).toBe('opening');
    expect(e.body).toBe(body);
  });

  it('drops the body sentence when it is the opening reordered', () => {
    const opening = "I'm a nurse in Waukesha working nights so my husband can watch our three-year-old twins during the day, because child care costs more than our mortgage.";
    const body = "Child care costs more than our mortgage, so I work nights as a nurse while my husband can watch our three-year-old twins during the day. I could sleep during the day if child care were affordable. S. 2295 would cap what families pay at 7 percent of income.";
    const e = openingEchoInBody(opening, body);
    expect(e.drop).toBe('body');
    expect(e.body.startsWith('I could sleep')).toBe(true);
    expect(e.body).toContain('S. 2295');
  });

  it('keeps two body sentences: a reordered repeat in a two-sentence body drops nothing from the body', () => {
    const opening = "I'm a nurse in Waukesha working nights so my husband can watch our three-year-old twins during the day, because child care costs more than our mortgage.";
    const body = "Child care costs more than our mortgage, so I work nights as a nurse while my husband can watch our three-year-old twins during the day. Please fund child care.";
    expect(openingEchoInBody(opening, body).drop).not.toBe('body');
  });

  it('leaves a partial overlap alone, since each sentence holds something the other does not', () => {
    const opening = "I've been a toddler teacher in Appleton for seven years, and what I've learned about early brain development shows how critical this work is.";
    const body = "What I've learned about early brain development over seven years shows how critical this work is, but I can't stay in the field unless pay improves. I work a weekend grocery job to pay bills. Programs are turning families away.";
    expect(openingEchoInBody(opening, body).drop).toBeNull();
  });

  const ordinary: Array<[string, string]> = [
    ["I run a family child care home in Wausau with eight kids.", "When the Child Care Counts payments ended, I raised tuition by forty dollars a week. Two families left within a month. I am now caring for six children and taking a second job on weekends."],
    ["My daughter has been on the waitlist at three centers in Milwaukee since March.", "My sister watches her three days a week, but she starts a new job in January. After that I do not know who will watch her. I may have to cut my hours at the hospital."],
    ["I drive 45 minutes each way to get my son to the nearest licensed center.", "The center closest to our farm closed last spring because it could not hire staff. Gas alone costs us about 200 dollars a month. Please fund the workforce grants in the budget."],
    ["I am a retired auto worker in Janesville.", "We raised our kids without government help. Family pitched in when I was at the plant. I do not think federal spending is the answer here."],
    ["Child care for my two kids costs more than our rent in Kenosha.", "My wife and I both work full time at the distribution center. We pay 1,900 dollars a month for care. Wisconsin Shares would cover part of it, but we earn just over the limit."],
    ["I have taught infants in Madison for twelve years.", "I earn fourteen dollars an hour after a degree in early childhood education. Three of my coworkers left this year for retail jobs. Our room has had a waitlist of twenty families since summer."],
  ];
  it.each(ordinary)('changes nothing in an ordinary letter: %s', (opening, body) => {
    const e = openingEchoInBody(opening, body);
    expect(e.drop).toBeNull();
    expect(e.body).toBe(body);
  });

  it('ignores a short opening (fewer than five content words)', () => {
    expect(openingEchoInBody('I live in Reno.', 'I live in Reno and rent an apartment near the river. Rent went up again. Please pass the bill.').drop).toBeNull();
  });
});
