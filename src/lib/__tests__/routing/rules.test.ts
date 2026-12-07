import { describe, expect, it } from 'vitest';
import { classifyByRules, namedBodies } from '@/lib/routing/rules';

const r = (issue: string, ask = '') => classifyByRules({ issue, ask });

describe('bill references decide level and chamber', () => {
  it('a state bill goes to the state legislature', () => {
    const c = r('co-pays', 'Please vote yes on SB 214.');
    expect(c).toMatchObject({ rule: 'bill_state', bodies: ['state_legislature'], confidence: 'high' });
  });
  it('an H.R. bill is limited to the House', () => {
    expect(r('student loans', 'Please cosponsor H.R. 2718.')).toMatchObject({ rule: 'bill_federal_house', bodies: ['us_house'] });
  });
  it('an S. bill is limited to the Senate', () => {
    expect(r('kids online safety', 'Please cosponsor S. 1883')).toMatchObject({ rule: 'bill_federal_senate', bodies: ['us_senate'] });
  });
  it('an H.R. and an S. bill together go to Congress', () => {
    expect(r('x', 'support H.R. 22 and S. 40')).toMatchObject({ rule: 'bill_federal', bodies: ['us_congress'] });
  });
  it('a state bill and a federal bill name both', () => {
    expect(r('parity', 'HB 520 must be funded and Congress should pass HR 7153')).toMatchObject({ rule: 'bill_both', bodies: ['state_legislature', 'us_congress'] });
  });
  it('a bill that contradicts a body the person named is left to the model', () => {
    expect(r('Texas SB 4 is unconstitutional and Congress needs to stop it')).toBeNull();
  });
  it('"HR 3 times" is not a bill', () => {
    expect(r('I called HR 3 times about my manager')).toBeNull();
  });
  it('a spelled-out bill number does not decide the level', () => {
    expect(r('IVF', 'Senate Bill 70 in Carson City should pass')).toBeNull();
  });
});

describe('casework decides agency level', () => {
  it('a federal agency case goes to Congress', () => {
    expect(r('my VA disability claim has been pending for 14 months', 'please help me')).toMatchObject({ rule: 'casework_federal', bodies: ['us_congress'] });
  });
  it('a state agency case goes to the state legislature', () => {
    expect(r('my unemployment claim has been stuck for nine weeks', 'please help me')).toMatchObject({ rule: 'casework_state', bodies: ['state_legislature'] });
  });
  it('a policy opinion about an agency is not casework', () => {
    expect(r('Social Security should be protected', 'dont raise the retirement age')).toMatchObject({ rule: 'federal_topic' });
  });
});

describe('federal program named outright (positive evidence)', () => {
  it('fires for a federal program with no state or local words', () => {
    expect(r('tariffs are making everything expensive', 'Make them stop')).toMatchObject({ rule: 'federal_topic', bodies: ['us_congress'], confidence: 'high' });
    expect(r('Medicare does not cover hearing aids')).toMatchObject({ rule: 'federal_topic' });
  });
  it('does not fire when the words also point at a state or local body', () => {
    expect(r('the county jail holds people for ICE')).toBeNull();
    expect(r('Georgia SNAP office has delays', 'the state needs to fix it')).toBeNull();
    expect(r('Social Security checks', 'my city council should do something')).toMatchObject({ bodies: ['city_council'] });
  });
  it('immigration alone is not enough: it goes to the model', () => {
    expect(r('a Texas bill makes local police check immigration status')).toBeNull();
  });
});

describe('explicit body names', () => {
  it.each([
    ['The city council should lower fees', 'city_council'],
    ['Ask the county commission to fund the shelter', 'county_commission'],
    ['The school board is closing our school', 'school_board'],
    ['Tell the legislature to raise the wage', 'state_legislature'],
    ['Congress must act', 'us_congress'],
    ['El concejo municipal debe actuar', 'city_council'],
    ['La junta escolar debe contratar maestros', 'school_board'],
    ['El Congreso debe aprobar la ley', 'us_congress'],
  ])('%s -> %s', (text, body) => {
    expect(r(text)).toMatchObject({ bodies: [body], confidence: 'high' });
  });
  it('"my senator" is a federal senators rule at medium confidence, so it gets a double check', () => {
    expect(r('my senator should hold a town hall')).toMatchObject({ bodies: ['us_senate'], confidence: 'medium' });
  });
  it('"my state senator" is the legislature, not the U.S. Senate', () => {
    expect(r('my state senator should hold a town hall')).toMatchObject({ bodies: ['state_legislature'] });
    expect(namedBodies('my state senator')).toEqual(['state_legislature']);
  });
  it('two different bodies named is left to the model', () => {
    expect(r('the city council and the county commission both ignore us')).toBeNull();
  });
  it('no named body and no bill fires nothing', () => {
    expect(r('the economy is bad')).toBeNull();
    expect(r('')).toBeNull();
  });
});

describe('the rules answer in the language of the person', () => {
  it('spanish reason for a state bill', () => {
    expect(classifyByRules({ issue: 'x', ask: 'AB 164', lang: 'es' })?.reason).toMatch(/legislatura/);
  });
});

describe('named federal programs and agencies', () => {
  const fires = (issue: string, ask = '') => expect(r(issue, ask)).toMatchObject({ rule: 'federal_topic', bodies: ['us_congress'], confidence: 'high' });
  it('fires for programs that exist only at the federal level', () => {
    fires('Children and families', 'Fund Head Start');
    fires('Early Head Start', 'expand it');
    fires('Immigration', 'Reduce the immigration court backlog');
    fires('Immigration', 'More immigration judges at EOIR');
    fires('Immigration', 'ICE detention conditions');
    fires('Border', 'CBP agents need oversight');
    fires('Disaster', 'FEMA aid is too slow');
    fires('Mail', 'The USPS needs more funding');
    fires('College', 'Increase Pell grants');
    fires('Disability', 'Protect SSI and SSDI benefits');
  });
  it('fires for federal-state programs only with a federal word and no state or local word', () => {
    fires('Health care', 'Oppose federal Medicaid funding cuts in the budget bill');
    fires('Food', 'Protect federal SNAP funding');
    fires('Nutrition', 'Fully fund WIC with federal dollars');
    fires('Education', 'Increase federal Title I and IDEA funding');
    fires('Child care', 'Raise federal CCDBG funding');
    fires('Children', 'Reauthorize federal CHIP');
    fires('Families', 'Federal TANF block grant is frozen');
  });
  it('does not fire for a federal-state program without a federal word', () => {
    expect(r('Health care', 'Protect Medicaid')).toBeNull();
    expect(r('Food', 'Protect SNAP benefits')).toBeNull();
    expect(r('Nutrition', 'Expand WIC')).toBeNull();
    expect(r('Education', 'Fund Title I and IDEA')).toBeNull();
  });
  it('does not treat ordinary words as acronyms', () => {
    expect(r('Winter', 'ice on the road is not cleared')).toBeNull();
    expect(r('Schools', 'I have an idea for the federal budget process')).toMatchObject({ rule: 'federal_topic' });
    expect(r('Schools', 'a federal idea about lunches')).toBeNull();
  });
  it('state office casework stays with the state', () => {
    expect(r('the state Medicaid office lost my renewal paperwork', 'please help me')).toMatchObject({ rule: 'casework_state', bodies: ['state_legislature'] });
    expect(r('Health care', 'The state Medicaid office lost my renewal paperwork')).not.toMatchObject({ rule: 'federal_topic' });
  });
  it('a county Head Start center is local: the state or local word keeps it off the rule', () => {
    expect(r('my county Head Start center closed a classroom')).toBeNull();
  });
  it('local police cooperation with ICE is a local policy, not federal on the rule alone', () => {
    expect(r('city police cooperation with ICE')).toBeNull();
    expect(r('Immigration', 'Our city council should stop police cooperation with ICE')).toMatchObject({ bodies: ['city_council'] });
  });
  it('a state program ask is not federal', () => {
    expect(r('Nevada Medicaid', 'The state should expand federal Medicaid dental coverage')).toBeNull();
  });
});
