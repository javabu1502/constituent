import { describe, it, expect } from 'vitest';
import { getInitiativeCounts, isMessageSent, distinctPeople, buildCountsIndex } from '../campaign-counts';

/**
 * One count, from rows, across a campaign and its steps.
 *
 * Four organization screens used to disagree because two read the stored
 * counter and two counted rows, and the counter is incremented by slug so
 * participation on a step never reaches the parent.
 */
function fakeDb(rows: Record<string, number>, children: string[] = []) {
  return {
    from(table: string) {
      const q: Record<string, unknown> = {};
      const self = {
        select: () => self,
        eq(col: string, val: string) { q[col] = val; return self; },
        in(col: string, vals: string[]) { q[col] = vals.join(','); return self; },
        // The sent filter: key it so the fake can answer with the sent count.
        or(filter: string) { q.sent = filter.includes('delivery_status') ? 'sent' : ''; return self; },
        // People are counted by paging the rows and deduplicating on email,
        // not by asking the database for a row count, because one person who
        // comes back twice is two rows and one person.
        range(from: number, to: number) {
          const n = rows[`${table}:all`] ?? 0;
          const all = Array.from({ length: n }, (_, i) => ({ participant_email: `p${i}@example.com` }));
          return Promise.resolve({ data: all.slice(from, to + 1), error: null });
        },
        then(resolve: (v: { count: number; error: null }) => void) {
          if (table === 'campaigns') {
            // the children lookup
            return resolve({ count: 0, error: null });
          }
          const key = q.sent ? `${table}:sent` : `${table}:${String(q.delivery_status ?? 'all')}`;
          return resolve({ count: rows[key] ?? 0, error: null });
        },
      } as never;
      if (table === 'campaigns') {
        return {
          select: () => ({ eq: () => Promise.resolve({ data: children.map((id) => ({ id })) }) }),
        } as never;
      }
      return self;
    },
  } as never;
}

describe('getInitiativeCounts', () => {
  it('includes the steps, not just the parent', async () => {
    const db = fakeDb({ 'campaign_actions:all': 255, 'messages:sent': 343 }, ['step-1', 'step-2']);
    const c = await getInitiativeCounts(db, 'parent');
    expect(c.campaignIds).toEqual(['parent', 'step-1', 'step-2']);
    expect(c.participants).toBe(255);
    expect(c.messages).toBe(343);
  });

  it('separates people from messages', async () => {
    const db = fakeDb({ 'campaign_actions:all': 10, 'messages:sent': 25 });
    const c = await getInitiativeCounts(db, 'x');
    expect(c.participants).toBe(10);
    expect(c.messages).toBe(25);
  });

  it('derives self-sent so the buckets always sum to the total', async () => {
    const db = fakeDb({ 'messages:all': 100, 'campaign_actions:all': 40 });
    const c = await getInitiativeCounts(db, 'x');
    expect(c.delivered + c.inFlight + c.notDelivered + c.selfSent).toBe(c.messages);
  });

  it('never throws when a count fails', async () => {
    const broken = { from: () => { throw new Error('db down'); } } as never;
    const c = await getInitiativeCounts(broken, 'x');
    expect(c.participants).toBe(0);
    expect(c.messages).toBe(0);
  });
});

describe('message and people definitions', () => {
  it('does not count drafts or failed, refused, blocked or skipped deliveries', () => {
    for (const st of ['drafted', 'initiated', 'cwc_failed', 'cwc_refused', 'cwc_blocked', 'webform_failed', 'webform_blocked', 'webform_skipped', 'cwc_skipped']) {
      expect(isMessageSent(st)).toBe(false);
    }
    for (const st of [null, undefined, 'sent', 'cwc_delivered', 'cwc_submitted', 'email_opened']) {
      expect(isMessageSent(st)).toBe(true);
    }
  });

  it('counts a person once however many times they came back', () => {
    expect(distinctPeople(['a@x.org', 'A@x.org ', 'b@x.org'])).toBe(2);
  });

  it('counts each row with no email once', () => {
    expect(distinctPeople(['a@x.org', null, '', undefined])).toBe(4);
  });
});

describe('buildCountsIndex', () => {
  const campaigns = [
    { id: 'p' },
    { id: 'c1', parent_campaign_id: 'p' },
    { id: 'c2', parent_campaign_id: 'p' },
    { id: 'q' },
  ];
  const rows = {
    actions: [
      { campaign_id: 'c1', participant_email: 'a@x.org' },
      { campaign_id: 'c2', participant_email: 'a@x.org' },
      { campaign_id: 'c2', participant_email: 'b@x.org' },
      { campaign_id: 'q', participant_email: 'a@x.org' },
    ],
    messages: [
      { campaign_id: 'c1', delivery_status: 'sent' },
      { campaign_id: 'c1', delivery_status: 'cwc_failed' },
      { campaign_id: 'c2', delivery_status: null },
      { campaign_id: 'q', delivery_status: 'drafted' },
    ],
  };
  const index = buildCountsIndex(campaigns, rows);

  it('rolls steps up into the parent, counting people once', () => {
    expect(index.initiative('p')).toEqual({ participants: 2, messages: 2 });
  });

  it('keeps a step on its own for its own line', () => {
    expect(index.own('c2')).toEqual({ participants: 2, messages: 1 });
    expect(index.own('p')).toEqual({ participants: 0, messages: 0 });
  });

  it('counts a person once across the whole portfolio', () => {
    expect(index.portfolio).toEqual({ participants: 2, messages: 2 });
  });
});
