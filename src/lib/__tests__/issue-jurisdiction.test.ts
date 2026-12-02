import { describe, it, expect } from 'vitest';
import { getJurisdiction, hasJurisdictionRule, matchLabelForLevel, chooseRecipientLevels, type GovLevel } from '../issue-jurisdiction';

/** Which levels get auto-selected (best/also) for a given issue text. */
function routedLevels(text: string): GovLevel[] {
  const g = getJurisdiction(text);
  return (['federal', 'state', 'local'] as GovLevel[]).filter(
    (l) => matchLabelForLevel(g, l) !== 'low'
  );
}

describe('federal agencies, programs, and rulemaking route to Congress (audit 2026-09-28)', () => {
  it('an HHS proposed rule on Head Start is federal only', () => {
    expect(routedLevels('Urge HHS to rescind the proposed rule on the Head Start Program Performance Standards')).toEqual(['federal']);
  });
  it('a story detail about school buses cannot redirect a federal ask to the state DOT', () => {
    expect(
      chooseRecipientLevels({
        issue: 'Families',
        issueCategory: 'Families',
        ask: 'Urge HHS to rescind the proposed rule that would rescind the Head Start Program Performance Standards (Docket ACF-2026-0595)',
        personalWhy: 'The standards on group sizes, ratios, background checks and transportation safety are why parents trust Head Start.',
      }),
    ).toEqual(['federal']);
  });
  it('the story still decides when the ask alone matches nothing', () => {
    expect(chooseRecipientLevels({ issue: 'Families', ask: 'Please help', personalWhy: 'The state legislature must fix child support enforcement.' })).toEqual(['state']);
  });
  it('a bare "Doe" surname never trips an agency acronym', () => {
    expect(routedLevels('Jane Doe wants better child care options')).not.toEqual(['federal']);
  });
});

describe('issue jurisdiction routing (auto-selection is load-bearing now)', () => {
  it('Social Security never routes to state or local', () => {
    expect(routedLevels('my social security check is late')).toEqual(['federal']);
    expect(routedLevels('SSDI backlog')).toEqual(['federal']);
  });

  it('purely local services never reach federal officials', () => {
    const g = getJurisdiction('trash pickup keeps getting missed on my street');
    expect(matchLabelForLevel(g, 'federal')).toBe('low');
    expect(matchLabelForLevel(g, 'local')).toBe('best');
  });

  it('drug costs route as healthcare, not policing (merge beats rule order)', () => {
    const g = getJurisdiction('prescription drug costs are out of control');
    expect(matchLabelForLevel(g, 'federal')).toBe('best');
    expect(matchLabelForLevel(g, 'state')).toBe('best');
  });

  it('property tax is state/local, not federal', () => {
    const g = getJurisdiction('property tax assessment doubled');
    expect(matchLabelForLevel(g, 'local')).toBe('best');
  });

  it('family law is state-only', () => {
    expect(routedLevels('child support enforcement')).toEqual(['state']);
  });

  it('DMV and licensing are state-only', () => {
    expect(routedLevels("waited five hours at the DMV for my driver's license")).toEqual(['state']);
  });

  it('foreign policy is federal-only', () => {
    expect(routedLevels('military aid to Ukraine')).toEqual(['federal']);
  });

  it('school shooting merges education and gun jurisdiction', () => {
    const g = getJurisdiction('school shooting prevention');
    expect(matchLabelForLevel(g, 'state')).toBe('best');
    expect(matchLabelForLevel(g, 'federal')).toBe('also');
  });

  it('taxi does not trigger the tax rule', () => {
    // Unknown issue -> safe default: federal + state, never local.
    expect(routedLevels('taxi medallion rules')).toEqual(['federal', 'state']);
  });

  it('unknown issues default to federal + state, excluding local', () => {
    const g = getJurisdiction('something completely unclassifiable xyzzy');
    expect(matchLabelForLevel(g, 'local')).toBe('low');
  });
});

describe('AI jurisdiction guardrails', () => {
  it('rules stay authoritative: known issues report a rule hit', async () => {
    const { hasJurisdictionRule } = await import('../issue-jurisdiction');
    expect(hasJurisdictionRule('social security delays')).toBe(true);
    expect(hasJurisdictionRule('a totally novel grievance xyzzy')).toBe(false);
  });

  it('sanitizes AI weights: clamps values, rejects garbage and all-zeros', async () => {
    const { sanitizeAiJurisdiction } = await import('../issue-jurisdiction');
    expect(sanitizeAiJurisdiction({ federal: 5, state: '1', local: -3 })?.weights).toEqual({ federal: 2, state: 1, local: 0 });
    expect(sanitizeAiJurisdiction({ federal: 0, state: 0, local: 0 })).toBeNull();
    expect(sanitizeAiJurisdiction('nonsense')).toBeNull();
    expect(sanitizeAiJurisdiction(null)).toBeNull();
  });
});

describe('federal-only health programs', () => {
  it('ACA and Medicare never route to state legislators', async () => {
    const { getJurisdiction } = await import('../issue-jurisdiction');
    expect(getJurisdiction('protect ACA subsidies').weights).toEqual({ federal: 2, state: 0, local: 0 });
    expect(getJurisdiction('Obamacare premium costs').weights).toEqual({ federal: 2, state: 0, local: 0 });
    expect(getJurisdiction('Medicare drug coverage').weights.state).toBe(0);
  });

  it('Medicaid and insurance regulation stay shared with states', async () => {
    const { getJurisdiction } = await import('../issue-jurisdiction');
    expect(getJurisdiction('expand Medicaid in our state').weights).toEqual({ federal: 2, state: 2, local: 0 });
    // Mixed mention: max-merge keeps both levels in play.
    expect(getJurisdiction('Medicare and Medicaid cuts').weights).toEqual({ federal: 2, state: 2, local: 0 });
  });

  it('ACA health insurance phrasing keeps federal primary', async () => {
    const { getJurisdiction } = await import('../issue-jurisdiction');
    const w = getJurisdiction('ACA health insurance subsidies expiring').weights;
    expect(w.federal).toBe(2);
  });
});

describe('every selectable issue routes through a hand-audited rule', () => {
  it('no curated issue falls to the default guidance', async () => {
    const { hasJurisdictionRule } = await import('../issue-jurisdiction');
    const { POPULAR_TOPICS } = await import('../popular-topics');
    const misses: string[] = [];
    for (const topic of POPULAR_TOPICS) {
      for (const sub of topic.subtopics) {
        if (!hasJurisdictionRule(`${sub.label} ${sub.category}`)) misses.push(`${sub.label} [${sub.category}]`);
      }
    }
    expect(misses).toEqual([]);
  });

  it('audit regressions stay fixed', async () => {
    const { getJurisdiction } = await import('../issue-jurisdiction');
    // "Separation" contains "epa" — must not hit the climate rule.
    expect(getJurisdiction('Family Separation Immigration').weights).toEqual({ federal: 2, state: 1, local: 0 });
    // Bare "spending" pulled defense toward state legislators.
    expect(getJurisdiction('Defense Spending Armed Forces and National Security').weights).toEqual({ federal: 2, state: 0, local: 0 });
    // The category word "Taxation" must not give property tax federal weight.
    expect(getJurisdiction('Property Tax Taxation').weights).toEqual({ federal: 0, state: 2, local: 2 });
    // Countries missing from the foreign-policy list fell to the default.
    expect(getJurisdiction('Iran International Affairs').weights).toEqual({ federal: 2, state: 0, local: 0 });
    expect(getJurisdiction('global warming').weights.state).toBe(2);
  });

  it('death penalty in general goes to the state legislature, never local (10-13)', () => {
    for (const text of ['Bring back the death penalty', 'end capital punishment', 'Death Penalty Crime & Justice Abolish the death penalty in Nevada']) {
      expect(hasJurisdictionRule(text), text).toBe(true);
      expect(getJurisdiction(text).weights, text).toEqual({ federal: 1, state: 2, local: 0 });
      expect(chooseRecipientLevels({ issue: text }), text).toEqual(['state']);
    }
  });
  it('federal executions (televised, Bureau of Prisons) go to Congress alone (10-13)', () => {
    for (const text of ['Oppose any effort to televise executions', 'Death Penalty Crime & Justice Oppose any effort to televise executions', 'Stop the federal death penalty']) {
      expect(getJurisdiction(text).weights, text).toEqual({ federal: 2, state: 0, local: 0 });
      expect(chooseRecipientLevels({ issue: text }), text).toEqual(['federal']);
    }
  });
});

/**
 * Naming your local government should point the picker at local government,
 * whatever your state calls it. Before this, a village board scored zero on
 * local and the picker recommended Congress instead.
 */
describe('local government by its many names', () => {
  const named = [
    'The village board voted to demolish the old mill downtown.',
    'The village trustees approved the demolition permit.',
    'Our town board is tearing down a historic building.',
    'The borough council approved a demolition permit.',
    'The township trustees signed off on the demolition.',
    'The select board voted to tear down the library.',
  ];

  for (const text of named) {
    it(`points at local: "${text.slice(0, 40)}..."`, () => {
      const g = getJurisdiction(text);
      expect(g.weights.local).toBe(2);
      expect(g.weights.federal).toBe(0);
    });
  }
});


describe('federal student aid is Congress alone (Jared, 2026-12-02)', () => {
  // Reported from a real send: the interview collected a student loan
  // forgiveness ask and then offered to email his state legislators too.
  // One rule covered loans and tuition together at equal weight, so the
  // state why-line that came back was "States fund public universities and
  // set in-state tuition policy" — true of tuition, irrelevant to a federal
  // loan.
  it('the reported case routes federal only', () => {
    expect(
      chooseRecipientLevels({
        issue: 'Full student loan forgiveness for all borrowers, undergraduate and graduate',
        issueCategory: 'Education',
        ask: 'Support and vote for full student loan forgiveness for all borrowers',
        personalWhy: 'I make a good income but work side hustles to afford holiday travel.',
      }),
    ).toEqual(['federal']);
  });

  it.each([
    'student loan forgiveness',
    'student debt',
    'pell grant',
    'FAFSA',
    'income-driven repayment',
    'PSLF public service loan forgiveness',
  ])('%s is federal only', (text) => {
    expect(routedLevels(text)).toEqual(['federal']);
  });

  it('the category word Education alone cannot add state back to a loan ask', () => {
    expect(routedLevels('Education student loan forgiveness')).toEqual(['federal']);
  });

  // The veto is deliberately blunt: a mixed ask errs toward the level that
  // actually votes on forgiveness.
  it('a mixed loans-and-tuition ask stays federal', () => {
    expect(routedLevels('student loans and in-state tuition')).toEqual(['federal']);
  });

  // Tuition and public universities are still genuinely shared. These assert
  // on the recipient list (weight 2), not routedLevels, which also counts the
  // weight-1 "shares authority" levels that are context, not a mailing list.
  it.each([
    'in-state tuition at public universities',
    'college affordability',
    'higher education funding',
  ])('%s still reaches both levels', (text) => {
    expect(chooseRecipientLevels({ issue: text })).toEqual(['federal', 'state']);
  });

  it('K-12 is untouched', () => {
    expect(chooseRecipientLevels({ issue: 'k-12 school board curriculum' })).toEqual(['state', 'local']);
  });
});

describe('a residential street is the city\'s (eval-interview, 2026-12-02)', () => {
  // Found by running personas through the real interview: "the roads in my
  // neighborhood are falling apart" offered to write the state legislature.
  // One infrastructure rule covered highways and residential blocks at equal
  // weight, the same shape as the student loan rule above.
  it.each([
    'the roads in my neighborhood are falling apart',
    'potholes on my street have damaged my car',
    'the city should fix the potholes on my block',
    'the sidewalk outside my house is cracked',
    'the streetlight on my corner is out',
    'trash pickup keeps getting missed',
  ])('%s routes local only', (text) => {
    expect(chooseRecipientLevels({ issue: text })).toEqual(['local']);
  });

  // DEFAULT_GUIDANCE is { federal: 1, state: 1, local: 0 }, so anything that
  // matched no rule could never reach a city. "repave my street" matched
  // nothing and went to Congress and the legislature instead.
  it('repave my street reaches the city, not Congress', () => {
    expect(chooseRecipientLevels({ issue: 'repave my street' })).toEqual(['local']);
  });

  // The veto is scoped to phrasing that can only mean a municipal street, so
  // real state and federal transportation work still reaches them.
  it('a state highway interchange still reaches past the city', () => {
    expect(chooseRecipientLevels({ issue: 'the I-80 interchange needs rebuilding' })).not.toEqual(['local']);
  });
  it('public transit funding still reaches the state', () => {
    expect(chooseRecipientLevels({ issue: 'we need more funding for public transit' })).toContain('state');
  });
});
