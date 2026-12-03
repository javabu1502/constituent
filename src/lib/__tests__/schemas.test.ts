import { describe, it, expect } from 'vitest';
import {
  generateMessageSchema,
  chatRequestSchema,
  trackSendSchema,
  createCampaignSchema,
  updateCampaignSchema,
  generateCommentSchema,
  profileUpdateSchema,
  parseBody,
} from '../schemas';

// --- generateMessageSchema ---

const validOfficial = {
  name: 'Jane Smith',
  title: 'Senator',
  party: 'D',
  state: 'CA',
};

describe('generateMessageSchema', () => {
  it('accepts valid input', () => {
    const result = generateMessageSchema.safeParse({
      officials: [validOfficial],
      issue: 'Climate change',
      ask: 'Support the Green New Deal',
      senderName: 'John Doe',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty officials array', () => {
    const result = generateMessageSchema.safeParse({
      officials: [],
      issue: 'Climate',
      ask: 'Act now',
      senderName: 'John',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing issue', () => {
    const result = generateMessageSchema.safeParse({
      officials: [validOfficial],
      ask: 'Act now',
      senderName: 'John',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid contactMethod', () => {
    const result = generateMessageSchema.safeParse({
      officials: [validOfficial],
      issue: 'Climate',
      ask: 'Act now',
      senderName: 'John',
      contactMethod: 'fax',
    });
    expect(result.success).toBe(false);
  });

  it('accepts optional address with valid zip', () => {
    const result = generateMessageSchema.safeParse({
      officials: [validOfficial],
      issue: 'Climate',
      ask: 'Act now',
      senderName: 'John',
      address: { street: '123 Main', city: 'LA', state: 'CA', zip: '90210' },
    });
    expect(result.success).toBe(true);
  });

  it('rejects address with invalid zip', () => {
    const result = generateMessageSchema.safeParse({
      officials: [validOfficial],
      issue: 'Climate',
      ask: 'Act now',
      senderName: 'John',
      address: { street: '123 Main', city: 'LA', state: 'CA', zip: 'bad' },
    });
    expect(result.success).toBe(false);
  });
});

// --- chatRequestSchema ---

describe('chatRequestSchema', () => {
  it('accepts valid messages', () => {
    const result = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Hello' }],
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty messages array', () => {
    const result = chatRequestSchema.safeParse({ messages: [] });
    expect(result.success).toBe(false);
  });

  it('rejects invalid role', () => {
    const result = chatRequestSchema.safeParse({
      messages: [{ role: 'system', content: 'Hello' }],
    });
    expect(result.success).toBe(false);
  });

  it('accepts a long dictated message up to 4000 chars', () => {
    for (const n of [2001, 2224, 4000]) {
      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'user', content: 'x'.repeat(n) }],
      });
      expect(result.success).toBe(true);
    }
  });

  it('rejects content exceeding 4000 chars with a plain sentence', () => {
    const result = parseBody(chatRequestSchema, {
      messages: [{ role: 'user', content: 'x'.repeat(4001) }],
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toMatch(/under 4,000 characters/);
  });
});

// --- trackSendSchema ---

const validTrackSend = {
  advocate_name: 'John Doe',
  advocate_city: 'Austin',
  advocate_state: 'TX',
  legislator_name: 'Sen. Smith',
  legislator_id: 'S001234',
  legislator_party: 'R',
  legislator_level: 'federal',
  legislator_chamber: 'senate',
  issue_area: 'Health',
  issue_subtopic: 'Medicare',
  message_body: 'Please support...',
  delivery_method: 'email' as const,
  delivery_status: 'sent' as const,
};

describe('trackSendSchema', () => {
  it('accepts valid input', () => {
    const result = trackSendSchema.safeParse(validTrackSend);
    expect(result.success).toBe(true);
  });

  it('rejects missing required field', () => {
    const { advocate_name, ...rest } = validTrackSend;
    void advocate_name;
    const result = trackSendSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it('rejects invalid delivery_method', () => {
    const result = trackSendSchema.safeParse({
      ...validTrackSend,
      delivery_method: 'pigeon',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid delivery_status', () => {
    const result = trackSendSchema.safeParse({
      ...validTrackSend,
      delivery_status: 'unknown',
    });
    expect(result.success).toBe(false);
  });

  // Regression: these are the statuses the send UIs actually emit
  // (OfficialSendCard in CampaignParticipate, OfficialCard in SendStep).
  // From 2026-03-04 to 2026-07-16 the enum covered none of them, so every
  // track-send 400'd and send tracking silently recorded nothing.
  it.each([
    'initiated',
    'email_opened',
    'email_copied',
    'form_opened',
    'website_opened',
    'called',
  ])('accepts client-emitted delivery_status %s', (delivery_status) => {
    const result = trackSendSchema.safeParse({
      ...validTrackSend,
      delivery_status,
    });
    expect(result.success).toBe(true);
  });
});

// --- createCampaignSchema ---

describe('createCampaignSchema', () => {
  it('accepts the exact body the form sends when launching a storytelling campaign', () => {
    // 2026-09-30: the Children's Cabinet could not launch because the form
    // sends explicit nulls for the retired policy fields and the schema
    // only allowed strings ("Invalid input: expected string, received null").
    const result = createCampaignSchema.safeParse({
      campaign_type: 'storytelling',
      headline: 'Child care stories from Washoe County',
      description: 'Tell us how finding and paying for child care has affected your family.',
      issue_area: '',
      issue_subtopic: null,
      story_prompt: null,
      usage_statement: null,
      usage_tags: ['included_in_reports'],
      edit_revoke_policy: null,
      recipient_email: null,
    });
    expect(result.success).toBe(true);
  });

  it('accepts valid input', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Save Our Parks',
      description: 'A campaign to protect local parks from development.',
      issue_area: 'Environment',
      target_level: 'state',
      direction: 'support',
      distribution_plan: 'Share with our neighborhood association and local environmental groups.',
    });
    expect(result.success).toBe(true);
  });

  it('accepts a stage without direction (inherited from the parent)', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Thank your legislators',
      description: 'Thank-you stage for our initiative.',
      issue_area: 'Environment',
      target_level: 'state',
      distribution_plan: 'Share with our neighborhood association and local environmental groups.',
      parent_campaign_id: '4c3f0f9e-58a5-4f5e-9f2e-0d5cbe6f7a11',
      stage_goal: 'thank_you',
    });
    expect(result.success).toBe(true);
  });

  it('accepts a committee stage with parent + committee', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Pass Energy & Commerce',
      description: 'Committee-stage push for our parks bill.',
      issue_area: 'Environment',
      target_level: 'federal',
      direction: 'support',
      distribution_plan: 'Share with our neighborhood association and local environmental groups.',
      parent_campaign_id: '4c3f0f9e-58a5-4f5e-9f2e-0d5cbe6f7a11',
      stage_goal: 'committee',
      target_committee: 'HSIF',
    });
    expect(result.success).toBe(true);
  });

  it('rejects a stage goal without a parent campaign', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Pass Energy & Commerce',
      description: 'Committee-stage push for our parks bill.',
      issue_area: 'Environment',
      target_level: 'federal',
      direction: 'support',
      distribution_plan: 'Share with our neighborhood association and local environmental groups.',
      stage_goal: 'committee',
      target_committee: 'HSIF',
    });
    expect(result.success).toBe(false);
  });

  it('rejects a committee stage without a committee', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Pass Energy & Commerce',
      description: 'Committee-stage push for our parks bill.',
      issue_area: 'Environment',
      target_level: 'federal',
      direction: 'support',
      distribution_plan: 'Share with our neighborhood association and local environmental groups.',
      parent_campaign_id: '4c3f0f9e-58a5-4f5e-9f2e-0d5cbe6f7a11',
      stage_goal: 'committee',
    });
    expect(result.success).toBe(false);
  });

  it('rejects an advocacy campaign missing direction', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Save Our Parks',
      description: 'A campaign to protect local parks from development.',
      issue_area: 'Environment',
      target_level: 'state',
      distribution_plan: 'Share with our neighborhood association and local environmental groups.',
    });
    expect(result.success).toBe(false);
  });

  it('rejects headline under 3 chars', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Hi',
      description: 'A campaign to protect local parks.',
      issue_area: 'Environment',
      target_level: 'state',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid target_level', () => {
    const result = createCampaignSchema.safeParse({
      headline: 'Save Parks',
      description: 'A campaign to protect local parks.',
      issue_area: 'Environment',
      target_level: 'local',
    });
    expect(result.success).toBe(false);
  });

  it('accepts a valid storytelling campaign (no issue_area / target_level / distribution_plan needed)', () => {
    const result = createCampaignSchema.safeParse({
      campaign_type: 'storytelling',
      headline: 'Share Your Housing Story',
      description: 'Tell us how the cost of housing has affected your family.',
      issue_area: '', // storytelling drops the issue picker; empty is allowed
      usage_tags: ['shared_with_legislators', 'included_in_reports'],
      edit_revoke_policy: 'Email us any time to edit or revoke your story.',
    });
    expect(result.success).toBe(true);
  });

  it('rejects a storytelling campaign missing usage_tags / edit_revoke_policy', () => {
    const result = createCampaignSchema.safeParse({
      campaign_type: 'storytelling',
      headline: 'Share Your Housing Story',
      description: 'Tell us how the cost of housing has affected your family.',
      issue_area: '',
      usage_tags: [],
    });
    expect(result.success).toBe(false);
  });
});

// --- generateCommentSchema ---

describe('generateCommentSchema', () => {
  it('accepts valid input', () => {
    const result = generateCommentSchema.safeParse({
      regulationTitle: 'Clean Air Standards',
      agency: 'EPA',
      position: 'support',
      senderName: 'Jane Doe',
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing regulationTitle', () => {
    const result = generateCommentSchema.safeParse({
      agency: 'EPA',
      position: 'support',
      senderName: 'Jane',
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid position', () => {
    const result = generateCommentSchema.safeParse({
      regulationTitle: 'Rule',
      agency: 'EPA',
      position: 'neutral',
      senderName: 'Jane',
    });
    expect(result.success).toBe(false);
  });
});

// --- profileUpdateSchema ---

describe('profileUpdateSchema', () => {
  it('accepts valid partial update', () => {
    const result = profileUpdateSchema.safeParse({ city: 'Austin' });
    expect(result.success).toBe(true);
  });

  it('rejects empty object (no fields)', () => {
    const result = profileUpdateSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('accepts valid zip format', () => {
    const result = profileUpdateSchema.safeParse({ zip: '78701' });
    expect(result.success).toBe(true);
  });

  it('rejects invalid zip format', () => {
    const result = profileUpdateSchema.safeParse({ zip: 'bad' });
    expect(result.success).toBe(false);
  });
});

// --- parseBody helper ---

describe('parseBody', () => {
  it('returns typed data on success', () => {
    const result = parseBody(chatRequestSchema, {
      messages: [{ role: 'user', content: 'Hi' }],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.messages).toHaveLength(1);
    }
  });

  it('returns error string on failure', () => {
    const result = parseBody(chatRequestSchema, { messages: 'not-array' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(typeof result.error).toBe('string');
      expect(result.error.length).toBeGreaterThan(0);
    }
  });
});

describe('createCampaignSchema: a sign-on letter', () => {
  const letter = 'Dear Chair Smith, we ask you to fund child care this session.';
  const base = {
    campaign_type: 'signon' as const,
    headline: 'Sign our letter on child care',
    description: 'Add your name to a letter asking for child care funding.',
    issue_area: '',
  };

  it('takes a letter and nothing else about officials', () => {
    const result = createCampaignSchema.safeParse({ ...base, letter_body: letter });
    expect(result.success).toBe(true);
  });

  it('needs the letter, in plain words', () => {
    const result = createCampaignSchema.safeParse(base);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((i) => i.message)).toContain('Write the letter people will sign');
  });

  it('rejects a letter that is only a few characters', () => {
    expect(createCampaignSchema.safeParse({ ...base, letter_body: 'Hi' }).success).toBe(false);
  });

  it('trims the letter and caps its length', () => {
    const ok = createCampaignSchema.safeParse({ ...base, letter_body: `  ${letter}  ` });
    expect(ok.success && ok.data.letter_body).toBe(letter);
    expect(createCampaignSchema.safeParse({ ...base, letter_body: 'x'.repeat(8001) }).success).toBe(false);
  });

  it('is accepted as an action under a campaign, with no level or position', () => {
    const result = createCampaignSchema.safeParse({
      ...base, letter_body: letter, parent_campaign_id: '4c3f0f9e-58a5-4f5e-9f2e-0d5cbe6f7a11',
    });
    expect(result.success).toBe(true);
  });

  it('does not ask a letter action for a letter', () => {
    const result = createCampaignSchema.safeParse({
      campaign_type: 'advocacy', headline: 'Save Our Parks', description: 'A campaign to protect local parks.',
      issue_area: 'Environment', target_level: 'federal', direction: 'support',
    });
    expect(result.success).toBe(true);
  });
});

describe('updateCampaignSchema: the letter', () => {
  it('takes a rewritten letter', () => {
    expect(updateCampaignSchema.safeParse({ letter_body: 'Dear Chair Smith, please fund child care.' }).success).toBe(true);
  });
  it('never takes an empty one', () => {
    expect(updateCampaignSchema.safeParse({ letter_body: '' }).success).toBe(false);
    expect(updateCampaignSchema.safeParse({ letter_body: null }).success).toBe(false);
  });
});
