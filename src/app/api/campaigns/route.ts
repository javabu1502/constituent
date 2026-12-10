import { NEEDS_GENERAL_ACTION, NEEDS_GENERAL_ACTION_MESSAGE } from '@/lib/general-action';
import { fetchGeneralAction } from '@/lib/general-action-server';
import { realOrgUrl } from '@/lib/campaign-branding';
import { NextRequest, NextResponse } from 'next/server';
import { normalizeAsk } from '@/lib/campaign-ask';
import { checkRedirectTarget } from '@/lib/redirect-target';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveOrgContext, canActForCampaign } from '@/lib/org-context';
import { createCampaignSchema, parseBody } from '@/lib/schemas';
import { profileLimiter, getClientIp } from '@/lib/rate-limit';
import { sendAdminNotification } from '@/lib/resend';
import { getCommitteeMembers } from '@/lib/committees';
import { sendStageAdvanceEmails } from '@/lib/campaign-updates';
import { revalidateCampaignViews } from '@/lib/revalidate-campaign';
import { getStateCommitteeMembers } from '@/lib/state-committees';
import { billColumns, targetLevelForBill } from '@/lib/action-bill';
import { errInfo, dbErr } from '@/lib/safe-log';
import { normalizeSocialTag } from '@/lib/social-draft';

function escapeHtml(str: string | null | undefined): string {
  return (str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function randomSuffix(): string {
  return Math.random().toString(36).substring(2, 8);
}

export const maxDuration = 60; // stage creation may fan out supporter emails

/**
 * POST /api/campaigns
 * Create a new campaign (auth required)
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const ip = getClientIp(request);
  const { success, retryAfter } = profileLimiter.check(ip);
  if (!success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  }

  // Campaigns are run by advocacy organizations; constituent accounts use the
  // contact/story flows instead. Org identity fields become the campaign's
  // branding — the form no longer collects branding per campaign.
  // A teammate acts for their organization, so the organization's profile is
  // the one that decides this, and the one whose branding the campaign takes.
  const { data: creatorProfile } = await createAdminClient()
    .from('profiles')
    .select('account_type, org_name, org_url, org_logo_url, brand_color')
    .eq('user_id', (await resolveOrgContext(user.id)).orgUserId)
    .single();
  if (creatorProfile?.account_type !== 'organization') {
    return NextResponse.json(
      { error: 'Campaign creation is available to advocacy organization accounts' },
      { status: 403 }
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = parseBody(createCampaignSchema, raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const {
    campaign_type, language, headline, description, issue_area, issue_subtopic,
    target_level, direction, message_template, talking_points_coverage, distribution_plan, social_toolkit, social_tag,
    bill_level, bill_state, bill_ref, bill_title, bill_url,
    story_prompt, opening_question, usage_statement, usage_tags, attribution_options, edit_revoke_policy, recipient_email,
    ask, story_questions,
    org_name, org_url, org_logo_url, brand_color, custom_domain, redirect_url,
    parent_campaign_id, stage_goal, target_committee, target_committee_state, notify_supporters,
    target_officials, target_party, extra_recipients, recipients_mode, letter_body,
  } = parsed.data;

  const isStory = campaign_type === 'storytelling';
  const isSignon = campaign_type === 'signon';
  // Only a letter action writes to officials, so only it has a place on the
  // bill's journey, a goal, or the advance email.
  const isLetterAction = !isStory && !isSignon;
  const isTopic = campaign_type === 'topic';
  const slug = slugify(headline).slice(0, 50) + '-' + randomSuffix();

  // Actions under a campaign: verify the parent before anything is written.
  // Only the parent's organization can add actions, and nesting is one level
  // deep: an action cannot grow actions of its own. A parent is a letter
  // campaign or a campaign made of actions, and is not an official weigh-in.
  let parent: { target_level: string | null; language: string | null; bill_level: string | null; bill_state: string | null; bill_ref: string | null; bill_title: string | null; bill_url: string | null; issue_area: string | null; issue_subtopic: string | null; direction: string | null; message_template: string | null; talking_points_coverage: string | null; slug: string; headline: string; org_name: string | null } | null = null;
  if (parent_campaign_id) {
    const { data: parentRow } = await createAdminClient()
      .from('campaigns')
      .select('creator_id, org_user_id, parent_campaign_id, campaign_type, is_official, target_level, language, bill_level, bill_state, bill_ref, bill_title, bill_url, issue_area, issue_subtopic, direction, message_template, talking_points_coverage, slug, headline, org_name')
      .eq('id', parent_campaign_id)
      .single();
    if (!parentRow) {
      return NextResponse.json({ error: 'Parent campaign not found' }, { status: 404 });
    }
    if (!(await canActForCampaign(user.id, parentRow))) {
      return NextResponse.json({ error: 'Only the campaign owner can add actions' }, { status: 403 });
    }
    if (parentRow.parent_campaign_id) {
      return NextResponse.json({ error: 'An action cannot have actions of its own' }, { status: 400 });
    }
    if (parentRow.is_official) {
      return NextResponse.json({ error: 'Official weigh-ins cannot have actions added' }, { status: 400 });
    }
    if (parentRow.campaign_type !== 'advocacy' && parentRow.campaign_type !== 'topic') {
      return NextResponse.json({ error: 'Actions can only be added to a letter campaign' }, { status: 400 });
    }
    // The first letter action has to be one every supporter can use. A narrow
    // one (named officials, one party, a committee with no address) turns
    // away everyone those officials do not represent, and they need somewhere
    // to write. See general-action.ts.
    const narrow =
      campaign_type === 'advocacy' &&
      !!(target_committee || target_officials || target_party) &&
      !(extra_recipients ?? []).some((r) => r.email);
    if (narrow) {
      if (!(await fetchGeneralAction(createAdminClient(), parent_campaign_id))) {
        return NextResponse.json({ error: NEEDS_GENERAL_ACTION_MESSAGE, code: NEEDS_GENERAL_ACTION }, { status: 400 });
      }
    }
    // A letter action takes its campaign's position, or brings one when the
    // campaign has none.
    // An action about its own bill may take no position (direction: null).
    const ownBillRequest = !!bill_ref && !!bill_level && campaign_type !== 'storytelling';
    if (campaign_type === 'advocacy' && !direction && !parentRow.direction && !(ownBillRequest && direction === null)) {
      return NextResponse.json({ error: 'Choose a position for this letter action' }, { status: 400 });
    }
    if (target_committee) {
      const roster = target_committee_state
        ? getStateCommitteeMembers(target_committee_state, target_committee)
        : getCommitteeMembers(target_committee).map((m) => m.bioguide);
      if (roster.length === 0) {
        return NextResponse.json({ error: 'Unknown committee' }, { status: 400 });
      }
    }
    parent = parentRow;
  }

  // An action may be about a bill of its own. It writes to the legislature
  // that bill belongs to: a federal bill to Congress, a state bill to that
  // state. With no bill in the request it takes its campaign's bill.
  const ownBill = parent && !isStory && bill_ref && bill_level
    ? billColumns({ bill_level, bill_state, bill_ref, bill_title, bill_url })
    : null;
  if (ownBill) {
    if (ownBill.bill_level === 'state' && !ownBill.bill_state) {
      return NextResponse.json({ error: 'A state bill needs its state' }, { status: 400 });
    }
    if (target_committee) {
      const committeeState = target_committee_state?.toUpperCase() ?? null;
      const fits = ownBill.bill_level === 'state' ? committeeState === ownBill.bill_state?.toUpperCase() : !committeeState;
      if (!fits) {
        return NextResponse.json({ error: 'The committee must belong to the legislature of the bill for this action' }, { status: 400 });
      }
    }
  }

  // User-created campaigns are ALWAYS unlisted (link-only): never in the
  // public directory, never promoted. Official/public is a curated flag set
  // only by My Democracy, separate from approval. Branding is available to
  // every user campaign; the logo must live in OUR storage bucket.
  const logoPrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/campaign-logos/`;
  const safeLogoUrl = org_logo_url && org_logo_url.startsWith(logoPrefix) ? org_logo_url : null;
  // Body values (admin scripts) win; otherwise the org's profile identity
  // applies automatically. Profile logo URLs were bucket-checked at save time.
  const branding = {
    org_name: org_name?.trim() || creatorProfile.org_name || null,
    org_url: realOrgUrl(org_url || creatorProfile.org_url || null),
    org_logo_url: safeLogoUrl || creatorProfile.org_logo_url || null,
    brand_color: brand_color || creatorProfile.brand_color || null,
    custom_domain: custom_domain?.toLowerCase() || null,
  };

  // The schema checked the redirect's shape, not whose site it points at.
  // Without this, every campaign page is an open redirect: a link that reads
  // as mydemocracy.app and lands anywhere. The host has to be one this
  // organization has already told us is theirs.
  let safeRedirectUrl: string | null = null;
  if (redirect_url) {
    const check = checkRedirectTarget(redirect_url, {
      orgUrl: branding.org_url,
      customDomain: branding.custom_domain,
    });
    if (!check.ok) {
      return NextResponse.json({ error: check.reason }, { status: 400 });
    }
    safeRedirectUrl = check.url;
  }

  const admin = createAdminClient();
  const { data: campaign, error } = await admin
    .from('campaigns')
    .insert({
      creator_id: user.id,
      // The organization owns the campaign; creator_id stays the author, so a
      // four-person team still records who made each one.
      org_user_id: (await resolveOrgContext(user.id)).orgUserId,
      slug,
      campaign_type,
      // All user-created campaigns are unlisted; is_official stays false.
      visibility: 'unlisted',
      // Orgs are hand-approved at the account level (Jared, 09-18), so their
      // campaigns launch live. Review moved from per-campaign to per-org.
      approval_status: 'approved',
      approved_at: new Date().toISOString(),
      headline,
      description,
      // An action speaks the language of the campaign it belongs to.
      language: parent?.language || language || 'en',
      // Actions carry the campaign's issue; it is set once on the parent.
      // NOT NULL in the database. The form only requires one when the
      // campaign reaches Congress (it sets the Library of Congress topic), so
      // everything else needs a fallback rather than a failed insert.
      issue_area: parent ? parent.issue_area : issue_area || 'Other',
      issue_subtopic: parent ? parent.issue_subtopic : issue_subtopic || null,
      // A sign-on action lists its signers by the same chambers as its campaign.
      target_level: isStory
        ? 'federal'
        : isTopic
          // A bill decides the level. With no bill, the organization says who
          // the campaign writes to. It used to be Congress every time, so a
          // state budget ask with no bill number could not be made.
          ? (bill_level ? (bill_level === 'state' ? 'state' : 'federal') : target_level === 'state' ? 'state' : 'federal')
          : ownBill
            ? targetLevelForBill(ownBill)
            : isSignon
              ? (parent?.target_level || target_level || (bill_level === 'state' ? 'state' : 'federal'))
              : target_level,
      // Stages inherit position and talking points from the parent unless
      // they bring their own (talking points usually DO change per stage).
      // An action on its own bill has its own position (none is allowed).
      // Otherwise it follows its campaign's, or brings one when the campaign has none.
      direction: isStory
        ? null
        : ownBill
          ? (direction === undefined ? parent?.direction ?? null : direction)
          : (parent?.direction || direction || null),
      message_template: isStory || isSignon ? null : (message_template || parent?.message_template || null),
      // An action with its own points chooses its own coverage; one that reuses
      // the parent's points reuses the parent's coverage too.
      talking_points_coverage: isStory ? 'all' : !message_template && parent?.message_template ? (parent.talking_points_coverage === 'fit' ? 'fit' : 'all') : (talking_points_coverage || 'all'),
      distribution_plan: isStory || isSignon ? null : distribution_plan,
      // Posts are written from talking points, so only a letter action has them.
      social_toolkit: !isStory && !isSignon && campaign_type !== 'topic' && social_toolkit === true,
      social_tag: isStory || isSignon ? null : normalizeSocialTag(social_tag),
      // Stages inherit the parent's bill unless they set their own.
      // An action with a bill of its own keeps that one, whole. Otherwise it
      // takes its campaign's bill, whole: never a mix of the two.
      ...(isStory
        ? { bill_level: null, bill_state: null, bill_ref: null, bill_title: null, bill_url: null }
        : parent
          ? billColumns(ownBill ?? parent)
          : {
              bill_level: bill_level || null,
              // A campaign to one state's legislature keeps its state with or without a bill.
              bill_state: bill_level === 'state' || (isTopic && !bill_level && target_level === 'state') ? (bill_state || null) : null,
              bill_ref: bill_ref || null,
              bill_title: bill_title || null,
              bill_url: bill_url || null,
            }),
      // An action under a state campaign with no bill stays in that state.
      ...(parent && !ownBill && !isStory && !parent.bill_level && parent.target_level === 'state' && parent.bill_state
        ? { bill_state: parent.bill_state }
        : {}),
      parent_campaign_id: parent_campaign_id || null,
      // Only a letter action has a place on the bill's journey.
      stage_goal: parent_campaign_id && isLetterAction ? (stage_goal || 'custom') : null,
      // The letter signers put their name to. Null for every other type.
      letter_body: isSignon ? letter_body : null,
      // Addresses the organization named itself ride alongside whichever
      // targeting mode was chosen, rather than being a mode of their own: a
      // campaign can write to a committee's members AND to its inbox.
      target_filter: isSignon ? null : (() => {
        const base = target_committee
          ? { type: 'committee', committee_id: target_committee, ...(target_committee_state ? { state: target_committee_state.toUpperCase() } : {}) }
          : target_officials
            ? { type: 'officials', officials: target_officials }
            : target_party
              ? { type: 'party', ...target_party }
              : null;
        const extras = (extra_recipients ?? []).filter((r) => r.email);
        if (extras.length === 0) return base;
        return {
          ...(base ?? {}),
          recipients: extras,
          ...(target_committee && recipients_mode === 'when_no_member' ? { recipients_mode: 'when_no_member' } : {}),
        };
      })(),
      // A letter campaign keeps the organization's opening question in the
      // same column a story campaign keeps its prompt in (see opening-question.ts).
      story_prompt: isStory ? (story_prompt || null) : isTopic || isSignon ? null : (opening_question || null),
      usage_statement: isStory ? usage_statement : null,
      usage_tags: isStory ? (usage_tags || []) : null,
      attribution_options: isStory ? attribution_options : null,
      edit_revoke_policy: isStory ? edit_revoke_policy : null,
      recipient_email: isStory ? (recipient_email || user.email || null) : (recipient_email || null),
      ...branding,
      redirect_url: safeRedirectUrl,
      // An organization's own ask; null keeps the sentence stage_goal implies.
      ask: normalizeAsk(ask),
      // Storytelling only: optional questions asked after the story is written.
      story_questions: isStory && story_questions?.length ? story_questions : null,
      status: 'active',
    })
    .select()
    .single();

  if (error) {
    // The database does not know the 'topic' type until its migration has run.
    if (error.code === '23514' && isTopic && /campaign_type/.test(error.message ?? '')) {
      return NextResponse.json({ error: 'Campaign setup is being updated. Try again in a few minutes.' }, { status: 503 });
    }
    if (error.code === '23505' && error.message?.includes('custom_domain')) {
      return NextResponse.json({ error: 'That custom domain is already in use by another campaign' }, { status: 409 });
    }
    console.error('[campaigns] Insert error:', dbErr(error));
    return NextResponse.json({ error: 'Failed to create campaign' }, { status: 500 });
  }

  // A new campaign or action shows on the dashboard and the parent's hub now.
  revalidateCampaignViews();

  // Advance-the-campaign: a new stage re-engages everyone who already acted
  // on the initiative. Awaited so serverless doesn't kill the batch; failures
  // never break creation.
  let supporterNotify: { eligible: number; sent: number } | null = null;
  // Only a letter action advances a bill, so only it sends the advance email.
  if (parent && parent_campaign_id && notify_supporters && isLetterAction) {
    try {
      const r = await sendStageAdvanceEmails({
        parentId: parent_campaign_id,
        parentSlug: parent.slug,
        parentHeadline: parent.headline,
        orgName: parent.org_name,
        billRef: ownBill?.bill_ref ?? parent.bill_ref,
        stageSlug: campaign.slug as string,
        stageHeadline: headline,
      });
      supporterNotify = { eligible: r.eligible, sent: r.sent };
    } catch (err) {
      console.error('[campaigns] supporter notify failed:', errInfo(err));
    }
  }

  // FYI ping: org campaigns launch live without review, so this is
  // awareness only, not a to-do (fire-and-forget).
  void sendAdminNotification(
    `New campaign live: ${headline}`,
    `<h2>New org campaign launched</h2>
     <p><strong>${escapeHtml(headline)}</strong></p>
     <p>${escapeHtml(description)}</p>
     <ul>
       <li>Type: ${escapeHtml(campaign_type)}</li>
       <li>Issue: ${escapeHtml(issue_area || 'not set')}${issue_subtopic ? ` / ${escapeHtml(issue_subtopic)}` : ''}</li>
       ${isStory
         ? `<li>Story prompt: ${escapeHtml(story_prompt || '(none)')}</li>`
         : `<li>Target level: ${escapeHtml(target_level || '')}</li>`}
       <li>Slug: ${escapeHtml(slug)}</li>
     </ul>
     <p>Live immediately. Org accounts are pre-approved; no action needed.</p>`
  );

  return NextResponse.json({ ...campaign, supporter_notify: supporterNotify });
}

/**
 * GET /api/campaigns
 * Get current user's campaigns (auth required)
 */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: campaigns, error } = await admin
    .from('campaigns')
    .select('*')
    .eq('org_user_id', (await resolveOrgContext(user.id)).orgUserId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[campaigns] Query error:', error);
    return NextResponse.json({ error: 'Failed to fetch campaigns' }, { status: 500 });
  }

  return NextResponse.json(campaigns);
}
