import { describe, expect, it } from 'vitest';
import { auditMessageQuality, hasBlockingIssue, detectAiCadence, looksLikeMetaCommentary } from '../message-quality';

const GOOD =
  'Dear Senator Smith,\n\nAs your constituent in Reno, I want you to know how the cost of child care has hit my family. We pay more for day care than for our mortgage, and my wife turned down a promotion because the new hours had no care options. This is not a budgeting problem we can solve alone.\n\nI respectfully ask you to support expanding the child care subsidy program this session.\n\nSincerely,\nPat Doe';

describe('auditMessageQuality', () => {
  it('passes a good constituent message clean', () => {
    expect(auditMessageQuality(GOOD, { source: 'user' })).toEqual([]);
  });

  it('blocks directed threats but not policy mentions of violence', () => {
    expect(hasBlockingIssue(auditMessageQuality(GOOD + ' If you ignore this you will regret it.'))).toBe(true);
    expect(hasBlockingIssue(auditMessageQuality('Gun violence kills thousands of Americans every year. ' + GOOD))).toBe(false);
  });

  it('blocks AI leakage and placeholders', () => {
    expect(hasBlockingIssue(auditMessageQuality('As an AI language model I cannot write this.'))).toBe(true);
    expect(hasBlockingIssue(auditMessageQuality(GOOD.replace('Reno', '[CITY]')))).toBe(true);
  });

  it('warns on profanity, vote threats, caps, and exclamation stacking without blocking', () => {
    const noisy = GOOD + ' This is BULLSHIT AND YOU KNOW IT!!!! Fix it or you will lose my vote!';
    const issues = auditMessageQuality(noisy);
    expect(hasBlockingIssue(issues)).toBe(false);
    const codes = issues.map((i) => i.code);
    expect(codes).toContain('profanity');
    expect(codes).toContain('vote_threat');
    expect(codes).toContain('exclamations');
  });

  it('warns on unsourced research claims only for AI drafts', () => {
    const claim = GOOD + ' Decades of research shows this works.';
    expect(auditMessageQuality(claim, { source: 'ai' }).map((i) => i.code)).toContain('unsourced_claim');
    expect(auditMessageQuality(claim, { source: 'user' }).map((i) => i.code)).not.toContain('unsourced_claim');
  });

  it('warns when there is no ask', () => {
    const noAsk = 'Dear Senator Smith,\n\nChild care in this state is broken and my family is living proof of it, week in and week out, and everyone pretends it is fine but it is not fine at all, things keep getting worse for working families like mine across every county and nobody with power seems moved by any of it.\n\nSincerely,\nPat Doe';
    expect(auditMessageQuality(noAsk).map((i) => i.code)).toContain('no_ask');
  });
});

describe('detectUnsupportedIdentityClaims (the fabricated-veteran bug)', () => {
  it('flags "I served this country" when the user only asked for VA hospitals', async () => {
    const { detectUnsupportedIdentityClaims } = await import('../message-quality');
    const draft = "I'm a veteran, and access to VA healthcare is something I feel strongly about. I served this country, and so did thousands of others. When we come home, we deserve care.";
    const claims = detectUnsupportedIdentityClaims(draft, "we need more VA hospitals it's the right thing to do");
    expect(claims).toContain('veteran / military service');
  });

  it('writing ABOUT veterans does not license writing AS one', async () => {
    const { detectUnsupportedIdentityClaims } = await import('../message-quality');
    const claims = detectUnsupportedIdentityClaims('I served this country and earned these benefits.', 'veterans deserve better healthcare access');
    expect(claims).toContain('veteran / military service');
  });

  it('first-person support in the user own words licenses the claim', async () => {
    const { detectUnsupportedIdentityClaims } = await import('../message-quality');
    expect(detectUnsupportedIdentityClaims("I'm a veteran and the drive to the VA is brutal.", 'I served in the Army and now drive 3 hours to the VA')).toEqual([]);
    expect(detectUnsupportedIdentityClaims('As a mom, my kids need this program.', "my daughter's daycare closed last month")).toEqual([]);
  });

  it('flags borrowed parenthood and profession claims', async () => {
    const { detectUnsupportedIdentityClaims } = await import('../message-quality');
    expect(detectUnsupportedIdentityClaims('As a mother, my kids deserve safe schools.', 'schools need more funding')).toContain('parent');
    // Caring about teacher pay does not make the writer a teacher.
    expect(detectUnsupportedIdentityClaims('I teach in this district and my students are struggling.', 'teacher pay is too low here')).toContain('teacher');
    expect(detectUnsupportedIdentityClaims('I teach in this district and my students are struggling.', 'I teach middle school and my pay has been flat for years')).not.toContain('teacher');
    expect(detectUnsupportedIdentityClaims('My patients cannot afford insulin.', 'insulin prices are out of control')).toContain('healthcare worker');
  });

  it('clean issue-based drafts pass', async () => {
    const { detectUnsupportedIdentityClaims } = await import('../message-quality');
    expect(detectUnsupportedIdentityClaims('Veterans in my community drive hours for care they earned. That is not a system working as it should.', 'we need more VA hospitals')).toEqual([]);
  });
});

describe('detectUnsourcedStats / stripUnsourcedStats', () => {
  const SOURCE = 'Talking points: 43 million Americans carry student loan debt. The program costs $1.6 trillion. Support H.R. 1234.';

  it('licenses figures present in the source material', async () => {
    const { detectUnsourcedStats } = await import('../message-quality');
    expect(detectUnsourcedStats('With 43 million Americans in debt, the $1.6 trillion total keeps growing.', SOURCE)).toEqual([]);
  });

  it('flags percentages, dollar amounts, and scaled counts absent from the source', async () => {
    const { detectUnsourcedStats } = await import('../message-quality');
    expect(detectUnsourcedStats('Some 87% of borrowers struggle.', SOURCE)).toEqual(['87%']);
    expect(detectUnsourcedStats('It costs taxpayers $2.3 billion a year.', SOURCE)).toEqual(['$2.3 billion']);
    expect(detectUnsourcedStats('Over 12 million families are affected.', SOURCE)).toEqual(['12 million']);
  });

  it('ignores non-statistic numbers like bill refs and small counts', async () => {
    const { detectUnsourcedStats } = await import('../message-quality');
    expect(detectUnsourcedStats('Please cosponsor H.R. 9999. My three kids and District 12 depend on it.', SOURCE)).toEqual([]);
  });

  it('strips only the offending sentences and keeps the rest', async () => {
    const { stripUnsourcedStats } = await import('../message-quality');
    const draft = 'Student debt is crushing families. Some 87% of borrowers report stress. Please act now.';
    expect(stripUnsourcedStats(draft, SOURCE)).toBe('Student debt is crushing families. Please act now.');
  });

  it('falls back to the original text rather than returning nothing', async () => {
    const { stripUnsourcedStats } = await import('../message-quality');
    const draft = 'Some 87% of borrowers report stress about the $9 trillion problem.';
    expect(stripUnsourcedStats(draft, SOURCE)).toBe(draft);
  });
});

describe('sharesVerbatimRun', () => {
  const TEMPLATE =
    'Please vote yes on AB 410. Nevada youth who age out of foster care at eighteen have no guaranteed housing, and roughly one in four experiences homelessness within two years. AB 410 funds transitional housing vouchers bridging ages eighteen to twenty one.';

  it('flags a draft that pastes a long run from the talking points', async () => {
    const { sharesVerbatimRun } = await import('../message-quality');
    const draft = `I care about this deeply. Nevada youth who age out of foster care at eighteen have no guaranteed housing, and roughly one in four experiences homelessness within two years. That is why I am writing.`;
    expect(sharesVerbatimRun(TEMPLATE, draft)).toBe(true);
  });

  it('passes a draft that weaves the same facts in fresh wording', async () => {
    const { sharesVerbatimRun } = await import('../message-quality');
    const draft = `When a Nevada kid leaves foster care at eighteen, nothing guarantees them a roof. A quarter of them end up homeless within two years. The vouchers in AB 410 would bridge that gap until twenty one, and I am asking for a yes vote.`;
    expect(sharesVerbatimRun(TEMPLATE, draft)).toBe(false);
  });

  it('ignores punctuation and case when matching', async () => {
    const { sharesVerbatimRun } = await import('../message-quality');
    const draft = `NEVADA YOUTH, who age out of foster care at eighteen, have no guaranteed housing; and roughly one in four experiences homelessness within two years!`;
    expect(sharesVerbatimRun(TEMPLATE, draft)).toBe(true);
  });
});

describe('drafting fidelity audit 2026-09-29', () => {
  it('no identity support regex contains a literal escaped pipe (the \\| bug)', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(new URL('../message-quality.ts', import.meta.url), 'utf8');
    const table = src.slice(src.indexOf('const IDENTITY_CLAIMS'), src.indexOf('export function detectUnsupportedIdentityClaims'));
    expect(table).not.toContain('\\|');
  });

  it('licenses true first-person claims the constituent actually wrote', async () => {
    const { detectUnsupportedIdentityClaims } = await import('../message-quality');
    const pairs: Array<[string, string]> = [
      ['I have type 1 diabetes and my insulin costs keep rising.', 'I have type 1 diabetes'],
      ['I was diagnosed last spring.', 'I was diagnosed with lupus in April'],
      ['My prescriptions cost more every month.', 'my prescriptions went up again'],
      ['I am a renter and my landlord raised the rent.', 'I rent my apartment in Reno'],
      ['My rent went up 300 dollars.', 'my rent jumped this year'],
      ['As a mom of three, I worry about the school.', 'as a mom I see it every day'],
      ['My kids ride that bus every day.', 'mis hijos van a esa escuela'],
      ['I served in the Army for six years.', 'I am a veteran'],
    ];
    for (const [draft, user] of pairs) {
      expect(detectUnsupportedIdentityClaims(draft, user), draft).toEqual([]);
    }
  });

  it('flags an invented distance or duration but accepts a spelled-out one the constituent wrote', async () => {
    const { detectUnsourcedStats } = await import('../message-quality');
    expect(detectUnsourcedStats('Our nearest ER is 80 miles away now.', 'the drive is an hour and twenty minutes')).toEqual(['80 miles']);
    expect(detectUnsourcedStats('I have paid for 12 years.', 'I have been paying for twelve years')).toEqual([]);
    expect(detectUnsourcedStats('We waited 47 days.', 'we waited forty-seven days')).toEqual([]);
  });

  it('stripUnsourcedStats keeps paragraph breaks and drops the orphan sentence after a removed one', async () => {
    const { stripUnsourcedStats } = await import('../message-quality');
    const text = 'My daughter needs her aide.\n\nCongress promised to cover 40 percent of the cost. That promise has never been fully kept. Her school is short staffed.\n\nPlease fund it.';
    const out = stripUnsourcedStats(text, 'my daughter has an aide at school');
    expect(out).toBe('My daughter needs her aide.\n\nHer school is short staffed.\n\nPlease fund it.');
  });

  it('openingRepeatsBody catches the same credentials restated in new words', async () => {
    const { openingRepeatsBody } = await import('../message-quality');
    expect(openingRepeatsBody(
      'I am a renter in Reno and I work nights at the hospital.',
      'I have rented the same two-bedroom apartment in Reno while working nights at the hospital. Rent is up.'
    )).toBe(true);
    expect(openingRepeatsBody(
      'I am a renter in Reno.',
      'Rents across the state have climbed faster than wages. My lease renews in March.'
    )).toBe(false);
  });

  it('askContradictsStance only trips on explicit direction verbs', async () => {
    const { askContradictsStance } = await import('../message-quality');
    expect(askContradictsStance('Please support the bill and vote yes.', 'oppose')).toBe(true);
    expect(askContradictsStance('Please oppose this increase.', 'support')).toBe(true);
    expect(askContradictsStance('Please protect Head Start funding in the budget.', 'oppose')).toBe(false);
    expect(askContradictsStance('Please cosponsor H.R. 4821.', 'support')).toBe(false);
    expect(askContradictsStance('Please vote no.', null)).toBe(false);
  });

  it('detectAiCadence and looksLikeRefusal', async () => {
    const { detectAiCadence, looksLikeRefusal } = await import('../message-quality');
    expect(detectAiCadence('This is not an abstract policy problem for me.')).toHaveLength(1);
    expect(detectAiCadence('Four months is not a wait time, it is a barrier.')).toHaveLength(1);
    expect(detectAiCadence('I waited four months for an appointment. That is too long.')).toEqual([]);
    // Shapes the 2026-10-23 harness run shipped while the detector returned 0.
    expect(detectAiCadence('Not a quick errand, not a short inconvenience, but a 50-mile drive both times.')).toHaveLength(1);
    expect(detectAiCadence('That is not a theory. It is the plain reality of how hunger works.')).toHaveLength(1);
    expect(detectAiCadence('That kind of disruption does not just hurt a business, it leaves skilled workers without paychecks.')).toHaveLength(1);
    expect(detectAiCadence('No para un lujo, no para algo extra, sino para mantener a mi hijo en la guardería.')).toHaveLength(1);
    expect(detectAiCadence('No es un número abstracto. Es la cifra que aparece en mi mente.')).toHaveLength(1);
    expect(detectAiCadence('Dejar pasar esa oportunidad no fue una decisión, fue la única salida que tenía.')).toHaveLength(1);
    // Plain sentences that must stay clean.
    expect(detectAiCadence('I do not have a car, so the bus takes 55 minutes.')).toEqual([]);
    expect(detectAiCadence('No tengo carro. El autobús tarda 55 minutos.')).toEqual([]);
    expect(detectAiCadence('She does not just teach, she also runs the after-school club on Fridays.')).toEqual([]);
    expect(looksLikeRefusal("I need to pause here. The constituent's own words say they support the cut.")).toBe(true);
    expect(looksLikeRefusal('{"body": "Head Start gave my son a start."}')).toBe(false);
  });
});

describe('detectAiCadence: the shapes that reached three offices (2026-12-02)', () => {
  // A real student-loan letter went to Amodei, Rosen and Cortez Masto with
  // two textbook tells in it, and the detector returned nothing. The draft
  // had been through the retry in generate-core-message, which does send a
  // cadence hit back for a rewrite — it just had nothing to report.
  const SHIPPED =
    'This is not a niche problem for low earners. It reaches into middle-income ' +
    'households and squeezes them just as hard. The case for full forgiveness is ' +
    'a case for restoring the basic promise that an education leads forward.';

  it('catches both tells in the letter that shipped', () => {
    const hits = detectAiCadence(SHIPPED);
    expect(hits.some((h) => /is not a niche problem/i.test(h))).toBe(true);
    expect(hits.some((h) => /case for full forgiveness is a case for/i.test(h))).toBe(true);
  });

  // The setup/resolve rule used to require a copula after the break, so the
  // model only had to reach for a verb to walk straight past it.
  it.each([
    'This is not a niche problem. It reaches into middle-income households.',
    'That is not a theory. It is the plain reality.',
    'These are not fringe demands, they reflect what families already pay.',
    'Child care is not a luxury, it is the thing that lets a parent work.',
  ])('catches the setup and resolve: %s', (text) => {
    expect(detectAiCadence(text).length).toBeGreaterThan(0);
  });

  it.each([
    'The case for forgiveness is a case for restoring a basic promise.',
    'The fight for clean water is the fight for a childhood without lead.',
    'The question for this committee is the question for every family.',
  ])('catches the mirror close: %s', (text) => {
    expect(detectAiCadence(text).length).toBeGreaterThan(0);
  });

  it('catches "about more than X. It is about Y"', () => {
    expect(
      detectAiCadence('This is about more than money. It is about whether work still pays.').length,
    ).toBeGreaterThan(0);
  });

  // Validated against 1000 real message bodies from production: the three new
  // rules produced 4 hits in total, and every one was a genuine tell. Plain
  // negation and ordinary sentences have to stay clean or the retry burns an
  // attempt on drafts that were fine.
  it.each([
    'I am not asking for special treatment. My family needs a hearing scheduled.',
    'The bill is not perfect. I still want you to vote for it.',
    'Rent went up again this year and my paycheck did not.',
    'Please cosponsor the bill. It would help families like mine.',
    'I do not have insurance and the clinic is forty miles away.',
    'The case for this bill is strong and I hope you will support it.',
  ])('leaves ordinary prose alone: %s', (text) => {
    expect(detectAiCadence(text)).toEqual([]);
  });
});

describe('elaboration boundary (letters may connect and explain, not invent specifics)', () => {
  it('flags a headcount or duration nobody gave and passes the connecting sentences', async () => {
    const { detectUnsourcedStats } = await import('../message-quality');
    const said = 'my father works at the department of corrections. they need new vehicles to be safe. Cars are good';
    expect(detectUnsourcedStats('The current situation puts staff at risk when the equipment they depend on is not up to the job.', said)).toEqual([]);
    expect(detectUnsourcedStats('AB1 addresses that directly by revising the vehicle provisions for the department.', `${said} AB1`)).toEqual([]);
    expect(detectUnsourcedStats('Last year 40 officers were injured.', said)).toHaveLength(1);
    expect(detectUnsourcedStats('My father has worked there for 20 years.', said)).toHaveLength(1);
    expect(detectUnsourcedStats('My father has worked there for 20 years.', `${said} he has worked there twenty years`)).toEqual([]);
  });
});

describe('the model describing the letter instead of writing it', () => {
  it('is meta commentary', () => {
    expect(looksLikeMetaCommentary('All four of the points that follow connect to nothing I said myself, but they belong in this letter.')).toBe(true);
    expect(looksLikeMetaCommentary('Nevada has lost 31 independent pharmacies since 2019.')).toBe(false);
  });
});
