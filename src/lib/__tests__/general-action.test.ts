import { describe, it, expect } from 'vitest';
import { isNarrowTarget, isGeneralAction, pickGeneralAction, type ActionRow } from '../general-action';

const letter = (over: Partial<ActionRow> = {}): ActionRow => ({
  slug: 'a', campaign_type: 'advocacy', status: 'active', approval_status: 'approved', target_filter: null, ...over,
});

describe('which actions turn supporters away', () => {
  it('named officials, one party, and a committee with no address do', () => {
    expect(isNarrowTarget({ target_filter: { type: 'officials', officials: [{ id: 'x' }] } })).toBe(true);
    expect(isNarrowTarget({ target_filter: { type: 'party', party: 'D' } })).toBe(true);
    expect(isNarrowTarget({ target_filter: { type: 'committee', committee_id: 'HSED' } })).toBe(true);
  });

  it('an address for everyone else means nobody is turned away', () => {
    expect(isNarrowTarget({ target_filter: { type: 'committee', committee_id: 'HSED', recipients: [{ email: 'c@example.org' }] } })).toBe(false);
    expect(isNarrowTarget({ recipient_email: 'c@example.org', target_filter: { type: 'officials', officials: [{ id: 'x' }] } })).toBe(false);
  });

  it('each supporter\'s own officials does not', () => {
    expect(isNarrowTarget({ target_filter: null })).toBe(false);
  });
});

describe('the general action', () => {
  it('is an open letter action anyone can use', () => {
    expect(isGeneralAction(letter())).toBe(true);
    expect(isGeneralAction(letter({ campaign_type: 'storytelling' }))).toBe(false);
    expect(isGeneralAction(letter({ campaign_type: 'signon' }))).toBe(false);
    expect(isGeneralAction(letter({ campaign_type: 'topic' }))).toBe(false);
    expect(isGeneralAction(letter({ status: 'closed' }))).toBe(false);
    expect(isGeneralAction(letter({ target_filter: { type: 'party', party: 'R' } }))).toBe(false);
  });

  it('a campaign made the older way is its own general action', () => {
    const campaign = letter({ slug: 'campaign' });
    expect(pickGeneralAction(campaign, [letter({ slug: 'child' })])?.slug).toBe('campaign');
  });

  it('a campaign made of actions uses its oldest general action', () => {
    const campaign = letter({ slug: 'campaign', campaign_type: 'topic' });
    const actions = [
      letter({ slug: 'committee', created_at: '2026-01-01', target_filter: { type: 'committee', committee_id: 'HSED' } }),
      letter({ slug: 'newer', created_at: '2026-03-01' }),
      letter({ slug: 'older', created_at: '2026-02-01' }),
      letter({ slug: 'stories', campaign_type: 'storytelling', created_at: '2026-01-05' }),
    ];
    expect(pickGeneralAction(campaign, actions)?.slug).toBe('older');
  });

  it('a campaign with only narrow actions has none', () => {
    const campaign = letter({ slug: 'campaign', campaign_type: 'topic' });
    expect(pickGeneralAction(campaign, [letter({ target_filter: { type: 'officials', officials: [{ id: 'x' }] } })])).toBeNull();
  });
});
