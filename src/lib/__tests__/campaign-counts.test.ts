import { describe, it, expect } from 'vitest';
import {
  buildCountsIndex,
  classifyMessage,
  countableRows,
  participationRows,
  distinctPeople,
  getCountsIndex,
  getInitiativeCounts,
  isMessageRow,
  isMessageSent,
  signatureRows,
  storyRows,
  lettersBreakdownLine,
  summarizeRows,
  type MessageRow,
} from '../campaign-counts';
import { filterByPeriod } from '../report-period';
import { NOT_SENT_STATUSES, OPERATOR_EMAILS, TEST_NAMES } from '../trends-filters';

/**
 * The owner-approved definitions, one test each.
 *
 *   Letters sent  = delivered or being delivered by us (CWC / webform, including
 *                   queued, held, in flight) + opened in the person's own email app.
 *   Not letters   = calls, copied text, opened office forms (own line).
 *   Counted nowhere = drafts, failed, refused, blocked, skipped.
 *   Test sends    = left out, by the rules the public trends page uses.
 *   People        = distinct people with a letter, call, copy or form open.
 */

let n = 0;
/** One row. Each call is a different person unless an email is given. */
function row(status: string | null, extra: Partial<MessageRow> = {}): MessageRow {
  n += 1;
  return {
    campaign_id: 'p',
    advocate_name: `Person ${n}`,
    advocate_email: null,
    advocate_city: 'Reno',
    advocate_state: 'NV',
    delivery_status: status,
    delivery_method: 'email',
    legislator_id: 'L1',
    legislator_name: 'Sen. One',
    legislator_party: 'Democratic',
    legislator_level: 'federal',
    legislator_chamber: 'senate',
    message_intent: null,
    created_at: '2026-11-01T00:00:00Z',
    ...extra,
  };
}

const summarize = (rows: MessageRow[], links = [{ id: 'p', slug: 'real' }]) =>
  summarizeRows(countableRows(rows, links));

describe('which bucket a row is in', () => {
  const cases: Array<[string, ReturnType<typeof classifyMessage>]> = [
    ['cwc_delivered', 'delivered'],
    ['webform_delivered', 'delivered'],
    ['cwc_submitted', 'in_flight'],
    ['webform_submitted', 'in_flight'],
    ['cwc_queued', 'in_flight'],
    ['webform_queued', 'in_flight'],
    ['cwc_held', 'in_flight'],
    ['webform_held', 'in_flight'],
    ['pending_review', 'in_flight'],
    ['email_opened', 'own_email'],
    ['opened', 'own_email'],
    ['sent', 'own_email'],
    ['called', 'call'],
    ['email_copied', 'copy_or_form'],
    ['copied', 'copy_or_form'],
    ['form_opened', 'copy_or_form'],
    ['website_opened', 'copy_or_form'],
    ['cwc_failed', 'failed'],
    ['cwc_refused', 'failed'],
    ['cwc_blocked', 'failed'],
    ['cwc_skipped', 'failed'],
    ['webform_failed', 'failed'],
    ['webform_blocked', 'failed'],
    ['webform_skipped', 'failed'],
    ['drafted', null],
    ['initiated', null],
    ['something_new', null],
  ];
  it.each(cases)('%s is %s', (status, bucket) => {
    expect(classifyMessage(status)).toBe(bucket);
  });

  it('reads a row with no status from its method', () => {
    expect(classifyMessage(null, 'email')).toBe('own_email');
    expect(classifyMessage('', 'phone')).toBe('call');
    expect(classifyMessage(null, 'cwc')).toBeNull();
    expect(classifyMessage(null, null)).toBeNull();
  });

  it('keeps every not-sent status the public page excludes out of the letters', () => {
    for (const st of NOT_SENT_STATUSES) expect(isMessageSent(st)).toBe(false);
  });

  it('only delivered, in flight and own email are letters', () => {
    for (const st of ['cwc_delivered', 'webform_submitted', 'cwc_held', 'email_opened', 'sent']) expect(isMessageSent(st)).toBe(true);
    for (const st of ['called', 'email_copied', 'form_opened', 'website_opened', 'drafted', 'initiated', 'cwc_failed']) expect(isMessageSent(st)).toBe(false);
  });
});

describe('Letters sent', () => {
  it('does not count drafts or abandoned starts anywhere', () => {
    const s = summarize([row('drafted'), row('initiated'), row('email_opened')]);
    expect(s.messages).toBe(1);
    expect(s.participants).toBe(1);
    expect(s.notDelivered + s.calls + s.copiedOrFormOpened).toBe(0);
  });

  it('does not count failed, refused, blocked or skipped as letters, but names them', () => {
    const s = summarize([row('cwc_failed'), row('cwc_refused'), row('webform_blocked'), row('webform_skipped'), row('cwc_delivered')]);
    expect(s.messages).toBe(1);
    expect(s.notDelivered).toBe(4);
  });

  it('does not make a person of someone whose only row failed', () => {
    const s = summarize([row('cwc_refused')]);
    expect(s.participants).toBe(0);
  });

  it('counts letters in flight: submitted, queued, held and in review', () => {
    const s = summarize([row('cwc_submitted'), row('webform_submitted'), row('cwc_queued'), row('cwc_held'), row('pending_review')]);
    expect(s.messages).toBe(5);
    expect(s.inFlight).toBe(5);
  });

  it('counts a phone call on its own line, not as a letter', () => {
    const s = summarize([row('called', { delivery_method: 'phone' }), row('email_opened')]);
    expect(s.messages).toBe(1);
    expect(s.calls).toBe(1);
  });

  it('counts copied text and opened office forms on their own line, not as letters', () => {
    const s = summarize([row('email_copied'), row('copied'), row('form_opened'), row('website_opened'), row('email_opened')]);
    expect(s.messages).toBe(1);
    expect(s.copiedOrFormOpened).toBe(4);
  });

  it('delivered + in flight + own email add up to the headline, always', () => {
    const rows = [
      row('cwc_delivered'), row('webform_delivered'), row('cwc_submitted'), row('cwc_held'),
      row('email_opened'), row('sent'), row('opened'),
      row('called'), row('email_copied'), row('form_opened'),
      row('drafted'), row('initiated'), row('cwc_failed'), row('cwc_refused'), row('bogus'),
    ];
    const s = summarize(rows);
    expect(s.delivered + s.inFlight + s.selfSent).toBe(s.messages);
    expect(s.messages).toBe(7);
    expect(s.deliveryMethods.reduce((t, d) => t + d.count, 0)).toBe(s.messages);
  });
});

describe('operator and test sends', () => {
  it('leaves out our own addresses, test names, blank-name backfill rows and malformed addresses', () => {
    const rows = [
      ...OPERATOR_EMAILS.map((e) => row('email_opened', { advocate_email: e.toUpperCase() })),
      ...TEST_NAMES.map((name) => row('email_opened', { advocate_name: name })),
      row('email_opened', { advocate_name: '' }),
      row('email_opened', { advocate_email: 'not-an-address' }),
      row('email_opened', { advocate_email: 'real@person.org' }),
    ];
    const s = summarize(rows);
    expect(s.messages).toBe(1);
    expect(s.participants).toBe(1);
  });

  it('applies to calls, copies and failed rows too', () => {
    const s = summarize([
      row('called', { advocate_email: OPERATOR_EMAILS[0] }),
      row('email_copied', { advocate_name: 'Canary' }),
      row('cwc_failed', { advocate_email: OPERATOR_EMAILS[1] }),
    ]);
    expect(s.calls + s.copiedOrFormOpened + s.notDelivered).toBe(0);
  });

  it('keeps an anonymous send, which has no address, as a real send', () => {
    expect(summarize([row('email_opened', { advocate_email: null })]).messages).toBe(1);
  });

  it('leaves demo campaigns showing the numbers they were seeded with', () => {
    const rows = [
      row('sent', { campaign_id: 'demo1', advocate_name: 'Jane doe' }),
      row('sent', { campaign_id: 'demo1', advocate_email: OPERATOR_EMAILS[0] }),
      row('sent', { campaign_id: 'real1', advocate_name: 'Jane doe' }),
    ];
    const s = summarize(rows, [{ id: 'demo1', slug: 'demo-nv-children' }, { id: 'real1', slug: 'real-one' }]);
    expect(s.messages).toBe(2);
  });
});

describe('People who took part', () => {
  it('counts a person with a call, a copy or a form open, not only a letter', () => {
    const s = summarize([row('called'), row('email_copied'), row('form_opened'), row('email_opened')]);
    expect(s.participants).toBe(4);
    expect(s.messages).toBe(1);
  });

  it('counts a person once however many rows they have', () => {
    const s = summarize([
      row('cwc_delivered', { advocate_email: 'A@x.org' }),
      row('cwc_delivered', { advocate_email: ' a@x.org ' }),
      row('email_copied', { advocate_email: 'a@x.org' }),
    ]);
    expect(s.participants).toBe(1);
    expect(s.messages).toBe(2);
  });

  it('tells apart two people with no address by name and place', () => {
    const s = summarize([
      row('email_opened', { advocate_name: 'Ann Lee', advocate_city: 'Reno' }),
      row('email_opened', { advocate_name: 'ann lee', advocate_city: 'Reno' }),
      row('email_opened', { advocate_name: 'Ann Lee', advocate_city: 'Sparks' }),
    ]);
    expect(s.participants).toBe(2);
  });
});

describe('the breakdowns come from the same rows', () => {
  const rows = [
    row('cwc_delivered', { legislator_id: 'S1', legislator_name: 'Sen. A', legislator_party: 'Democratic' }),
    row('cwc_delivered', { legislator_id: 'S1', legislator_name: 'Sen. A', legislator_party: 'Democratic' }),
    row('email_opened', { legislator_id: 'S2', legislator_name: 'Sen. B', legislator_party: 'Republican', advocate_state: 'CA', advocate_city: 'Fresno' }),
    row('webform_submitted', { legislator_id: 'M1', legislator_name: 'Mayor C', legislator_party: 'Independent', legislator_level: 'local', legislator_chamber: null }),
    // None of these is a letter to anyone:
    row('called', { legislator_id: 'X1', legislator_name: 'Rep. Called', legislator_party: 'Republican' }),
    row('email_copied', { legislator_id: 'X2', legislator_name: 'Rep. Copied', legislator_party: 'Republican' }),
    row('cwc_refused', { legislator_id: 'X3', legislator_name: 'Rep. Refused', legislator_party: 'Republican' }),
    row('drafted', { legislator_id: 'X4', legislator_name: 'Rep. Drafted', legislator_party: 'Republican' }),
  ];
  const s = summarize(rows);

  it('officials written to are those with a letter', () => {
    expect(s.officials).toBe(3);
    expect(s.topOfficials.map((o) => o.name)).toEqual(['Sen. A', 'Mayor C', 'Sen. B']);
    expect(s.topOfficials[0].letters).toBe(2);
    expect(s.officialLevels).toEqual({ federal: 2, state: 0, local: 1 });
    expect(s.officialLevels.federal + s.officialLevels.state + s.officialLevels.local).toBe(s.officials);
  });

  it('has no cap on the officials count', () => {
    const many = Array.from({ length: 40 }, (_, i) => row('email_opened', { legislator_id: `L${i}`, legislator_name: `Official ${i}` }));
    expect(summarize(many).officials).toBe(40);
    expect(summarize(many).topOfficials).toHaveLength(40);
  });

  it('keeps two officials with the same name apart when their ids differ', () => {
    const s2 = summarize([row('email_opened', { legislator_id: 'A', legislator_name: 'Pat Kim' }), row('email_opened', { legislator_id: 'B', legislator_name: 'Pat Kim' })]);
    expect(s2.officials).toBe(2);
  });

  it('party counts letters only and add up', () => {
    expect(s.parties).toEqual({ democratic: 2, republican: 1, other: 1 });
    expect(s.parties.democratic + s.parties.republican + s.parties.other).toBe(s.messages);
  });

  it('states and cities are people who took part, from counted rows only', () => {
    // A call and a copy are people who took part. A failed or draft row is not.
    expect(s.states).toEqual([{ state: 'NV', people: 5 }, { state: 'CA', people: 1 }]);
    expect(s.participants).toBe(6);
    expect(s.states.reduce((t, x) => t + x.people, 0)).toBe(s.participants);
  });
});

describe('the line under Letters sent', () => {
  it('has parts that add up to the headline and names what is not a letter', () => {
    const s = summarize([
      row('cwc_delivered'), row('cwc_delivered'), row('cwc_submitted'), row('email_opened'),
      row('called'), row('called'), row('email_copied'), row('cwc_failed'),
    ]);
    expect(lettersBreakdownLine(s)).toBe(
      "2 delivered by My Democracy · 1 being delivered · 1 opened in the person's own email app. Calls: 2. Text copied or office form opened: 1. 1 failed and is not counted.",
    );
    expect(s.delivered + s.inFlight + s.selfSent).toBe(s.messages);
  });

  it('says nothing when there is nothing to say', () => {
    expect(lettersBreakdownLine(summarize([]))).toBeUndefined();
  });

  it('has no dash and no hedge', () => {
    const line = lettersBreakdownLine(summarize([row('email_opened'), row('called'), row('cwc_failed')])) ?? '';
    expect(line).not.toMatch(/[–—]/);
    expect(line).not.toMatch(/cannot confirm|may have/i);
  });
});

describe('buildCountsIndex', () => {
  const campaigns = [
    { id: 'p', slug: 'bill' },
    { id: 'c1', slug: 'step-1', parent_campaign_id: 'p' },
    { id: 'c2', slug: 'step-2', parent_campaign_id: 'p' },
    { id: 'q', slug: 'other' },
  ];
  const rows: MessageRow[] = [
    row('email_opened', { campaign_id: 'c1', advocate_email: 'a@x.org' }),
    row('cwc_failed', { campaign_id: 'c1', advocate_email: 'z@x.org' }),
    row('email_opened', { campaign_id: 'c2', advocate_email: 'a@x.org' }),
    row('called', { campaign_id: 'c2', advocate_email: 'b@x.org' }),
    row('drafted', { campaign_id: 'q', advocate_email: 'a@x.org' }),
  ];
  const index = buildCountsIndex(campaigns, rows);

  it('rolls steps up into the parent, counting a person who took part in two steps once', () => {
    expect(index.initiative('p').participants).toBe(2);
    expect(index.initiative('p').messages).toBe(2);
  });

  it('keeps a step on its own line, so the step rows add up to more people than the whole', () => {
    expect(index.own('c1').participants).toBe(1);
    expect(index.own('c2').participants).toBe(2);
    expect(index.own('p').participants).toBe(0);
    expect(index.own('c1').participants + index.own('c2').participants).toBeGreaterThan(index.initiative('p').participants);
  });

  it('counts a person once across the whole portfolio', () => {
    expect(index.portfolio.participants).toBe(2);
    expect(index.portfolio.messages).toBe(2);
  });
});

describe('distinctPeople', () => {
  it('counts a person once however many times they came back', () => {
    expect(distinctPeople(['a@x.org', 'A@x.org ', 'b@x.org'])).toBe(2);
  });
  it('counts each row with no email once', () => {
    expect(distinctPeople(['a@x.org', null, '', undefined])).toBe(4);
  });
});

/** A database that pages like PostgREST: never more than 1,000 rows at a time. */
function pagingDb(messages: MessageRow[], campaigns: Array<{ id: string; slug: string; parent_campaign_id: string | null }> = []) {
  let reads = 0;
  const db = {
    reads: () => reads,
    from(table: string) {
      if (table === 'campaigns') {
        return { select: () => ({ or: () => Promise.resolve({ data: campaigns, error: null }) }) };
      }
      const chain = {
        in: () => chain,
        eq: () => chain,
        is: () => chain,
        order: () => chain,
        range(from: number, to: number) {
          reads += 1;
          if (table !== 'messages') return Promise.resolve({ data: [], error: null });
          const cap = Math.min(to, from + 999);
          return Promise.resolve({ data: messages.slice(from, cap + 1), error: null });
        },
      };
      return { select: () => chain };
    },
  };
  return db as never;
}

describe('rows past the 1,000-row page', () => {
  const many = Array.from({ length: 2500 }, () => row('email_opened'));

  it('getCountsIndex reads every page', async () => {
    const db = pagingDb(many);
    const index = await getCountsIndex(db, [{ id: 'p', slug: 'real' }]);
    expect(index?.initiative('p').messages).toBe(2500);
    expect(index?.initiative('p').participants).toBe(2500);
  });

  it('getInitiativeCounts reads every page', async () => {
    const db = pagingDb(many, [{ id: 'p', slug: 'real', parent_campaign_id: null }]);
    const c = await getInitiativeCounts(db, 'p');
    expect(c.messages).toBe(2500);
  });

  it('getCountsIndex is null, not a partial count, when a page fails', async () => {
    const db = {
      from: () => ({ select: () => ({ in: () => ({ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: 'x' } }) }) }) }) }),
    } as never;
    expect(await getCountsIndex(db, [{ id: 'p' }])).toBeNull();
  });
});

describe('getInitiativeCounts', () => {
  it('throws, rather than returning zero, when a read fails', async () => {
    const broken = { from: () => { throw new Error('db down'); } } as never;
    await expect(getInitiativeCounts(broken, 'x')).rejects.toThrow();
  });
});

describe('recorded participations make people, never letters', () => {
  const links = [{ id: 'p', slug: 'real' }, { id: 'c1', slug: 'step', parent_campaign_id: 'p' }];
  const act = (email: string | null, extra: Record<string, unknown> = {}) => ({
    id: `a${Math.random()}`,
    campaign_id: 'p',
    participant_email: email,
    participant_name: email ? `Name ${email}` : null,
    participant_city: 'Reno',
    participant_state: 'NV',
    created_at: '2026-11-01T00:00:00Z',
    ...extra,
  });
  const index = (rows: MessageRow[], actions: ReturnType<typeof act>[]) => buildCountsIndex(links, rows, actions);

  it('counts a person who only has a recorded participation', () => {
    const s = index([], [act('only@x.org')]).initiative('p');
    expect(s.participants).toBe(1);
    expect(s.messages).toBe(0);
    expect(s.calls + s.copiedOrFormOpened + s.notDelivered).toBe(0);
  });

  it('counts a person in both sources once', () => {
    const s = index([row('cwc_delivered', { advocate_email: 'both@x.org' })], [act('both@x.org')]).initiative('p');
    expect(s.participants).toBe(1);
    expect(s.messages).toBe(1);
  });

  it('treats the same email in a different case, with spaces, as one person', () => {
    const s = index([row('email_opened', { advocate_email: 'Ann@X.org' })], [act(' ann@x.ORG '), act('ANN@x.org')]).initiative('p');
    expect(s.participants).toBe(1);
  });

  it('leaves out a participation from our own address or a test name', () => {
    const s = index([], [act(OPERATOR_EMAILS[0]), act('t@x.org', { participant_name: 'Canary' }), act('real@x.org')]).initiative('p');
    expect(s.participants).toBe(1);
  });

  it('keeps a demo campaign participation', () => {
    const rows = participationRows([act(OPERATOR_EMAILS[0], { campaign_id: 'd' })], [{ id: 'd', slug: 'demo-x' }]);
    expect(rows).toHaveLength(1);
  });

  it('counts a draft as no letter and no person, but a participation as a person', () => {
    const s = index([row('drafted', { advocate_email: 'd@x.org' })], [act('d@x.org')]).initiative('p');
    expect(s.messages).toBe(0);
    expect(s.participants).toBe(1);
  });

  it('counts a person once across steps and a person with no email once per name and place', () => {
    const s = index([], [
      act('x@x.org'),
      act('x@x.org', { campaign_id: 'c1' }),
      act(null, { participant_name: 'No Mail', id: 'n1' }),
      act(null, { participant_name: 'no mail', id: 'n2' }),
    ]).initiative('p');
    expect(s.participants).toBe(2);
  });

  it('adds states and the portfolio the same way', () => {
    const idx = index([], [act('s@x.org')]);
    expect(idx.portfolio.participants).toBe(1);
    expect(idx.initiative('p').states).toEqual([{ state: 'NV', people: 1 }]);
  });
});

describe('stories and signatures make people, never letters', () => {
  const links = [
    { id: 'p', slug: 'real' },
    { id: 'st', slug: 'real-stories', parent_campaign_id: 'p' },
    { id: 'sg', slug: 'real-sign', parent_campaign_id: 'p' },
  ];
  const story = (email: string | null, extra: Record<string, unknown> = {}) => {
    n += 1;
    return {
      id: `s${n}`,
      campaign_id: 'st',
      storyteller_name: email ? 'Sam' : null,
      storyteller_email: email,
      status: 'active',
      revoked_at: null,
      created_at: '2026-11-10T00:00:00Z',
      ...extra,
    };
  };
  const sig = (email: string, extra: Record<string, unknown> = {}) => {
    n += 1;
    return {
      id: `g${n}`,
      campaign_id: 'sg',
      name: 'Pat',
      email,
      city: 'Reno',
      state: 'NV',
      withdrawn_at: null,
      created_at: '2026-11-11T00:00:00Z',
      ...extra,
    };
  };

  it('a storyteller and a signer are people, not letters', () => {
    const s = buildCountsIndex(links, [], [], [story('a@x.org')], [sig('b@x.org')]).initiative('p');
    expect(s.participants).toBe(2);
    expect(s.messages).toBe(0);
    expect(s.stories).toBe(1);
    expect(s.signatures).toBe(1);
    expect(s.delivered + s.inFlight + s.selfSent + s.calls + s.copiedOrFormOpened + s.notDelivered).toBe(0);
    expect(s.topOfficials).toEqual([]);
    expect(s.parties).toEqual({ democratic: 0, republican: 0, other: 0 });
  });

  it('one email across a letter, a story and a signature is one person', () => {
    const s = buildCountsIndex(
      links,
      [row('cwc_delivered', { advocate_email: 'Ann@X.org' })],
      [],
      [story('ann@x.org')],
      [sig(' ANN@x.org ')],
    ).initiative('p');
    expect(s.participants).toBe(1);
    expect(s.messages).toBe(1);
    expect(s.stories).toBe(1);
    expect(s.signatures).toBe(1);
  });

  it('storytellers with no stored email are not merged by a shared first name', () => {
    const s = buildCountsIndex(links, [], [], [story(null, { storyteller_name: 'Sam' }), story(null, { storyteller_name: 'Sam' })], []).initiative('p');
    expect(s.participants).toBe(2);
    expect(s.stories).toBe(2);
  });

  it('leaves out a revoked story, a story not active and a withdrawn signature', () => {
    const s = buildCountsIndex(
      links,
      [],
      [],
      [story('r@x.org', { status: 'revoked' }), story('q@x.org', { revoked_at: '2026-11-12T00:00:00Z' }), story('live@x.org')],
      [sig('w@x.org', { withdrawn_at: '2026-11-12T00:00:00Z' }), sig('live2@x.org')],
    ).initiative('p');
    expect(s.stories).toBe(1);
    expect(s.signatures).toBe(1);
    expect(s.participants).toBe(2);
  });

  it('applies the operator and test rules where the row carries a name or email', () => {
    const rows = [
      ...storyRows([story(OPERATOR_EMAILS[0]), story('t@x.org', { storyteller_name: 'Canary' }), story('ok@x.org')], links),
      ...signatureRows([sig(OPERATOR_EMAILS[1]), sig('t2@x.org', { name: 'Test Verification' }), sig('ok2@x.org')], links),
    ];
    expect(rows).toHaveLength(2);
    // Demo campaigns show what they were seeded with.
    expect(storyRows([story(OPERATOR_EMAILS[0], { campaign_id: 'd' })], [{ id: 'd', slug: 'demo-x' }])).toHaveLength(1);
  });

  it('a report period limits stories and signatures by created time', () => {
    const early = story('e@x.org', { created_at: '2026-10-01T12:00:00Z' });
    const late = story('l@x.org', { created_at: '2026-11-20T12:00:00Z' });
    const earlySig = sig('es@x.org', { created_at: '2026-10-02T12:00:00Z' });
    const lateSig = sig('ls@x.org', { created_at: '2026-11-21T12:00:00Z' });
    const period = { from: '2026-11-01', to: '2026-11-30' };
    const s = buildCountsIndex(links, [], [], filterByPeriod([early, late], period), filterByPeriod([earlySig, lateSig], period)).initiative('p');
    expect(s.stories).toBe(1);
    expect(s.signatures).toBe(1);
    expect(s.participants).toBe(2);
  });

  it('sums by kind across actions, and people never exceed the actions added up', () => {
    const idx = buildCountsIndex(
      links,
      [row('cwc_delivered', { advocate_email: 'ann@x.org' })],
      [],
      [story('ann@x.org'), story('bo@x.org')],
      [sig('ann@x.org')],
    );
    const own = ['p', 'st', 'sg'].map((id) => idx.own(id));
    const total = idx.initiative('p');
    expect(own.reduce((t, o) => t + o.messages, 0)).toBe(total.messages);
    expect(own.reduce((t, o) => t + o.stories, 0)).toBe(total.stories);
    expect(own.reduce((t, o) => t + o.signatures, 0)).toBe(total.signatures);
    expect(total.participants).toBeLessThanOrEqual(own.reduce((t, o) => t + o.participants, 0));
    expect(total.participants).toBe(2);
  });

  it('isMessageRow is true only for rows that came from messages', () => {
    const msgRows = countableRows([row('cwc_delivered'), row('called', { delivery_method: 'phone' }), row('cwc_failed')], links);
    expect(msgRows.every(isMessageRow)).toBe(true);
    const others = [
      ...participationRows([{ id: 'a1', campaign_id: 'p', participant_email: 'a@x.org' }], links),
      ...storyRows([story('s@x.org')], links),
      ...signatureRows([sig('g@x.org')], links),
    ];
    expect(others).toHaveLength(3);
    expect(others.some(isMessageRow)).toBe(false);
  });
});
