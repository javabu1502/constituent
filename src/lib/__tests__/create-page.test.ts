import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { query, tables } from './fake-db';

/**
 * What an organization sees at /campaign/create. The first screen is the
 * campaign's name form, not a choice of action type.
 */

let search = new URLSearchParams();
let signedIn = true;

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn ? { id: 'org' } : null } }) } }),
}));
vi.mock('@/lib/supabase', () => ({ createAdminClient: () => ({ from: (t: string) => query(t) }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => search,
  usePathname: () => '/campaign/create',
}));

const text = (el: unknown) => renderToStaticMarkup(el as never).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const render = async (sp: Record<string, string> = {}) => {
  search = new URLSearchParams(sp);
  const { default: Page } = await import('@/app/campaign/create/page');
  return renderToStaticMarkup((await Page({ searchParams: Promise.resolve(sp) })) as never);
};

beforeEach(() => {
  signedIn = true;
  for (const k of Object.keys(tables)) delete tables[k];
  tables.profiles = [{ user_id: 'org', account_type: 'organization' }];
  tables.org_members = [];
  tables.campaigns = [];
});

describe('the create page', () => {
  it('opens on the name form, with no choice of type', async () => {
    const html = await render();
    const plain = text(html);
    expect(plain).toContain('Start a campaign');
    expect(plain).not.toContain('What kind of campaign do you want to run?');
    expect(plain).not.toContain('Letters to officials');
    expect(plain).not.toContain('Story collection');
    // The fields, in order.
    const order = ['Campaign name', 'Short description', 'Where you stand', 'Bill', 'Language', 'Create campaign'];
    let at = -1;
    for (const label of order) {
      const i = plain.indexOf(label, at + 1);
      expect(i, label).toBeGreaterThan(at);
      at = i;
    }
    expect(html).toContain('Fund child care');
    expect(html).toContain('Pass AB 156');
  });

  it('leaves out everything that belongs to a letter or a story', async () => {
    const plain = text(await render());
    for (const gone of ['Target Representatives', 'Talking points', 'Your request', 'How you will use these stories', 'Who gets the letters', 'Launch Campaign']) {
      expect(plain).not.toContain(gone);
    }
  });

  it('offers a position of support, oppose or neutral', async () => {
    const plain = text(await render());
    expect(plain).toContain('Support');
    expect(plain).toContain('Oppose');
    expect(plain).toContain('Neutral');
  });

  it('adding an action to a campaign works as before', async () => {
    tables.campaigns = [{ id: 'p', creator_id: 'org', org_user_id: 'org', bill_ref: 'AB 156', bill_title: 'A bill' }];
    const plain = text(await render({ type: 'storytelling', parent: 'p', parent_name: 'Fund child care' }));
    expect(plain).toContain('Add a story collection to “Fund child care”');
    expect(plain).toContain('Add This Action');
    const letter = text(await render({ type: 'advocacy', parent: 'p', parent_name: 'Fund child care' }));
    expect(letter).toContain('Add an action to “Fund child care”');
    expect(letter).toContain('AB 156, A bill');
  });

  it('a direct link to a letter campaign still opens the letter form', async () => {
    const plain = text(await render({ type: 'advocacy' }));
    expect(plain).toContain('Start a letter campaign');
    expect(plain).toContain('Launch Campaign');
  });

  it('adding a sign-on letter to a campaign asks for a title, a description and the letter', async () => {
    tables.campaigns = [{ id: 'p', creator_id: 'org', org_user_id: 'org', bill_ref: 'AB 156', bill_title: 'A bill' }];
    const html = await render({ type: 'signon', parent: 'p', parent_name: 'Fund child care', target: 'state' });
    const plain = text(html);
    expect(plain).toContain('Add a sign-on letter to “Fund child care”');
    let at = -1;
    for (const label of ['Action title', 'Description', 'The letter', 'Add This Action']) {
      const i = plain.indexOf(label, at + 1);
      expect(i, label).toBeGreaterThan(at);
      at = i;
    }
    expect(plain).toContain('Supporters sign this letter as written. You send it to each office with its signers attached.');
    expect(plain).toContain('AB 156, A bill');
    for (const gone of ['Target Representatives', 'Talking points', 'Your request', 'Language', 'Bill (optional)', 'What position']) {
      expect(plain).not.toContain(gone);
    }
  });

  it('a direct link to a sign-on letter asks for the letter and who it goes to', async () => {
    const plain = text(await render({ type: 'signon' }));
    expect(plain).toContain('Start a sign-on letter');
    let at = -1;
    for (const label of ['Campaign Headline', 'Description', 'Language', 'Target Representatives', 'Bill', 'The letter', 'Launch Campaign']) {
      const i = plain.indexOf(label, at + 1);
      expect(i, label).toBeGreaterThan(at);
      at = i;
    }
    for (const gone of ['Talking points', 'Your request', 'What position', 'Who gets the letters', 'Topic']) {
      expect(plain).not.toContain(gone);
    }
  });

  it('a signed-out visitor sees what a campaign is and how to get an account', async () => {
    signedIn = false;
    const plain = text(await render());
    expect(plain).toContain('Start a campaign');
    expect(plain).toContain('Add actions to it');
    expect(plain).toContain('Apply for an organization account');
  });
});
