import { describe, it, expect } from 'vitest';
import { createCampaignSchema, updateCampaignSchema } from '../schemas';

const base = { campaign_type: 'topic', headline: 'Fund child care', description: 'Child care costs more than rent here.', issue_area: '' };

describe('a campaign made of actions, in the schemas', () => {
  it('needs only a name and a description', () => {
    expect(createCampaignSchema.safeParse(base).success).toBe(true);
  });

  it('takes a position, a bill and a language', () => {
    const r = createCampaignSchema.safeParse({ ...base, direction: 'oppose', language: 'es', bill_level: 'federal', bill_ref: 'H.R. 22' });
    expect(r.success).toBe(true);
  });

  it('is never a child', () => {
    const r = createCampaignSchema.safeParse({ ...base, parent_campaign_id: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' });
    expect(r.success).toBe(false);
  });

  it('refuses the settings that belong to an action', () => {
    for (const extra of [
      { message_template: 'Points' }, { ask: 'Cosponsor it' }, { stage_goal: 'custom' }, { usage_tags: ['shared_with_media'] },
      { story_prompt: 'Tell us' }, { target_party: { party: 'D', chamber: 'both', level: 'federal' } },
    ]) {
      expect(createCampaignSchema.safeParse({ ...base, ...extra }).success).toBe(false);
    }
  });

  it('still wants a short headline and description', () => {
    expect(createCampaignSchema.safeParse({ ...base, headline: 'No' }).success).toBe(false);
    expect(createCampaignSchema.safeParse({ ...base, description: 'Short' }).success).toBe(false);
  });

  it('an edit can clear the position', () => {
    expect(updateCampaignSchema.safeParse({ direction: null }).success).toBe(true);
  });

  it('letters and stories still need what they needed before', () => {
    expect(createCampaignSchema.safeParse({ campaign_type: 'advocacy', headline: 'Save parks', description: 'Protect the parks here.', issue_area: 'Environment' }).success).toBe(false);
  });
});
