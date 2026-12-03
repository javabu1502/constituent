import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

let params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => params,
}));

async function render(query: string, props: Record<string, unknown> = {}) {
  params = new URLSearchParams(query);
  const { CampaignForm } = await import('../CampaignForm');
  return renderToStaticMarkup(<CampaignForm initialType="advocacy" {...props} />);
}

describe('CampaignForm, adding an action', () => {
  const q = 'type=advocacy&parent=p1&parent_name=Pass%20AB%20156';

  it('asks for no bill, language, position or issue, and shows the campaign\'s bill', async () => {
    const html = await render(q, { parentBill: 'AB 156, Breakfast for Every Nevada Student Act' });
    expect(html).not.toContain('name="billLevel"');
    expect(html).not.toContain('data-field="language"');
    expect(html).not.toContain('data-field="direction"');
    expect(html).not.toContain('data-field="issueArea"');
    expect(html).toContain('This action uses the campaign&#x27;s bill: AB 156, Breakfast for Every Nevada Student Act.');
    expect(html).toContain('Action title');
    expect(html).toContain('What this action asks');
    expect(html).toContain('Ask the Education Committee to pass AB 156');
  });

  it('omits the bill line when the campaign has no bill', async () => {
    const html = await render(q, { parentBill: null });
    expect(html).not.toContain('uses the campaign');
  });
});

describe('CampaignForm, a new campaign', () => {
  it('keeps the bill picker, language, position and headline label', async () => {
    const html = await render('type=advocacy');
    expect(html).toContain('name="billLevel"');
    expect(html).toContain('data-field="language"');
    expect(html).toContain('data-field="direction"');
    expect(html).toContain('Campaign Headline');
    expect(html).not.toContain('Action title');
  });

  it('puts the extra email address block after the officials choice, with the new label', async () => {
    const html = await render('type=advocacy');
    const extra = html.indexOf('Add a committee inbox or another email address');
    expect(extra).toBeGreaterThan(html.indexOf('Target Representatives'));
    expect(html).toContain('+ Add an email address');
    expect(html).toContain('Send letters to a committee inbox or another address');
    expect(html.indexOf('Specific officials') === -1 || extra > html.indexOf('Specific officials')).toBe(true);
  });
});

describe('CampaignForm, an extra address row', () => {
  it('has visible labels for each field', async () => {
    const { CampaignForm } = await import('../CampaignForm');
    params = new URLSearchParams('type=advocacy');
    const edit = {
      slug: 's',
      initial: {
        campaignType: 'advocacy', headline: 'Headline', description: 'A description here', language: 'en', issueArea: '', issueCategory: '',
        targetLevel: 'federal', direction: 'support', messageTemplate: '', storyPrompt: '', usageStatement: '', usageTags: [], resolvedBill: null,
        extraRecipients: [{ name: 'Assembly Committee on Education', title: '', email: 'committee@leg.state.nv.us' }],
      },
    } as never;
    const html = renderToStaticMarkup(<CampaignForm edit={edit} />);
    expect(html).toContain('Name on the letter');
    expect(html).toContain('Description (optional)');
    expect(html).toContain('Email address');
    expect(html).toContain('+ Add another');
  });
});

describe('CampaignForm, committee action address mode', () => {
  const q = 'type=advocacy&parent=p1&goal=committee';
  it('is hidden until an address is entered', async () => {
    const html = await render(q, { parentBill: null });
    expect(html).not.toContain('Send here only when the supporter has no legislator on the committee');
  });
});
