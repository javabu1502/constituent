import { actionPosition } from '@/lib/action-bill';
import { withCurrentBranding } from '@/lib/campaign-branding';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase';
import { CAMPAIGN_PAGE_COLUMNS } from '@/lib/campaign-columns';
import { CampaignParticipate } from '@/components/campaign/CampaignParticipate';
import { getCampaignTopicWithParent, type ParentTopicInput } from '@/lib/campaign-topic';
import { SignOnChoice } from '@/components/campaign/SignOnChoice';
import { StorytellerFlow } from '@/components/campaign/StorytellerFlow';
import { EmbedAttribution } from '@/components/embed/EmbedAttribution';
import { EmbedAutoHeight } from '@/components/embed/EmbedAutoHeight';
import { CampaignClosedNotice } from '@/components/campaign/CampaignClosedNotice';
import { isCampaignClosed } from '@/lib/campaign-close';
import { campaignPageCopy } from '@/lib/copy/campaign-page';
import { isTopic } from '@/lib/campaign-actions';
import { fetchOpenActions, kindLabel } from '@/lib/topic-open-actions';
import type { Campaign } from '@/lib/types';

interface PageProps {
  params: Promise<{ slug: string }>;
}

// Embeds live inside other sites' pages — never in a search index.
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('headline')
    .eq('slug', slug)
    .eq('approval_status', 'approved')
    .single();

  return {
    title: campaign ? `${campaign.headline} | My Democracy` : 'Campaign Not Found',
    robots: { index: false, follow: false },
  };
}

export default async function CampaignEmbedPage({ params }: PageProps) {
  const { slug } = await params;
  const admin = createAdminClient();

  const { data, error } = await admin
    .from('campaigns')
    .select(CAMPAIGN_PAGE_COLUMNS)
    .eq('slug', slug)
    .eq('approval_status', 'approved')
    .single();

  if (error || !data) {
    notFound();
  }

  // The organisation's branding as it is now, not as it was at creation.
  const campaign = (await withCurrentBranding(admin, data as Campaign)) as Campaign;
  const isStory = campaign.campaign_type === 'storytelling';
  const isSignOn = campaign.campaign_type === 'signon';
  // A campaign made of actions shows the list of them; each opens in a new tab.
  const topicEmbed = isTopic(campaign.campaign_type) && !campaign.is_official;
  const openActions = topicEmbed ? await fetchOpenActions(admin, campaign.id, campaign.description, campaign) : [];
  // One open action: the embed is that action, not a list of one.
  if (topicEmbed && openActions.length === 1) redirect(`/embed/${openActions[0].slug}`);

  let parentCampaign: { slug: string; headline: string } | null = null;
  let parentTopicInput: ParentTopicInput | null = null;
  if (campaign.parent_campaign_id) {
    const { data: parentRow } = await admin
      .from('campaigns')
      .select('id, slug, headline, description, bill_title, bill_ref, bill_level, bill_state, issue_area, issue_subtopic, ask, language, direction')
      .eq('id', campaign.parent_campaign_id)
      .eq('approval_status', 'approved')
      .single();
    parentCampaign = parentRow ? { slug: parentRow.slug, headline: parentRow.headline } : null;
    parentTopicInput = parentRow ?? null;
    if (parentRow) campaign.direction = actionPosition(campaign, parentRow).direction;
  }

  // What the campaign is about, in a few words, for the letter guide's first
  // question. Cached per campaign; null falls back to the generic greeting.
  const topic =
    isStory || topicEmbed || (campaign.campaign_type === 'signon' && !campaign.message_template)
      ? null
      : await getCampaignTopicWithParent({ ...campaign, parentHeadline: parentCampaign?.headline ?? null }, parentTopicInput);

  // The embed filtered on approval_status and never on status, so a closed
  // campaign kept rendering a form whose submit failed with a generic error
  // on the org's own website. It gets the same closed state as the public
  // page, with links that break out of the iframe.
  const closed = isCampaignClosed(campaign.status);
  let closedOutcome: string | null = null;
  let closedOutcomeNote: string | null = null;
  let onwardCampaigns: { slug: string; headline: string }[] = [];
  if (closed) {
    const { data: ownerRow } = await admin
      .from('campaigns')
      .select('creator_id, org_user_id, outcome, outcome_note')
      .eq('id', campaign.id)
      .single();
    closedOutcome = (ownerRow?.outcome as string | null) ?? null;
    closedOutcomeNote = (ownerRow?.outcome_note as string | null) ?? null;
    // Other live campaigns from the same organization, which is not the same
    // question as other campaigns by the same person once a team has four.
    const ownerOrgId = ownerRow?.org_user_id ?? ownerRow?.creator_id;
    if (ownerOrgId) {
      const { data: siblings } = await admin
        .from('campaigns')
        .select('slug, headline')
        .eq('org_user_id', ownerOrgId)
        .eq('status', 'active')
        .eq('approval_status', 'approved')
        .is('parent_campaign_id', null)
        .neq('id', campaign.id)
        .order('created_at', { ascending: false })
        .limit(3);
      onwardCampaigns = (siblings ?? []) as { slug: string; headline: string }[];
    }
  }

  // Dormant bill identifiers must not reach the client at all — not even in
  // serialized props. Neutral issues carry no bill reference anywhere.
  const billSpecific = !!(campaign.is_bill_specific && campaign.bill_congress && campaign.bill_type && campaign.bill_number);
  // Read before the identifiers below are cleared: the closed notice needs
  // them to tell a ballot question from a bill.
  const closedBill = {
    ref: campaign.bill_ref ?? null,
    level: campaign.bill_level ?? null,
    // Many policy questions carry a dormant Congress number and no bill.
    congress: billSpecific ? campaign.bill_congress ?? null : null,
  };
  if (!billSpecific) {
    campaign.bill_ref = null;
    campaign.bill_title = null;
    campaign.bill_url = null;
    campaign.bill_congress = null;
    campaign.bill_type = null;
    campaign.bill_number = null;
  }

  const count = topicEmbed || isSignOn ? 0 : isStory ? campaign.story_count : campaign.action_count;
  const pg = campaignPageCopy(campaign.language);

  return (
    <EmbedAutoHeight>
      <div className="max-w-xl mx-auto px-4 py-5">
        <div className="mb-4">
          <h1 className="text-lg font-bold text-gray-900 dark:text-white mb-1.5">
            {campaign.headline}
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
            {campaign.description}
          </p>
          {count > 0 && (
            <p className="mt-2 text-xs font-medium text-purple-600 dark:text-purple-400">
              {isStory
                ? `${count} ${pg.personHasShared(count)}`
                : pg.embedActions(count)}
            </p>
          )}
        </div>

        {/* Official weigh-ins must show both sides wherever a stance can be
            taken — neutrality doesn't stop at the platform's own pages. */}
        {campaign.is_official && campaign.case_for && campaign.case_against && (
          <div className="mb-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="p-3 bg-surface dark:bg-gray-800 rounded-lg border border-rule dark:border-gray-700">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">{pg.caseFor}</p>
              <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">{campaign.case_for}</p>
            </div>
            <div className="p-3 bg-surface dark:bg-gray-800 rounded-lg border border-rule dark:border-gray-700">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">{pg.caseAgainst}</p>
              <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">{campaign.case_against}</p>
            </div>
          </div>
        )}

        {closed ? (
          <CampaignClosedNotice
            language={campaign.language}
            isStory={isStory}
            outcome={closedOutcome}
            outcomeNote={closedOutcomeNote}
            isOfficial={!!campaign.is_official}
            billRef={closedBill.ref}
            billLevel={closedBill.level}
            billCongress={closedBill.congress}
            orgName={campaign.org_name ?? null}
            otherCampaigns={onwardCampaigns}
            inEmbed
          />
        ) : (
          <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-4 sm:p-5">
            {topicEmbed ? (
              <>
                <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">{pg.actionsTitle}</h2>
                {openActions.length === 0 ? (
                  <p className="text-sm text-gray-600 dark:text-gray-300">{pg.actionsNone}</p>
                ) : (
                  <ul className="space-y-2">
                    {openActions.map((a) => (
                      <li key={a.slug}>
                        <a
                          href={`/campaign/${a.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block rounded-lg border border-rule dark:border-gray-700 p-3 hover:border-purple-400 dark:hover:border-purple-500"
                        >
                          <span className="block text-sm font-semibold text-gray-900 dark:text-white">{a.headline}</span>
                          <span className="block text-xs text-gray-600 dark:text-gray-400 mt-0.5">{kindLabel(a.kind, pg)}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : isStory ? (
              <StorytellerFlow campaign={campaign} />
            ) : isSignOn ? (
              <>
                {campaign.letter_body && (
                  <div className="mb-4 pb-4 border-b border-rule dark:border-gray-700">
                    <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-2">{pg.readTheLetter}</h2>
                    <div className="whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
                      {campaign.letter_body}
                    </div>
                  </div>
                )}
                <SignOnChoice campaign={campaign} parentCampaign={parentCampaign} topic={topic} surface="embed" />
              </>
            ) : (
              <CampaignParticipate campaign={campaign} parentCampaign={parentCampaign} topic={topic} surface="embed" />
            )}
          </div>
        )}

        <EmbedAttribution href={`https://www.mydemocracy.app/campaign/${campaign.slug}`} source="campaign" lang={campaign.language} />
      </div>
    </EmbedAutoHeight>
  );
}
