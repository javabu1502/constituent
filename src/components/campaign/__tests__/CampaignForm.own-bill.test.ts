import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => params,
}));

const plain = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
async function render(query: string, props: Record<string, unknown> = {}) {
  params = new URLSearchParams(query);
  const { CampaignForm } = await import('../CampaignForm');
  return renderToStaticMarkup(createElement(CampaignForm, { initialType: 'advocacy', ...props } as never));
}

const Q = 'type=advocacy&parent=p1&parent_name=Fund%20Child%20Care&target=state';
const BILL = 'AB 1, The state budget act';

describe('adding an action to a campaign with a bill', () => {
  it('shows the campaign\'s bill and one button to use a different one, and no picker', async () => {
    const html = await render(Q, { parentBill: BILL });
    const text = plain(html);
    expect(text).toContain('This action uses the campaign\'s bill: AB 1, The state budget act.');
    expect(text).toContain('Use a different bill');
    expect(html).not.toContain('name="billLevel"');
    expect(text.indexOf('uses the campaign')).toBeLessThan(text.indexOf('Use a different bill'));
    expect(text).not.toContain('Bill for this action');
  });

  it('keeps the level rule for the campaign out of the way: no "can only link" line on an action', async () => {
    const html = await render(Q, { parentBill: BILL });
    expect(plain(html)).not.toContain('can only link');
  });
});

describe('adding an action to a campaign with no bill', () => {
  it('shows the picker as optional, labelled for the action, with no toggle buttons', async () => {
    const html = await render(Q, { parentBill: null });
    const text = plain(html);
    expect(text).toContain('Bill for this action (optional)');
    expect(html).toContain('name="billLevel"');
    expect(text).not.toContain('Use a different bill');
    expect(text).not.toContain('Use the campaign\'s bill');
    expect(text).toContain('None');
    expect(text.indexOf('Federal')).toBeGreaterThan(-1);
  });

  it('does not offer the level of the campaign as a limit on the bill', async () => {
    const html = await render(Q, { parentBill: null });
    expect(html).not.toMatch(/name="billLevel"[^>]*disabled/);
  });
});

describe('editing a sign-on action', () => {
  const edit = (over: Record<string, unknown>) => ({
    slug: 's',
    initial: {
      campaignType: 'signon', isChild: true, headline: 'Sign our letter', description: 'Sign the letter to the committee.', language: 'en',
      issueArea: '', issueCategory: '', targetLevel: 'state', direction: '', messageTemplate: '', storyPrompt: '', usageStatement: '', usageTags: [],
      letterBody: 'Dear Chair Smith, we ask you to fund child care.', resolvedBill: null, ...over,
    },
  });

  it('an action that takes the campaign\'s bill shows it, with the button', async () => {
    const text = plain(await render('', { initialType: 'signon', edit: edit({ ownBill: false }), parentBill: BILL }));
    expect(text).toContain('This action uses the campaign\'s bill: AB 1, The state budget act.');
    expect(text).toContain('Use a different bill');
  });

  it('an action with its own bill shows the picker with its bill and a way back', async () => {
    const text = plain(await render('', {
      initialType: 'signon',
      edit: edit({ ownBill: true, resolvedBill: { level: 'federal', ref: 'H.R. 2184', title: 'Modernizing School Meals Act', url: 'https://x' } }),
      parentBill: BILL,
    }));
    expect(text).toContain('Bill for this action');
    expect(text).toContain('Use the campaign\'s bill');
    expect(text).toContain('H.R. 2184');
    expect(text).toContain('This action writes to Congress.');
    expect(text).not.toContain('uses the campaign');
  });
});

describe('a new campaign and a story collection', () => {
  it('a new campaign keeps its picker with the old label and the old level rule', async () => {
    const text = plain(await render('type=advocacy'));
    expect(text).toContain('Bill (optional)');
    expect(text).not.toContain('Bill for this action');
  });

  it('a story collection under a campaign never asks for a bill', async () => {
    const text = plain(await render('type=storytelling&parent=p1&parent_name=Fund', { initialType: 'storytelling', parentBill: BILL }));
    expect(text).not.toContain('Use a different bill');
    expect(text).not.toContain('Bill for this action');
  });
});

describe('where you stand on an action\'s own bill', () => {
  it('is not shown while the action uses the campaign\'s bill', async () => {
    const text = plain(await render(Q, { parentBill: BILL, parentDirection: 'support' }));
    expect(text).not.toContain('Where you stand on this bill');
  });

  it('is shown under the picker when the campaign has no bill, starting from the campaign\'s position', async () => {
    const html = await render(Q, { parentBill: null, parentDirection: 'support' });
    const text = plain(html);
    expect(text).toContain('Where you stand on this bill');
    expect(text.indexOf('Where you stand on this bill')).toBeGreaterThan(text.indexOf('Bill for this action (optional)'));
    expect(text).toContain('Neutral');
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<button).)*Support/);
  });

  it('is shown on an action with its own bill, at edit', async () => {
    const text = plain(await render('', {
      initialType: 'signon', parentBill: BILL,
      edit: {
        slug: 's',
        initial: {
          campaignType: 'signon', isChild: true, headline: 'Sign', description: 'Sign the letter to the committee.', language: 'en', issueArea: '', issueCategory: '',
          targetLevel: 'federal', direction: 'oppose', messageTemplate: '', storyPrompt: '', usageStatement: '', usageTags: [], letterBody: 'Dear Chair Smith, we ask you.',
          ownBill: true, resolvedBill: { level: 'federal', ref: 'H.R. 2184', title: 'T', url: 'https://x' },
        },
      },
    }));
    // A sign-on letter is asked in its own words, and only because a bill is linked.
    expect(text).toContain('Does the letter support or oppose this bill?');
  });
});
