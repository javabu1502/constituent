import { NextRequest, NextResponse } from 'next/server';
import { canActForCampaign } from '@/lib/org-context';
import { normalizeSocialTag } from '@/lib/social-draft';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { updateCampaignSchema, parseBody } from '@/lib/schemas';
import { profileLimiter, getClientIp } from '@/lib/rate-limit';
import { sendAdminNotification } from '@/lib/resend';
import { checkRedirectTarget } from '@/lib/redirect-target';
import { planDelete } from '@/lib/delete-impact-load';
import { CLOSED_STATUS } from '@/lib/campaign-close';
import { revalidateCampaignViews } from '@/lib/revalidate-campaign';
import { actionBill, billColumns, propagateParentBill, propagateParentPosition, targetLevelForBill } from '@/lib/action-bill';
import { buildCountsIndex, fetchInitiativeSources, initiativeLinks, personKey } from '@/lib/campaign-counts';
import { dbErr } from '@/lib/safe-log';

function publicCampaign(campaign: Record<string, unknown>) {
  return {
    id: campaign.id,
    slug: campaign.slug,
    headline: campaign.headline,
    description: campaign.description,
    issue_area: campaign.issue_area,
    issue_subtopic: campaign.issue_subtopic,
    target_level: campaign.target_level,
    status: campaign.status,
    campaign_type: campaign.campaign_type,
    language: campaign.language ?? 'en',
    visibility: campaign.visibility,
    message_template: campaign.message_template,
    bill_level: campaign.bill_level,
    bill_state: campaign.bill_state,
    bill_ref: campaign.bill_ref,
    bill_title: campaign.bill_title,
    bill_url: campaign.bill_url,
    story_prompt: campaign.story_prompt,
    usage_statement: campaign.usage_statement,
    usage_tags: campaign.usage_tags,
    attribution_options: campaign.attribution_options,
    edit_revoke_policy: campaign.edit_revoke_policy,
    action_count: campaign.action_count,
    story_count: campaign.story_count,
    created_at: campaign.created_at,
    // White-label branding (public-facing by design on unlisted campaigns)
    org_name: campaign.org_name,
    org_url: campaign.org_url,
    org_logo_url: campaign.org_logo_url,
    brand_color: campaign.brand_color,
    custom_domain: campaign.custom_domain,
    // Neutral framing
    case_for: campaign.case_for,
    case_against: campaign.case_against,
    source_for_label: campaign.source_for_label,
    source_for_url: campaign.source_for_url,
    source_against_label: campaign.source_against_label,
    source_against_url: campaign.source_against_url,
    is_bill_specific: campaign.is_bill_specific,
    bill_congress: campaign.bill_congress,
    bill_type: campaign.bill_type,
    bill_number: campaign.bill_number,
    is_official: campaign.is_official,
    // Reader-poll aggregates
    support_count: campaign.support_count,
    oppose_count: campaign.oppose_count,
    undecided_count: campaign.undecided_count,
  };
}

/**
 * GET /api/campaigns/[slug]
 * Get campaign by slug. Public for active campaigns.
 * If requester is creator, includes analytics.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const admin = createAdminClient();

  // Fetch campaign
  const { data: campaign, error } = await admin
    .from('campaigns')
    .select('*')
    .eq('slug', slug)
    .single();

  if (error || !campaign) {
    return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  }

  // Check if requester is the creator
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isCreator = !!user && (await canActForCampaign(user.id, campaign));

  // Non-creators can only see active campaigns
  if (!isCreator && campaign.status !== 'active') {
    return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  }

  // If creator, include analytics
  if (isCreator) {
    // Every number comes from the shared counting module, over the campaign
    // and its steps: the same rows and definitions as the campaign page.
    const [recentActionsResult, links] = await Promise.all([
      admin
        .from('campaign_actions')
        .select('*')
        .eq('campaign_id', campaign.id)
        .order('created_at', { ascending: false })
        .limit(50),
      initiativeLinks(admin, campaign.id),
    ]);
    const src = await fetchInitiativeSources(admin, links.map((l) => l.id));
    // A read that failed is not a campaign nobody wrote to.
    if (!src) return NextResponse.json({ error: 'Counts unavailable' }, { status: 503 });
    const index = buildCountsIndex(links, src.rows, src.actions, src.stories, src.signatures);
    const counted = index.initiativeRows(campaign.id);
    const counts = index.initiative(campaign.id);

    // People per day, last 30 days.
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const perDay = new Map<string, Set<string>>();
    for (const r of counted) {
      if (r.bucket === 'failed' || !r.created_at || new Date(r.created_at).getTime() < since) continue;
      const date = new Date(r.created_at).toISOString().split('T')[0];
      const set = perDay.get(date) ?? new Set<string>();
      set.add(personKey(r));
      perDay.set(date, set);
    }
    const dailyCounts: Record<string, number> = {};
    for (const [date, set] of perDay) dailyCounts[date] = set.size;

    // Letters by how they were sent.
    const deliveryBreakdown: Record<string, number> = {};
    for (const d of counts.deliveryMethods) deliveryBreakdown[d.method] = d.count;

    // Top states, as people.
    const topStates = counts.states.slice(0, 10).map((s) => ({ state: s.state, count: s.people }));
    const statesSet = counts.states.map((s) => s.state);

    const totalMessages = counts.messages;
    const totalActions = counts.participants;

    return NextResponse.json({
      ...campaign,
      analytics: {
        total_actions: totalActions,
        total_messages: totalMessages,
        states_represented: statesSet,
        recent_actions: recentActionsResult.data || [],
        daily_counts: dailyCounts,
        delivery_breakdown: deliveryBreakdown,
        top_states: topStates,
        avg_messages_per_action: totalActions > 0 ? Math.round((totalMessages / totalActions) * 10) / 10 : 0,
      },
    });
  }

  return NextResponse.json(publicCampaign(campaign));
}

/**
 * PATCH /api/campaigns/[slug]
 * Edit a campaign. Only the creator can edit; actions (children) are not
 * editable here. Org accounts are vetted at the account level (Jared,
 * 09-18), so edits apply immediately and the campaign stays live. The slug
 * never changes, so shared links survive the edit.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ip = getClientIp(request);
  const { success, retryAfter } = profileLimiter.check(ip);
  if (!success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  }

  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, creator_id, org_user_id, campaign_type, parent_campaign_id, headline, org_url, custom_domain, target_filter, bill_level, bill_state, bill_ref, bill_title, bill_url')
    .eq('slug', slug)
    .single();

  if (!campaign) {
    return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  }
  if (!(await canActForCampaign(user.id, campaign))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  // A letter action carries structure (parent, goal, committee) that is not
  // editable. Its bill is the one thing that can be: it can be about a bill
  // of its own, or go back to the campaign's bill.
  const isLetterAction = !!campaign.parent_campaign_id && campaign.campaign_type !== 'storytelling' && campaign.campaign_type !== 'signon';

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = parseBody(updateCampaignSchema, raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value !== undefined) updates[key] = value;
  }
  // An action about its own bill may state its own position (null is none).
  const bodyDirection = parsed.data.direction;
  if (isLetterAction) {
    // A committee action's address rule can change too: when its added
    // address gets a letter is a choice, not structure.
    const billOnly = new Set(['bill_level', 'bill_state', 'bill_ref', 'bill_title', 'bill_url', 'use_campaign_bill', 'direction', 'recipients_mode']);
    if (!Object.keys(updates).every((k) => billOnly.has(k))) {
      return NextResponse.json({ error: 'Letter actions cannot be edited. Edit the main campaign instead.' }, { status: 400 });
    }
  }

  // Extra inboxes live inside target_filter next to the targeting mode.
  if (Array.isArray(updates.extra_recipients) || updates.recipients_mode !== undefined) {
    const rest = { ...((campaign.target_filter as Record<string, unknown> | null) ?? {}) };
    const extras = Array.isArray(updates.extra_recipients)
      ? (updates.extra_recipients as unknown[])
      : ((rest.recipients as unknown[] | undefined) ?? []);
    const mode = (updates.recipients_mode as string | undefined) ?? (rest.recipients_mode as string | undefined);
    delete rest.recipients;
    delete rest.recipients_mode;
    // The mode only means something while there is an address and a committee.
    const next = {
      ...rest,
      ...(extras.length > 0 ? { recipients: extras } : {}),
      ...(extras.length > 0 && rest.type === 'committee' && mode === 'when_no_member' ? { recipients_mode: 'when_no_member' } : {}),
    };
    updates.target_filter = Object.keys(next).length > 0 ? next : null;
  }
  delete updates.extra_recipients;
  delete updates.recipients_mode;
  if ('social_tag' in updates) updates.social_tag = normalizeSocialTag(updates.social_tag as string | null);

  // Fields that belong to the other campaign type are dropped, not errors —
  // the shared form always sends its full field set.
  const isStory = campaign.campaign_type === 'storytelling';
  const isSignon = campaign.campaign_type === 'signon';
  // A campaign made of actions has details only: its name, description,
  // position, bill, language and branding. The flow settings belong to its
  // actions.
  if (campaign.campaign_type === 'topic') {
    const kept = new Set([
      'headline', 'description', 'language', 'direction',
      'bill_level', 'bill_state', 'bill_ref', 'bill_title', 'bill_url',
      'org_name', 'org_url', 'org_logo_url', 'brand_color', 'custom_domain',
    ]);
    for (const key of Object.keys(updates)) {
      if (!kept.has(key)) delete updates[key];
    }
  }
  const advocacyOnly = ['target_level', 'direction', 'message_template', 'talking_points_coverage', 'social_toolkit', 'social_tag', 'distribution_plan', 'bill_level', 'bill_state', 'bill_ref', 'bill_title', 'bill_url'];
  const storyOnly = ['story_prompt', 'usage_statement', 'usage_tags'];
  for (const key of campaign.campaign_type === 'topic' ? [] : isStory ? advocacyOnly : storyOnly) {
    delete updates[key];
  }
  // The letter text belongs to a sign-on action alone. A sign-on action has no
  // talking points or position of its own to set.
  if (!isSignon) delete updates.letter_body;
  if (isSignon) {
    for (const key of ['message_template', 'talking_points_coverage', 'social_toolkit', 'social_tag', 'distribution_plan', 'direction']) delete updates[key];
    // An action under a campaign follows its bill's level, and takes its bill
    // from the block below.
    if (campaign.parent_campaign_id) delete updates.target_level;
  }
  // A letter campaign's opening question lives in story_prompt; a story
  // campaign never takes one, so its prompt is untouched.
  if (!isStory && !isSignon && campaign.campaign_type !== 'topic' && 'opening_question' in updates) {
    updates.story_prompt = updates.opening_question || null;
  }
  delete updates.opening_question;

  // An action's issue belongs to its campaign and is set once there.
  if (campaign.parent_campaign_id) {
    delete updates.issue_area;
    delete updates.issue_subtopic;
  }

  // The logo must live in OUR storage bucket (same rule as creation).
  if (typeof updates.org_logo_url === 'string' && updates.org_logo_url) {
    const logoPrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/campaign-logos/`;
    if (!updates.org_logo_url.startsWith(logoPrefix)) {
      updates.org_logo_url = null;
    }
  }
  if (typeof updates.custom_domain === 'string') {
    updates.custom_domain = updates.custom_domain.toLowerCase();
  }

  // Same rule as creation: the redirect's host must be one this organization
  // has already told us is theirs, or the campaign page becomes an open
  // redirect. Checked against what the campaign will look like AFTER this
  // update, since org_url and the redirect can change in one request.
  if ('redirect_url' in updates && updates.redirect_url) {
    const orgUrl = ('org_url' in updates ? updates.org_url : campaign.org_url) as string | null;
    const customDomain = ('custom_domain' in updates
      ? updates.custom_domain
      : campaign.custom_domain) as string | null;
    const check = checkRedirectTarget(String(updates.redirect_url), { orgUrl, customDomain });
    if (!check.ok) {
      return NextResponse.json({ error: check.reason }, { status: 400 });
    }
    updates.redirect_url = check.url;
  }
  // A state bill needs its state; a federal one must not carry a stale state.
  if (updates.bill_level !== 'state' && 'bill_level' in updates) {
    updates.bill_state = null;
  }

  // An action's bill: its own, or its campaign's again. The action stores a
  // whole copy either way (see action-bill.ts). Its recipients follow the
  // bill's level.
  if (campaign.parent_campaign_id && !isStory) {
    // Only a whole bill, or the word to go back, changes an action's bill.
    // Loose bill fields are dropped, as they always were.
    const asksForBill = !!updates.use_campaign_bill || (!!updates.bill_ref && !!updates.bill_level);
    if (!asksForBill) {
      for (const key of ['bill_level', 'bill_state', 'bill_ref', 'bill_title', 'bill_url']) delete updates[key];
    }
    if (asksForBill) {
      const { data: parentRow } = await admin
        .from('campaigns')
        .select('target_level, direction, bill_level, bill_state, bill_ref, bill_title, bill_url')
        .eq('id', campaign.parent_campaign_id)
        .single();
      if (!parentRow) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      const wantsOwn = !updates.use_campaign_bill && !!updates.bill_ref && !!updates.bill_level;
      const chosen = wantsOwn ? billColumns(updates) : billColumns(parentRow);
      if (wantsOwn && chosen.bill_level === 'state' && !chosen.bill_state) {
        return NextResponse.json({ error: 'A state bill needs its state' }, { status: 400 });
      }
      const level = targetLevelForBill(chosen);
      const filter = campaign.target_filter as { type?: string; state?: string } | null;
      if (level && filter?.type === 'committee') {
        const fits = level === 'state' ? (filter.state ?? '').toUpperCase() === (chosen.bill_state ?? '').toUpperCase() : !filter.state;
        if (!fits) {
          return NextResponse.json({ error: 'The committee must belong to the legislature of the bill for this action' }, { status: 400 });
        }
      }
      delete updates.use_campaign_bill;
      Object.assign(updates, chosen);
      updates.target_level = level ?? parentRow.target_level ?? 'federal';
      // Its own bill, its own position (none is allowed; unsaid keeps the
      // campaign's). The campaign's bill, the campaign's position.
      if (wantsOwn) {
        if (bodyDirection !== undefined) updates.direction = bodyDirection;
        else if (!('direction' in updates)) updates.direction = parentRow.direction ?? null;
      } else if (parentRow.direction) {
        updates.direction = parentRow.direction;
      } else {
        delete updates.direction;
      }
    } else if (isLetterAction || 'direction' in updates) {
      // A position alone changes only an action about its own bill.
      const { data: parentRow } = await admin
        .from('campaigns')
        .select('direction, bill_level, bill_state, bill_ref')
        .eq('id', campaign.parent_campaign_id)
        .single();
      const ownNow = !!parentRow && actionBill(campaign, parentRow).own;
      if (!ownNow || bodyDirection === undefined) delete updates.direction;
    }
  }
  delete updates.use_campaign_bill;

  const { data: updated, error } = await admin
    .from('campaigns')
    .update(updates)
    .eq('id', campaign.id)
    .select()
    .single();

  if (error) {
    if (error.code === '23505' && error.message?.includes('custom_domain')) {
      return NextResponse.json({ error: 'That custom domain is already in use by another campaign' }, { status: 409 });
    }
    console.error('[campaigns] Update error:', dbErr(error));
    return NextResponse.json({ error: 'Failed to update campaign' }, { status: 500 });
  }

  // The actions that held this campaign's old bill follow it to the new one.
  if (!campaign.parent_campaign_id && ('bill_ref' in updates || 'bill_level' in updates)) {
    try {
      await propagateParentBill(admin, campaign.id, campaign, billColumns(updated));
    } catch (err) {
      console.error('[campaigns] Could not move actions to the new bill:', err);
    }
  }

  // The actions on the campaign's bill follow its position.
  if (!campaign.parent_campaign_id && typeof parsed.data.direction === 'string') {
    try {
      await propagateParentPosition(admin, campaign.id, billColumns(updated), parsed.data.direction);
    } catch (err) {
      console.error('[campaigns] Could not move actions to the new position:', err);
    }
  }

  // No admin email on edits: campaigns stay live and Jared asked for less
  // inbox noise. Edits are visible in the DB if ever needed.
  revalidateCampaignViews();
  return NextResponse.json(updated);
}

/**
 * DELETE /api/campaigns/[slug]
 * Delete a campaign and its actions (an action alone when it is one). Anyone
 * acting for the organization may delete; letters are kept, detached.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();

  // Verify ownership
  const { data: campaign } = await admin
    .from('campaigns')
    .select('id, creator_id, org_user_id, parent_campaign_id')
    .eq('slug', slug)
    .single();

  if (!campaign) {
    return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
  }

  if (!(await canActForCampaign(user.id, campaign))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Stories, and the permission and use records under them, are never deleted.
  let plan;
  try {
    plan = await planDelete(admin, { id: campaign.id, parent_campaign_id: campaign.parent_campaign_id });
  } catch {
    return NextResponse.json({ error: 'Could not check what this campaign holds. Nothing was deleted.' }, { status: 500 });
  }
  if (plan.ownStories > 0) {
    return NextResponse.json(
      {
        error: `This story collection has ${plan.ownStories === 1 ? '1 story' : `${plan.ownStories} stories`}, so it cannot be deleted. Close it to stop collecting new ones. The ${plan.ownStories === 1 ? 'story and its permissions are' : 'stories and their permissions are'} kept.`,
      },
      { status: 409 },
    );
  }

  // Step 1: story collections that hold stories are detached and closed first.
  // Without a SQL function this cannot be one transaction, so the order is the
  // safeguard: if anything fails after this step, the campaign and its other
  // actions are still there (more data than intended, never less). Step 2 is a
  // single statement, so it is atomic on its own.
  if (plan.keepIds.length > 0) {
    const { error: keepError } = await admin
      .from('campaigns')
      .update({ parent_campaign_id: null, status: CLOSED_STATUS })
      .in('id', plan.keepIds);
    if (keepError) {
      return NextResponse.json({ error: 'Failed to delete campaign' }, { status: 500 });
    }
  }

  // Step 2: one DELETE removes the campaign and its remaining actions. Letters
  // are kept: `messages.campaign_id` is SET NULL. For an action the second
  // condition matches nothing, so only that action goes.
  const { error } = await admin
    .from('campaigns')
    .delete()
    .or(`id.eq.${campaign.id},parent_campaign_id.eq.${campaign.id}`);

  if (error) {
    return NextResponse.json({ error: 'Failed to delete campaign' }, { status: 500 });
  }

  // The row is gone; every page that listed it must stop listing it. The
  // client cannot do this: a route handler's revalidation is the only thing
  // that reaches the server-side caches and the parent's hub.
  revalidateCampaignViews();
  return NextResponse.json({ success: true });
}
