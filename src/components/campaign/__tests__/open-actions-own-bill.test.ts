import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { query, tables, type Row } from '@/lib/__tests__/fake-db';

vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));

import { fetchOpenActions } from '@/lib/topic-open-actions';
import { OpenActionsList } from '../OpenActionsList';
import { campaignPageCopy } from '@/lib/copy/campaign-page';

const STATE = { bill_level: 'state', bill_state: 'NV', bill_ref: 'AB 1', bill_title: 'Budget act' };
const FED = { bill_level: 'federal', bill_state: null, bill_ref: 'H.R. 2184', bill_title: 'Modernizing School Meals Act' };
const LONG = { bill_level: 'federal', bill_state: null, bill_ref: 'S. 9', bill_title: 'A bill to amend the Elementary and Secondary Education Act of 1965 to provide for a great many other things' };

const kid = (slug: string, type: string, bill: Row, n: number): Row => ({
  slug, headline: `Headline ${slug}`, description: null, campaign_type: type, parent_campaign_id: 'p', status: 'active',
  approval_status: 'approved', created_at: `2026-10-0${n}T00:00:00Z`, ...bill,
});

const admin = () => ({ from: (t: string) => query(t) }) as never;
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campaigns = [
    kid('same', 'advocacy', STATE, 1),
    kid('fed', 'advocacy', FED, 2),
    kid('long', 'signon', LONG, 3),
    kid('story', 'storytelling', { bill_level: null, bill_state: null, bill_ref: null, bill_title: null }, 4),
  ];
});

describe('the ways to take part, for a campaign about more than one bill', () => {
  it('names a bill only on a row whose bill is not the campaign\'s', async () => {
    const rows = await fetchOpenActions(admin(), 'p', 'About the budget.', STATE);
    expect(rows.map((r) => [r.slug, r.bill])).toEqual([
      ['same', null],
      ['fed', { ref: 'H.R. 2184', title: 'Modernizing School Meals Act' }],
      ['long', { ref: 'S. 9', title: null }],
      ['story', null],
    ]);
  });

  it('shows the reference and short title, or the reference alone when the title is long', async () => {
    const rows = await fetchOpenActions(admin(), 'p', 'About the budget.', STATE);
    const plain = text(renderToStaticMarkup(createElement(OpenActionsList, { actions: rows, copy: campaignPageCopy('en') })));
    expect(plain).toContain('About H.R. 2184: Modernizing School Meals Act');
    expect(plain).toContain('About S. 9');
    expect(plain).not.toContain('About S. 9:');
    expect(plain).not.toContain('About AB 1');
    expect(plain.match(/About /g)).toHaveLength(2);
  });

  it('says it in Spanish for a Spanish campaign', async () => {
    const rows = await fetchOpenActions(admin(), 'p', null, STATE);
    const plain = text(renderToStaticMarkup(createElement(OpenActionsList, { actions: rows, copy: campaignPageCopy('es') })));
    expect(plain).toContain('Sobre H.R. 2184: Modernizing School Meals Act');
    expect(plain).not.toContain('About ');
  });

  it('a campaign with no bill names the bill on every row that has one', async () => {
    const rows = await fetchOpenActions(admin(), 'p', null, { bill_level: null, bill_state: null, bill_ref: null });
    expect(rows.map((r) => r.bill?.ref ?? null)).toEqual(['AB 1', 'H.R. 2184', 'S. 9', null]);
  });

  it('a campaign with one bill shows no bill line at all', async () => {
    tables.campaigns = [kid('a', 'advocacy', STATE, 1), kid('b', 'signon', STATE, 2)];
    const rows = await fetchOpenActions(admin(), 'p', 'About the budget.', STATE);
    const plain = text(renderToStaticMarkup(createElement(OpenActionsList, { actions: rows, copy: campaignPageCopy('en') })));
    expect(plain).not.toContain('About ');
  });
});
