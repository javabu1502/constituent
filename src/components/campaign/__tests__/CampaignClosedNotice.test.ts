import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CampaignClosedNotice } from '../CampaignClosedNotice';

const base = {
  language: 'en',
  isStory: false,
  outcome: 'passed',
  outcomeNote: 'It became law.',
  orgName: 'Example Org',
  otherCampaigns: [{ slug: 'unrelated', headline: 'An unrelated campaign' }],
};

describe('closed campaign notice', () => {
  it('an official issue shows only the notice: no onward list, no heading', () => {
    const html = renderToStaticMarkup(createElement(CampaignClosedNotice, { ...base, isOfficial: true }));
    expect(html).not.toContain('Where to go next');
    expect(html).not.toContain('Still open from');
    expect(html).not.toContain('An unrelated campaign');
    expect(html).not.toContain('href="/issues"');
    expect(html).toContain('It became law.');
  });

  it('an organization campaign keeps its onward list', () => {
    const html = renderToStaticMarkup(createElement(CampaignClosedNotice, { ...base, isOfficial: false }));
    expect(html).toContain('Still open from Example Org');
    expect(html).toContain('An unrelated campaign');
    expect(html).toContain('href="/issues"');
  });

  it('an organization campaign with no siblings keeps the generic heading', () => {
    const html = renderToStaticMarkup(
      createElement(CampaignClosedNotice, { ...base, isOfficial: false, otherCampaigns: [] })
    );
    expect(html).toContain('Where to go next');
  });
});
