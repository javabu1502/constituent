import { z } from 'zod';
import { LETTER_BODY_MIN, LETTER_BODY_MAX } from '@/lib/letter-body';
import { isPlaceholderUrl } from '@/lib/campaign-branding';
import { normalizeOpeningQuestion, OPENING_QUESTION_MAX } from '@/lib/opening-question';

// --- Shared sub-schemas ---

const officialSchema = z.object({
  name: z.string().min(1).max(200),
  lastName: z.string().max(100).optional(),
  stafferFirstName: z.string().max(100).optional(),
  bioguideId: z.string().max(20).optional(),
  title: z.string().min(1).max(200),
  party: z.string().min(1).max(50),
  state: z.string().min(1).max(50),
  level: z.enum(['federal', 'state']).optional(),
  district: z.string().max(20).optional(),
  // Stage campaigns: per-official message intent — thank a rep who's already
  // on the bill, persuade one who isn't.
  intent: z.enum(['persuade', 'thank']).optional(),
});

const addressSchema = z.object({
  street: z.string().min(1).max(200),
  city: z.string().min(1).max(100),
  state: z.string().min(1).max(50),
  zip: z.string().regex(/^\d{5}(-\d{4})?$/),
});

// --- Route schemas ---

export const generateMessageSchema = z.object({
  officials: z.array(officialSchema).min(1).max(20),
  issue: z.string().min(1).max(500),
  issueCategory: z.string().max(200).optional(),
  ask: z.string().min(1).max(1000),
  personalWhy: z.string().max(2000, 'Your personal story is too long. Please keep it under 2,000 characters.').optional(),
  senderName: z.string().min(1).max(200),
  address: addressSchema.optional(),
  contactMethod: z.enum(['email', 'phone']).optional(),
  tone: z.enum(['professional', 'personal', 'passionate']).optional(),
  revisionNote: z.string().max(500).optional(),
  existingMessage: z.string().max(10000).optional(),
  turnstileToken: z.string().optional(),
});

export const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        // 4000, the same as the campaign and story chats. At 2000 a dictated
        // first message was rejected and the person saw the raw validation text.
        content: z.string().min(1).max(4000, 'That message is too long. Please keep it under 4,000 characters.'),
      })
    )
    .min(1)
    .max(50),
  turnstileToken: z.string().optional(),
});

export const trackSendSchema = z.object({
  advocate_name: z.string().min(1).max(200),
  advocate_email: z.string().max(254).optional(),
  advocate_city: z.string().min(1).max(100),
  advocate_state: z.string().min(1).max(50),
  advocate_district: z.string().max(20).optional(),
  legislator_name: z.string().min(1).max(200),
  // 20 fit a bioguide id (C000127) and nothing else. A state legislator is
  // an ocd-person UUID at 47 characters and a local official is
  // "local:<geoid>:<slug>" at about 29, so every state and local send was
  // rejected with a 400 while the page said "Sent. Yours is now in the
  // count." Found 2026-11-06 from the refusals table after a Washington
  // state message never appeared.
  legislator_id: z.string().min(1).max(120),
  legislator_party: z.string().min(1).max(50),
  legislator_level: z.string().min(1).max(20),
  // A council member or a mayor has no chamber. Required, it rejected every
  // local send on its own, independently of the id length.
  legislator_chamber: z.string().max(40).optional(),
  issue_area: z.string().min(1).max(200),
  issue_subtopic: z.string().min(1).max(200),
  message_body: z.string().min(1).max(10000),
  delivery_method: z.enum(['email', 'phone', 'webform', 'cwc']),
  // Stage campaigns: whether this message thanked or tried to persuade.
  message_intent: z.enum(['persuade', 'thank']).optional(),
  // Must cover every status the clients emit (OfficialSendCard in
  // CampaignParticipate + OfficialCard in SendStep) — a value missing here
  // 400s the request, and the fire-and-forget clients drop that silently.
  delivery_status: z.enum([
    'drafted', 'sent', 'opened', 'copied', // legacy values, kept for compat
    'initiated', 'email_opened', 'email_copied',
    'form_opened', 'website_opened', 'called',
    // The constituent pressed "Send to Congress": the ONLY status that may
    // carry a cwc payload into the delivery queue (see shouldEnqueueCwc).
    'cwc_submitted',
    // "Send to Congress" for a non-CWC senator whose own contact form we file
    // (webform delivery). Also carries the cwc payload.
    'webform_submitted',
  ]),
  user_id: z.string().uuid().optional(),
  campaign_id: z.string().uuid().optional(),
  // Organization campaigns only. True means the sender saw the disclosure and
  // did not opt out. Absent means not shared.
  share_with_org: z.boolean().optional(),
  turnstileToken: z.string().optional(),
  // CWC delivery payload — present only when the client ran with
  // NEXT_PUBLIC_CWC_ENABLED and the recipient is a federal office. These
  // fields feed the send queue's delivery record; they are NOT written to
  // the messages table (the queue is service-role-only and needs the full
  // address for constituent verification + the XML payload).
  // The /contact router's decision that the matter is federal. Optional: the
  // server also derives one, and a campaign's comes from its own row.
  // A policy area a model chose at draft time. Validated against the 32 values on the server.
  loc_topic: z.string().max(80).optional(),
  federal_basis: z.object({ source: z.literal('router'), evidence: z.string().min(1).max(100) }).optional(),
  // The language the person used on the page. Only the confirmation email reads it.
  lang: z.enum(['en', 'es']).optional(),
  cwc: z
    .object({
      prefix: z.enum(['Mr.', 'Mrs.', 'Miss', 'Ms.', 'Dr.']),
      street: z.string().min(1).max(200),
      zip: z.string().regex(/^\d{5}(-\d{4})?$/),
      email: z.string().email().max(254),
      subject: z.string().min(6).max(500),
      stance: z.enum(['pro', 'con']).optional(),
      senate_class: z.number().int().min(1).max(3).optional(),
    })
    .optional(),
});

// The organization's own first question for a letter campaign or action.
// Stored in campaigns.story_prompt for letter campaigns (see opening-question.ts).
const openingQuestionField = z
  .string()
  .trim()
  .refine((v) => !/[\r\n]/.test(v), 'Use one line')
  .transform((v) => normalizeOpeningQuestion(v))
  .refine((v) => v === null || v.length <= OPENING_QUESTION_MAX, `Keep it to ${OPENING_QUESTION_MAX} characters`)
  .nullish();


export const createCampaignSchema = z.object({
  campaign_type: z.enum(['advocacy', 'storytelling', 'signon', 'topic']).default('advocacy'),
  visibility: z.enum(['public', 'unlisted']).optional(),
  language: z.enum(['en', 'es']).default('en'),
  headline: z.string().min(3).max(100),
  description: z.string().min(10).max(500),
  // Required for advocacy (enforced in superRefine); storytelling omits it and the
  // story prompt defines the topic, so an empty string is accepted here.
  issue_area: z.string().max(200),
  issue_subtopic: z.string().max(200).nullish(),
  // Advocacy fields
  target_level: z.enum(['federal', 'state', 'both', 'local']).optional(),
  // Directional stance for advocacy campaigns (one way only, chosen at creation).
  // null is an action that takes no position on its own bill.
  direction: z.enum(['support', 'oppose']).nullish(),
  message_template: z.string().max(2000).nullish(),
  // One sentence saying what the official should DO. Null falls back to the
  // sentence stage_goal implies (src/lib/campaign-ask.ts), so existing
  // campaigns are unchanged.
  ask: z.string().trim().max(300).nullish(),
  talking_points_coverage: z.enum(['all', 'fit']).optional(),
  social_toolkit: z.boolean().optional(),
  social_tag: z.string().trim().max(60).nullish(),
  distribution_plan: z.string().max(1000).nullish(),
  // Optional related bill (federal or state) — all-or-nothing, resolved client-side
  bill_level: z.enum(['federal', 'state']).optional(),
  bill_state: z.string().length(2).optional(),
  bill_ref: z.string().max(60).optional(),
  bill_title: z.string().max(500).optional(),
  bill_url: z.string().max(1000).optional(),
  // Sign-on letters: the one letter every signer puts their name to. Required
  // for a sign-on action (superRefine), ignored for every other type.
  letter_body: z.string().trim().max(LETTER_BODY_MAX).nullish(),
  // Storytelling fields
  story_prompt: z.string().max(2000).nullish(),
  opening_question: openingQuestionField,
  usage_statement: z.string().max(3000).nullish(),
  usage_tags: z.array(z.string().max(60)).max(20).optional(),
  attribution_options: z.array(z.enum(['named', 'first_name_only', 'anonymous'])).optional(),
  edit_revoke_policy: z.string().max(2000).nullish(),
  // Up to 3 optional questions asked AFTER a story is written. Every one is
  // skippable: the storytelling flow is trauma-informed and must not become
  // a form. Answers go to story_question_answers, never into the body.
  story_questions: z
    .array(z.object({ id: z.string().min(1).max(64), text: z.string().trim().min(3).max(200) }))
    .max(3)
    .nullish(),
  recipient_email: z.string().email().max(200).nullish(),
  // White-label branding — honored only for unlisted campaigns (the route
  // drops these for public ones). Logo URL must point at our storage bucket
  // (verified in the route), never an arbitrary host.
  org_name: z.string().max(120).nullish(),
  org_url: z.string().url().max(300).nullish(),
  org_logo_url: z.string().url().max(500).nullish(),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #6A39C9').nullish(),
  custom_domain: z
    .string()
    .max(253)
    .regex(/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i, 'Enter a bare domain like action.yourorg.org')
    .nullish(),
  // Where a supporter goes after acting, so the organization's own analytics
  // record the conversion on their own domain. Shape only here; the host is
  // checked against this campaign's org_url / custom_domain by
  // checkRedirectTarget() in the route, which is what stops an open redirect.
  redirect_url: z
    .string()
    .url()
    .max(500)
    .startsWith('https://', 'The address must start with https://')
    .nullish(),
  // Stage campaigns: this campaign is one step of a parent initiative's
  // legislative journey. Parent ownership + one-level nesting enforced in the
  // route; committee stages carry the committee to target.
  parent_campaign_id: z.string().uuid().optional(),
  stage_goal: z.enum(['cosponsor', 'committee', 'floor_house', 'floor_senate', 'thank_you', 'custom']).optional(),
  // Congressional thomas_id (HSIF) or a state committee uuid; state committees
  // also send target_committee_state so the route knows which roster to check.
  target_committee: z
    .string()
    .regex(/^([HS][A-Z]{3}\d{0,2}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, 'Unknown committee id')
    .optional(),
  target_committee_state: z.string().length(2).optional(),
  // Narrow targeting beyond level: a hand-picked officials list (ids matched
  // against each participant's resolved reps) or a party+chamber slice.
  // At most one of committee / officials / party applies.
  target_officials: z
    .array(
      z.object({
        id: z.string().min(1).max(60),
        name: z.string().min(1).max(120),
        level: z.enum(['federal', 'state']),
        state: z.string().length(2),
      })
    )
    .min(1)
    .max(100)
    .optional(),
  target_party: z
    .object({
      party: z.enum(['D', 'R', 'I']),
      chamber: z.enum(['house', 'senate', 'both']),
      level: z.enum(['federal', 'state']),
      state: z.string().length(2).optional(),
    })
    .optional(),
  /**
   * Addresses the organization names itself: a committee inbox, a
   * commission's comment address, a clerk who takes testimony.
   *
   * Nobody publishes these in a form we can fetch. Of 2,699 state committees
   * and 49 federal ones on file, not one carries an email. An organization
   * running a campaign about a committee already knows the address, so it
   * supplies it rather than waiting for us to find all of them.
   *
   * These always take the email path and never CWC, which is
   * constituent-to-seat and has no shape for an address somebody typed.
   */
  extra_recipients: z
    .array(
      z.object({
        name: z.string().trim().min(2).max(120),
        title: z.string().trim().max(120).optional(),
        email: z.string().trim().email().max(200),
      }),
    )
    .max(10)
    .optional(),
  // Committee actions: 'always' (default) or 'when_no_member'.
  recipients_mode: z.enum(['always', 'when_no_member']).optional(),
  // Stage creation: email everyone who already acted on the initiative.
  notify_supporters: z.boolean().optional(),
}).superRefine((data, ctx) => {
  const modes = [data.target_committee, data.target_officials, data.target_party].filter(Boolean).length;
  if (modes > 1) {
    ctx.addIssue({ code: 'custom', path: ['target_officials'], message: 'Pick one targeting mode: committee, specific officials, or party' });
  }
  if ((data.target_officials || data.target_party) && data.campaign_type === 'storytelling') {
    ctx.addIssue({ code: 'custom', path: ['target_officials'], message: 'Targeting applies to advocacy campaigns' });
  }
  if (data.stage_goal && !data.parent_campaign_id) {
    ctx.addIssue({ code: 'custom', path: ['stage_goal'], message: 'An action goal needs a campaign to belong to' });
  }
  if (data.stage_goal === 'committee' && !data.target_committee) {
    ctx.addIssue({ code: 'custom', path: ['target_committee'], message: 'Committee actions must name the committee to target' });
  }
  if (data.target_committee && data.stage_goal !== 'committee') {
    ctx.addIssue({ code: 'custom', path: ['target_committee'], message: 'Committee targeting is only for committee actions' });
  }
  if (data.target_committee_state && !data.target_committee) {
    ctx.addIssue({ code: 'custom', path: ['target_committee_state'], message: 'A committee state requires a committee' });
  }
  if (data.campaign_type === 'topic') {
    // A campaign holds actions and has no flow of its own, so it is never a
    // child and carries none of the fields that belong to an action.
    const actionOnly: Array<keyof typeof data> = [
      'parent_campaign_id', 'stage_goal', 'target_committee', 'target_committee_state', 'target_officials',
      'target_party', 'extra_recipients', 'recipients_mode', 'notify_supporters', 'message_template', 'ask',
      'story_prompt', 'opening_question', 'usage_statement', 'usage_tags', 'attribution_options', 'edit_revoke_policy',
      'story_questions', 'recipient_email', 'talking_points_coverage', 'distribution_plan', 'redirect_url', 'social_tag',
    ];
    for (const key of actionOnly) {
      if (data[key] !== undefined && data[key] !== null) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: key === 'parent_campaign_id' ? 'A campaign cannot belong to another campaign' : 'This setting belongs to an action, not to a campaign',
        });
      }
    }
    return;
  }
  if (data.campaign_type === 'signon') {
    // Supporters sign this text as written, so it has to exist. The issue area,
    // the level and a position are not asked: nothing is sent to an office on
    // a person's behalf, so none of them changes what the signer agrees to.
    if (!data.letter_body || data.letter_body.length < LETTER_BODY_MIN) {
      ctx.addIssue({ code: 'custom', path: ['letter_body'], message: 'Write the letter people will sign' });
    }
    return;
  }
  if (data.campaign_type === 'storytelling') {
    if (!data.usage_tags || data.usage_tags.length < 1) {
      ctx.addIssue({ code: 'custom', path: ['usage_tags'], message: 'Select at least one way you’d like to use these stories' });
    }
  } else {
    // Actions inherit the parent campaign's issue area; only standalone
    // campaigns pick one.
    if ((!data.issue_area || data.issue_area.trim().length < 1) && !data.parent_campaign_id) {
      ctx.addIssue({ code: 'custom', path: ['issue_area'], message: 'Issue area is required' });
    }
    if (!data.target_level) {
      ctx.addIssue({ code: 'custom', path: ['target_level'], message: 'Target level is required' });
    }
    // Stages inherit the parent's direction — a thank-you or cosponsor stage
    // can't take a different position than its own initiative.
    if (!data.direction && !data.parent_campaign_id) {
      ctx.addIssue({ code: 'custom', path: ['direction'], message: 'Choose whether the campaign supports or opposes' });
    }
    // distribution_plan is no longer collected (dropped from the form
    // 2026-09-18); the column stays for campaigns that have one.
  }
});

// Campaign edits: same per-field rules as creation, but everything optional —
// the route merges changes onto the existing row. Nullable fields use null to
// clear. Stage/parent structure and campaign_type are not editable.
export const updateCampaignSchema = z
  .object({
    language: z.enum(['en', 'es']).optional(),
    headline: z.string().min(3).max(100).optional(),
    description: z.string().min(10).max(500).optional(),
    issue_area: z.string().max(200).optional(),
    issue_subtopic: z.string().max(200).nullish(),
    target_level: z.enum(['federal', 'state', 'both']).optional(),
    // null clears the position (a campaign that takes none).
    direction: z.enum(['support', 'oppose']).nullish(),
    message_template: z.string().max(2000).nullish(),
    // Sign-on letters only. It can be rewritten, never emptied.
    letter_body: z.string().trim().min(LETTER_BODY_MIN).max(LETTER_BODY_MAX).optional(),
  talking_points_coverage: z.enum(['all', 'fit']).optional(),
  social_toolkit: z.boolean().optional(),
  social_tag: z.string().trim().max(60).nullish(),
    distribution_plan: z.string().min(10).max(1000).optional(),
    bill_level: z.enum(['federal', 'state']).nullish(),
    bill_state: z.string().length(2).nullish(),
    bill_ref: z.string().max(60).nullish(),
    bill_title: z.string().max(500).nullish(),
    bill_url: z.string().max(1000).nullish(),
    // An action only: go back to the campaign's bill (copy it again).
    use_campaign_bill: z.boolean().optional(),
    story_prompt: z.string().max(2000).nullish(),
    opening_question: openingQuestionField,
    usage_statement: z.string().max(3000).nullish(),
    usage_tags: z.array(z.string().max(60)).max(20).optional(),
    org_name: z.string().max(120).nullish(),
    org_url: z.string().url().max(300).nullish(),
    org_logo_url: z.string().url().max(500).nullish(),
    brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #6A39C9').nullish(),
    // Both of these were missing, so the edit form sent them and the schema
    // dropped them: an organization changed its ask or its thank-you
    // redirect, saved, and nothing happened. The route must run
    // checkRedirectTarget on redirect_url exactly as creation does, or
    // allowing it here turns a silent bug into an open redirect.
    ask: z.string().trim().max(300).nullish(),
    redirect_url: z
      .string()
      .url()
      .max(500)
      .startsWith('https://', 'The address must start with https://')
      .nullish(),
    custom_domain: z
      .string()
      .max(253)
      .regex(/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i, 'Enter a bare domain like action.yourorg.org')
      .nullish(),
    // Extra inboxes ride in target_filter.recipients. An empty list clears them.
    extra_recipients: z
      .array(
        z.object({
          name: z.string().trim().min(2).max(120),
          title: z.string().trim().max(120).optional(),
          email: z.string().trim().email().max(200),
        }),
      )
      .max(10)
      .optional(),
    // Committee actions: when the added addresses get the letter.
    recipients_mode: z.enum(['always', 'when_no_member']).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field is required',
  });

export const storyChatSchema = z.object({
  campaignSlug: z.string().min(1).max(120),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(4000),
      })
    )
    .min(1)
    .max(60),
  turnstileToken: z.string().optional(),
});

// Guided chat on an advocacy campaign's participation flow; same shape as
// the story chat plus the participant's stance.
export const campaignChatSchema = z.object({
  surface: z.enum(['page', 'embed', 'custom']).optional(),
  stance: z.enum(['support', 'oppose', 'undecided']).optional(),
  campaignSlug: z.string().min(1).max(120),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(4000),
      })
    )
    .min(1)
    .max(60),
  /** Sentences an earlier guide reply withheld from the letter (an accusation); the client sends them back so the guide never reads them. */
  withheld: z.array(z.string().min(1).max(1000)).max(20).optional(),
  turnstileToken: z.string().optional(),
});

// Compose accepts an optional revision: the storyteller's current draft plus
// a plain-language edit request ("make it shorter", "mention my daughter").
export const storyComposeSchema = storyChatSchema.extend({
  currentTitle: z.string().max(120).optional(),
  currentBody: z.string().max(8000).optional(),
  revisionNote: z.string().min(3).max(500).optional(),
});

export const submitStorySchema = z.object({
  campaignSlug: z.string().min(1).max(120),
  title: z.string().max(120).nullish(),
  body: z.string().min(20).max(8000),
  // Written for the organization; the storyteller saw and could edit both.
  summary: z.string().max(400).nullish(),
  pull_quote: z.string().max(300).nullish(),
  attribution_level: z.enum(['named', 'first_name_only', 'anonymous']),
  storyteller_name: z.string().max(200).nullish(),
  // Which uses the storyteller is OK with (their choice, not the creator's).
  // Zero is allowed: sharing with the organization for reading only.
  granted_uses: z.array(z.string().max(60)).min(0).max(20),
  // Answers to the campaign's optional questions. Only ones they filled in;
  // a blank is a skip. question_text is sent and stored verbatim so a later
  // edit to the campaign cannot change what they were answering.
  question_answers: z
    .array(z.object({
      question_id: z.string().min(1).max(64),
      question_text: z.string().trim().min(1).max(200),
      answer: z.string().trim().min(1).max(500),
    }))
    .max(3)
    .optional(),
  // Explicit checkbox: share this story with the campaign's organization.
  consent_usage: z.literal(true),
  consent_truthful: z.literal(true),
  // 18 or older, or a parent/guardian sharing a family experience.
  consent_adult: z.literal(true),
  // Preview mode: apply attribution and return the text the organization
  // would receive, without saving anything.
  preview: z.boolean().optional(),
  // Anonymous only: the body is exactly the redacted text the storyteller
  // reviewed on the preview step (possibly hand-edited). The server stores it
  // as given and does not run the model redaction a second time.
  //
  // Honoured ONLY alongside a `preview_token` that verifies. The flag by
  // itself is a claim from the browser, and this route is public, so on its
  // own it let a single POST store an unredacted body labelled anonymous.
  preview_confirmed: z.boolean().optional(),
  /** Returned by the preview call. Proves the redaction pass ran. */
  preview_token: z.string().max(64).optional(),
  /** The exact text the preview returned, when the storyteller then edited
   *  it. The token is checked against this, and `body` is what gets stored. */
  previewed_body: z.string().max(10000).optional(),
  turnstileToken: z.string().optional(),
  // Storytelling persistence: the story is saved to the campaign organizer's
  // dashboard by default; `store: false` is the storyteller's opt-out. City/
  // state are sent only when location sharing is on; email is optional contact.
  store: z.boolean().default(true),
  city: z.string().max(100).nullish(),
  state: z.string().max(50).nullish(),
  storyteller_email: z.string().email().max(254).nullish(),
  // Representatives matched from the storyteller's address at submit time.
  // Sent only when location sharing is on (the consent covers "city, state,
  // and representatives") and never for anonymous attribution.
  shared_reps: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        title: z.string().max(120).nullish(),
        level: z.enum(['federal', 'state', 'local']),
        chamber: z.string().max(20).nullish(),
        party: z.string().max(60).nullish(),
        state: z.string().max(50).nullish(),
      })
    )
    .max(30)
    .nullish(),
});

export const generateCommentSchema = z.object({
  regulationTitle: z.string().min(1).max(500),
  agency: z.string().min(1).max(200),
  abstract: z.string().max(2000).nullable().optional(),
  position: z.enum(['support', 'oppose', 'concerns']),
  personalStory: z.string().max(2000).optional(),
  keyPoints: z.string().max(2000).optional(),
  senderName: z.string().min(1).max(200),
  turnstileToken: z.string().optional(),
});

/** Opt-in signature asking a non-participating Senate office to join CWC. */
export const cwcAdoptionSignatureSchema = z.object({
  senator_id: z.string().min(1).max(20),
  senator_name: z.string().min(1).max(200),
  state: z.string().length(2),
  office_code: z.string().regex(/^S[A-Z]{2}0[1-3]$/).optional(),
  name: z.string().min(2).max(200),
  email: z.string().email().max(254),
  city: z.string().max(100).optional(),
  zip: z.string().regex(/^\d{5}(-\d{4})?$/).optional(),
  source: z.enum(['contact', 'campaign']),
  campaign_id: z.string().uuid().optional(),
  turnstileToken: z.string().optional(),
});

export const messageFeedbackSchema = z.object({
  messageHash: z.string().min(1).max(100),
  officialName: z.string().min(1).max(200),
  officialParty: z.string().max(50).optional(),
  issueCategory: z.string().max(200).optional(),
  tone: z.string().max(50).optional(),
  contactMethod: z.string().max(20).optional(),
  rating: z.enum(['positive', 'negative']),
});

// Compose-step enrichment: after a supporter writes why they care, the AI
// asks 1-4 very short questions to draw out concrete detail. Distinct from
// generateFollowUpSchema below, which drafts follow-up MESSAGES to officials.
export const followUpQuestionsSchema = z.object({
  headline: z.string().min(1).max(200),
  language: z.enum(['en', 'es']).optional(),
  stance: z.enum(['support', 'oppose', 'undecided']).optional(),
  // Empty is valid: no story yet means the questions become gentle starters.
  personalWhy: z.string().max(2000, 'Your personal story is too long. Please keep it under 2,000 characters.'),
});

export const generateFollowUpSchema = z.object({
  originalMessageId: z.string().uuid(),
  followUpType: z.enum(['no_response', 'thank_you']),
  senderName: z.string().min(1).max(200),
  additionalContext: z.string().max(1000).optional(),
  turnstileToken: z.string().optional(),
});

export const profileUpdateSchema = z
  .object({
    street: z.string().min(1).max(200).optional(),
    city: z.string().min(1).max(100).optional(),
    state: z.string().min(1).max(50).optional(),
    zip: z.string().regex(/^\d{5}(-\d{4})?$/).optional(),
    representatives: z.unknown().optional(),
    local_officials: z.unknown().optional(),
    // Account-level org identity (defaults for campaign branding). Null clears.
    org_name: z.string().trim().max(120).nullable().optional(),
    org_url: z
      .string()
      .trim()
      .url()
      .max(300)
      .refine((v) => !isPlaceholderUrl(v), 'Enter your organization\'s real website, not an example address.')
      .nullable()
      .optional(),
    org_about: z.string().trim().max(1000).nullable().optional(),
    org_logo_url: z.string().max(500).nullable().optional(),
    brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field is required',
  });

export const campaignParticipateSchema = z.object({
  participant_name: z.string().min(1).max(200),
  // Collected on org campaigns (with notice) for advance-the-campaign emails.
  participant_email: z.string().email().max(254).nullish(),
  participant_city: z.string().min(1).max(100),
  participant_state: z.string().min(1).max(50),
  messages_sent: z.number().int().min(0).max(20).optional(),
  // Reader-poll stance: stored on the action row (never exposed individually)
  // and rolled up into public aggregate counters.
  stance: z.enum(['support', 'oppose', 'undecided']).optional(),
  // Set on follow-up calls when the same participant engages another
  // official: bumps that row's messages_sent + the public action count
  // instead of inserting a second participant row (stance counted once).
  action_id: z.string().uuid().optional(),
  turnstileToken: z.string().optional(),
});

// --- Helper ---

type ParseSuccess<T> = { success: true; data: T };
type ParseError = { success: false; error: string };

/**
 * "Join the campaign": an organization's supporter sign-up.
 *
 * The street address is required and not cosmetic. The list exists so an org
 * can say "40 supporters in Assembly District 24", and ZIP codes cross
 * district lines, so a ZIP-only signup would produce district counts that
 * are confidently wrong.
 */
export const orgJoinSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  street: z.string().trim().min(3).max(200),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().length(2),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code. ZIP+4 is welcome.'),
  // The exact words the person agreed to, stored with the row.
  consentText: z.string().trim().max(500).optional(),
  turnstileToken: z.string().optional(),
});

/**
 * Putting your name to a sign-on letter.
 *
 * The street address is required rather than optional, unlike most forms
 * here, because the whole value of the letter to an office is that the
 * signers demonstrably live in the district. A signature with no address is
 * a name on the internet.
 */
export const signonSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  street: z.string().trim().min(3).max(200),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().length(2),
  zip: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code. ZIP+4 is welcome.'),
  /** Optional line in the signer's own words, shown to the office with their name. */
  personalNote: z.string().trim().max(600).optional(),
  /** The public page only. Sharing with the lawmaker and the org is a condition of signing. */
  showNamePublicly: z.boolean().default(false),
  /** The exact words the person agreed to, stored with the row. */
  consentText: z.string().trim().max(500).optional(),
  turnstileToken: z.string().optional(),
});

export function parseBody<T>(
  schema: z.ZodType<T>,
  data: unknown
): ParseSuccess<T> | ParseError {
  const result = schema.safeParse(data);
  if (result.success) {
    return { success: true, data: result.data };
  }
  // Routes return this error string directly to the client, so custom schema
  // messages written as full sentences (ending in '.') are shown as-is;
  // zod's default messages keep the field path so failures stay debuggable.
  const message = result.error.issues
    .map((i) => (i.message.endsWith('.') ? i.message : `${i.path.join('.')}: ${i.message}`))
    .join('; ');
  return { success: false, error: message };
}
