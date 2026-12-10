import { describe, it, expect } from 'vitest';
import { addActionHref } from '../add-action-href';

const campaign = { id: 'c1', slug: 'child-care', headline: 'Child care & families', campaign_type: 'topic', target_level: 'state', bill_level: null, bill_state: 'WI', direction: null };

describe('the address of the add-action form', () => {
  it('a story collection needs only the campaign', () => {
    expect(addActionHref(campaign, 'story')).toBe('/campaign/create?type=storytelling&parent=c1&parent_slug=child-care&parent_name=Child%20care%20%26%20families');
  });

  it('a letter action carries the level, the state, and that the campaign has no general action yet', () => {
    const href = addActionHref(campaign, 'letter', { needsGeneral: true });
    expect(href).toContain('type=advocacy');
    expect(href).toContain('&target=state&state=WI');
    expect(href).toContain('&general=0');
    // A campaign with no position asks its letter action for one.
    expect(href).toContain('&needs_direction=1');
  });

  it('leaves general=0 off once the campaign has a general action', () => {
    expect(addActionHref({ ...campaign, direction: 'support' }, 'letter', { supporters: 12 })).toBe(
      '/campaign/create?type=advocacy&parent=c1&parent_slug=child-care&parent_name=Child%20care%20%26%20families&target=state&state=WI&supporters=12',
    );
  });

  it('a sign-on letter carries the level and state', () => {
    expect(addActionHref({ ...campaign, target_level: 'federal', bill_state: null }, 'signon')).toMatch(/type=signon.*&target=federal$/);
  });
});
