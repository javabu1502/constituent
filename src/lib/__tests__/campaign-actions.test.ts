import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { query, tables } from './fake-db';
import { actionCountLine, actionKind, isLetterAction } from '../campaign-actions';

vi.mock('@/lib/supabase', () => ({
  createAdminClient: () => ({ from: (t: string) => query(t) }),
}));

describe('what kind of action a campaign type makes', () => {
  it('names the kind and the count that belongs to it', () => {
    expect(actionKind('advocacy')).toBe('letter');
    expect(actionKind(null)).toBe('letter');
    expect(actionKind('storytelling')).toBe('story');
    expect(actionKind('signon')).toBe('signon');
    expect(isLetterAction('storytelling')).toBe(false);
    const counts = { messages: 3, stories: 1, signatures: 2 };
    expect(actionCountLine('letter', counts)).toEqual({ value: 3, unit: 'letters sent' });
    expect(actionCountLine('story', counts)).toEqual({ value: 1, unit: 'story' });
    expect(actionCountLine('signon', counts)).toEqual({ value: 2, unit: 'signatures' });
  });
});

describe('the bill journey lists letter steps only', () => {
  beforeEach(() => {
    for (const k of Object.keys(tables)) delete tables[k];
    tables.campaigns = [
      { id: 'c1', slug: 'a', headline: 'Ask the committee', stage_goal: 'committee', status: 'active', approval_status: 'approved', campaign_type: 'advocacy', parent_campaign_id: 'p', created_at: '2026-10-01T00:00:00Z' },
      { id: 'c2', slug: 'b', headline: 'Share your story here', stage_goal: null, status: 'active', approval_status: 'approved', campaign_type: 'storytelling', parent_campaign_id: 'p', created_at: '2026-10-02T00:00:00Z' },
    ];
  });

  it('leaves a story collection off the journey', async () => {
    const { BillJourney } = await import('@/components/campaign/BillJourney');
    const el = await BillJourney({ campaign: { id: 'p', bill_ref: 'HB 1', bill_level: 'federal', bill_state: null, bill_title: null }, language: 'en' } as never);
    const html = renderToStaticMarkup(el as never);
    expect(html).toContain('Ask the committee');
    expect(html).not.toContain('Share your story here');
  });
});
