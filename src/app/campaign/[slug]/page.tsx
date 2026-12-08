import { isNarrowTarget } from '@/lib/general-action';
import { fetchGeneralAction } from '@/lib/general-action-server';
import { withCurrentBranding } from '@/lib/campaign-branding';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase';
import { CAMPAIGN_PAGE_COLUMNS } from '@/lib/campaign-columns';
import { CampaignParticipate } from '@/components/campaign/CampaignParticipate';
import { getCampaignTopicWithParent, type ParentTopicInput } from '@/lib/campaign-topic';
import { StorytellerFlow } from '@/components/campaign/StorytellerFlow';
import { SignOnChoice } from '@/components/campaign/SignOnChoice';
import { publicSignatories } from '@/lib/signon';
import { BillJourney } from '@/components/campaign/BillJourney';
import { CampaignTalkingPoints } from '@/components/campaign/CampaignTalkingPoints';
import Link from 'next/link';
import { LOCAL_ACTIONS } from '@/data/local-actions';
import { CopyLinkButton } from '@/components/campaign/CopyLinkButton';
import { CampaignClosedNotice } from '@/components/campaign/CampaignClosedNotice';
import { fetchBillCard } from '@/lib/congress-api';
import { isCampaignClosed } from '@/lib/campaign-close';
import { participateCopy } from '@/lib/copy/participate';
import { campaignPageCopy } from '@/lib/copy/campaign-page';
import { effectiveCoverage } from '@/lib/talking-points';
import { US_STATES } from '@/lib/constants';
import { countCampaignParticipants } from '@/lib/campaign-counts';
import { isTopic } from '@/lib/campaign-actions';
import { fetchOpenActions, listIntro } from '@/lib/topic-open-actions';
import { actionBill, actionPosition } from '@/lib/action-bill';
import { OpenActionsList } from '@/components/campaign/OpenActionsList';
import { proofFigures, publicCampaignCounts } from '@/lib/public-counts';
import type { Campaign } from '@/lib/types';
import { headers } from 'next/headers';
import { isPlatformHost } from '@/lib/platform-host';
import { JsonLd } from '@/components/seo/JsonLd';
import {
  billFacts,
  buildIssueBreadcrumbs,
  buildIssueDescription,
  buildIssueJsonLd,
  buildIssueTitle,
  canonicalIssueUrl,
  formatReviewedDate,
  issueRobots,
} from '@/lib/weigh-in-seo';

// Counts below this stay hidden on the public page (the progress bar's first milestone).
const SOCIAL_PROOF_MIN = 10;

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const STANCE_POSITIONS = new Set(['support', 'oppose', 'undecided']);

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const sp = await searchParams;
  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select(
      'slug, headline, description, visibility, status, is_official, language, outcome, outcome_note, is_bill_specific, bill_congress, bill_type, bill_number, bill_level, bill_state, bill_ref, bill_title, bill_url'
    )
    .eq('slug', slug)
    .eq('approval_status', 'approved')
    .single();

  if (!campaign) {
    return { title: 'Campaign Not Found' };
  }

  // Stance share links (?from=stance&pos=...) get the personalized card —
  // the sharer's side lit up, both sides visible. Everyone else gets the
  // campaign's own neutral card. Twitter meta is set EXPLICITLY: without it,
  // X inherits the site-wide generic image/title from the root layout.
  const pos = typeof sp.pos === 'string' && sp.from === 'stance' && STANCE_POSITIONS.has(sp.pos) ? sp.pos : null;
  const imageUrl = pos
    ? `https://www.mydemocracy.app/campaign/${slug}/stance/${pos}`
    : `https://www.mydemocracy.app/campaign/${slug}/opengraph-image`;

  // An official weigh-in is a public record of a question, so it gets a
  // title with the bill in it, a description cut at a sentence, and stays
  // indexed after it is decided. Every other campaign is unchanged below.
  if (campaign.is_official) {
    const title = buildIssueTitle(campaign);
    const description = buildIssueDescription(campaign);
    const url = canonicalIssueUrl(slug);
    return {
      title,
      description,
      alternates: { canonical: url },
      robots: issueRobots(campaign),
      openGraph: {
        type: 'article',
        url,
        siteName: 'My Democracy',
        title: title.replace(/ \| My Democracy$/, ''),
        description,
        ...(pos ? { images: [{ url: imageUrl, width: 1200, height: 630 }] } : {}),
      },
      twitter: {
        card: 'summary_large_image',
        title: title.replace(/ \| My Democracy$/, ''),
        description,
        images: [imageUrl],
      },
    };
  }

  return {
    title: `${campaign.headline} | My Democracy`,
    description: campaign.description,
    alternates: { canonical: `https://www.mydemocracy.app/campaign/${slug}` },
    // Unlisted campaigns (all storytelling ones) are shared by link only —
    // keep them out of search engines even if the link circulates. A closed
    // campaign leaves the index too: the page still answers a shared link,
    // but search should not send new people to a dead campaign.
    robots:
      campaign.visibility === 'unlisted' || isCampaignClosed(campaign.status)
        ? { index: false, follow: false }
        : undefined,
    openGraph: {
      title: campaign.headline,
      description: campaign.description,
      ...(pos ? { images: [{ url: imageUrl, width: 1200, height: 630 }] } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: campaign.headline,
      description: campaign.description,
      images: [imageUrl],
    },
  };
}

export default async function CampaignPage({ params }: PageProps) {
  const { slug } = await params;
  // Served on an organization's own domain (the middleware rewrites its root to this page): the host decides, on the server.
  let host = 'www.mydemocracy.app';
  try { host = (await headers()).get('host') || host; } catch { /* no request scope (a test render) */ }
  const surface = isPlatformHost(host) ? ('page' as const) : ('custom' as const);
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
  // A campaign that only holds actions: the page lists them, and every action
  // has its own page.
  const topicPage = isTopic(campaign.campaign_type) && !campaign.is_official;
  // A top-level campaign that is not an official weigh-in lists its open
  // actions: as the page itself for a campaign made of actions, and under its
  // own participation card for any other. An action never lists actions.
  const listsActions = !campaign.is_official && !campaign.parent_campaign_id && !isCampaignClosed(campaign.status);
  const openActions = listsActions ? await fetchOpenActions(admin, campaign.id, campaign.description, campaign) : [];
  // A campaign with one open action is that action: a list of one only costs
  // the visitor a click. Not on an organization's own domain, where only this
  // page is served.
  if (topicPage && surface === 'page' && openActions.length === 1) {
    redirect(`/campaign/${openActions[0].slug}`);
  }

  // Two different numbers, both true. `action_count` is officials engaged:
  // one person writing to three of them moves it by three. This is people,
  // counted once each. Showing only the first read as a headcount, and on
  // 2026-11-12 the Seneca Hills page said "19 actions taken" for three
  // members of the public.
  const isSignOn = campaign.campaign_type === 'signon';
  // The numbers come from the same counts as the campaign hub, across the
  // campaign and its actions. Official weigh-ins keep what they showed before.
  const shared = campaign.is_official ? null : await publicCampaignCounts(campaign.id);
  const participantCount = shared
    ? shared.participants
    : isStory || isSignOn
      ? 0
      : await countCampaignParticipants(admin, campaign.id);
  const figures = proofFigures(isStory, shared, { actionCount: campaign.action_count, storyCount: campaign.story_count });
  const lettersCount = figures.letters;
  const storiesCount = figures.stories;
  const storytellers = figures.storytellers;

  // A sign-on letter counts signatures, and shows only the names whose owners
  // asked for that. The address every signer gives is evidence for the office,
  // not something the page is entitled to publish.
  let signatureCount = 0;
  let shownNames: Array<{ name: string; city: string | null; state: string | null }> = [];
  if (isSignOn) {
    const { data: rows, count } = await admin
      .from('campaign_signatures')
      .select('name, city, state, show_name_publicly', { count: 'exact' })
      .eq('campaign_id', campaign.id)
      .is('withdrawn_at', null);
    signatureCount = count ?? 0;
    shownNames = publicSignatories((rows ?? []) as never);
  }

  // Stage campaigns carry their parent so the participate flow can offer the
  // broader action to people who can't act on this narrow stage (e.g. their
  // rep isn't on the targeted committee).
  let parentCampaign: { slug: string; headline: string } | null = null;
  let parentLink = true;
  let parentTopicInput: ParentTopicInput | null = null;
  // Where a supporter goes when this action has no one for them: the
  // campaign's general action. Looked up only when this one can turn people away.
  let generalAction: { slug: string; headline: string } | null = null;
  if (isNarrowTarget(campaign)) {
    const general = await fetchGeneralAction(admin, String(campaign.parent_campaign_id ?? campaign.id));
    generalAction = general && general.slug !== campaign.slug ? { slug: general.slug, headline: general.headline } : null;
  }
  // An action about a bill of its own shows that bill's journey, not the campaign's.
  let ownBillAction = false;
  if (campaign.parent_campaign_id) {
    const { data: parentRow } = await admin
      .from('campaigns')
      .select('id, slug, headline, description, bill_title, bill_ref, bill_level, bill_state, issue_area, issue_subtopic, ask, language, direction, campaign_type')
      .eq('id', campaign.parent_campaign_id)
      .eq('approval_status', 'approved')
      .single();
    parentCampaign = parentRow ? { slug: parentRow.slug, headline: parentRow.headline } : null;
    // When this is the campaign's only open action, the campaign's page opens
    // this one, so a link back to it would go nowhere.
    if (parentRow && isTopic(parentRow.campaign_type)) {
      const siblings = await fetchOpenActions(admin, parentRow.id);
      if (siblings.length === 1 && siblings[0].slug === campaign.slug) parentLink = false;
    }
    parentTopicInput = parentRow ?? null;
    ownBillAction = !!parentRow && actionBill(campaign, parentRow).own;
    if (parentRow) campaign.direction = actionPosition(campaign, parentRow).direction;
  }

  // What the campaign is about, in a few words, for the letter guide's first
  // question. Cached per campaign; null falls back to the generic greeting.
  const topic =
    isStory || topicPage || (campaign.campaign_type === 'signon' && !campaign.message_template)
      ? null
      : await getCampaignTopicWithParent({ ...campaign, parentHeadline: parentCampaign?.headline ?? null }, parentTopicInput);

  // A campaign that stopped collecting still renders: the link has been
  // shared and people will keep arriving on it. The participate flow does
  // not render, and the page says what happened and where to go instead.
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

  // White-label branding (unlisted campaigns only — the insert enforces this)
  const branded = !!(campaign.org_name || campaign.org_logo_url);
  const brandColor = campaign.brand_color || null;

  // Bill detail appears ONLY for campaigns explicitly flagged as an action on
  // a specific bill. Everything else stays a neutral issue with no bill.
  const billSpecific = !!(campaign.is_bill_specific && campaign.bill_congress && campaign.bill_type && campaign.bill_number);
  // Read before the identifiers below are cleared: the closed notice needs
  // them to tell a ballot question from a bill.
  const closedBill = {
    ref: campaign.bill_ref ?? null,
    level: campaign.bill_level ?? null,
    // Many policy questions carry a dormant Congress number and no bill.
    congress: billSpecific ? campaign.bill_congress ?? null : null,
  };
  const billCard = billSpecific
    ? await fetchBillCard(campaign.bill_congress!, campaign.bill_type!, campaign.bill_number!)
    : null;
  if (!billSpecific) {
    // Dormant federal bill identifiers must not reach the client at all, not
    // even in serialized props. A STATE weigh-in keeps its bill reference and
    // link (AB 280, Question 6) so the page can show what it is about.
    campaign.bill_congress = null;
    campaign.bill_type = null;
    campaign.bill_number = null;
    if (campaign.bill_level !== 'state') {
      campaign.bill_ref = null;
      campaign.bill_title = null;
      campaign.bill_url = null;
    }
  }

  // Official weigh-ins only: the dates for the facts line and the structured
  // data, and up to four other open questions on the same subject.
  const official = !!campaign.is_official;
  let updatedAt: string | null = null;
  let related: { slug: string; headline: string }[] = [];
  if (official) {
    const { data: extra } = await admin
      .from('campaigns')
      .select('updated_at')
      .eq('id', campaign.id)
      .single();
    updatedAt = (extra?.updated_at as string | null) ?? null;
    if (campaign.issue_area) {
      const { data: rel } = await admin
        .from('campaigns')
        .select('slug, headline')
        .eq('issue_area', campaign.issue_area)
        .eq('status', 'active')
        .eq('approval_status', 'approved')
        .eq('visibility', 'public')
        .eq('campaign_type', 'advocacy')
        .eq('is_official', true)
        .neq('id', campaign.id)
        .order('created_at', { ascending: false })
        .limit(4);
      related = (rel ?? []) as { slug: string; headline: string }[];
    }
  }
  const seoRow = official
    ? { ...campaign, updated_at: updatedAt, outcome: closedOutcome, outcome_note: closedOutcomeNote }
    : null;
  const facts = seoRow ? billFacts(seoRow) : null;
  const reviewed = official ? formatReviewedDate(updatedAt, campaign.language) : null;
  const es = campaign.language === 'es';
  const pg = campaignPageCopy(campaign.language);

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      {seoRow && (
        <>
          <JsonLd data={buildIssueJsonLd(seoRow)} />
          <JsonLd data={buildIssueBreadcrumbs(seoRow)} />
        </>
      )}
      {/* Organization branding banner */}
      {branded && (
        <div
          className="mb-6 p-4 bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 flex items-center gap-4"
          style={brandColor ? { borderTop: `4px solid ${brandColor}` } : undefined}
        >
          {campaign.org_logo_url && (
            <img
              src={campaign.org_logo_url}
              alt={pg.logoAlt(campaign.org_name)}
              className="h-12 max-w-[180px] object-contain shrink-0"
            />
          )}
          {campaign.org_name && (
            <div className="min-w-0">
              <p className="text-xs text-gray-500 dark:text-gray-400">{campaign.language === 'es' ? 'Una campaña de' : 'A campaign by'}</p>
              {campaign.org_url ? (
                <a
                  href={campaign.org_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-base font-semibold text-gray-900 dark:text-white hover:underline"
                >
                  {campaign.org_name}
                </a>
              ) : (
                <p className="text-base font-semibold text-gray-900 dark:text-white">{campaign.org_name}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Campaign header */}
      <div className="mb-8">
        {parentCampaign && parentLink && (
          <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
            {pg.partOf}{' '}
            <Link href={`/campaign/${parentCampaign.slug}`} className="font-medium text-purple-700 dark:text-purple-300 hover:underline">
              {parentCampaign.headline}
            </Link>
          </p>
        )}
        <div className="flex items-center gap-2 mb-3">
          {campaign.issue_area && (
            <span className="px-3 py-1 text-xs font-medium rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300">
              {campaign.issue_area}
            </span>
          )}
          {isStory ? (
            <span className="px-3 py-1 text-xs font-medium rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300">
              {es ? 'Comparta su historia' : 'Share your story'}
            </span>
          ) : topicPage ? null : (
            <span className="px-3 py-1 text-xs font-medium rounded-full bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400 capitalize">
              {campaign.target_level === 'both'
                ? (es ? 'El Congreso y su estado' : 'Congress and your state')
                : campaign.target_level === 'state' && campaign.bill_state
                  ? (US_STATES.find((s) => s.code === campaign.bill_state)?.name ?? campaign.bill_state)
                  : campaign.target_level === 'federal'
                    ? (es ? 'El Congreso' : 'Congress')
                    : campaign.target_level === 'state' ? pg.levelState : campaign.target_level === 'local' ? pg.levelLocal : campaign.target_level}
            </span>
          )}
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mb-3">
          {campaign.headline}
        </h1>
        <p className="text-gray-600 dark:text-gray-300 leading-relaxed">
          {campaign.description}
        </p>

        {/* What this is about and when it was last looked at. */}
        {official && (facts || reviewed) && (
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            {facts && (
              <>
                {facts.ballotMeasure ? pg.measure : pg.bill}:{' '}
                {facts.url ? (
                  <a href={facts.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                    {facts.identifier}
                  </a>
                ) : (
                  facts.identifier
                )}
              </>
            )}
            {facts && reviewed && ' · '}
            {reviewed && `${es ? 'Revisado por última vez el' : 'We last checked this on'} ${reviewed}`}
          </p>
        )}

        {/* The ask, where the person being asked can read it. It already
            shapes every letter; stating it plainly means nobody has to infer
            what they are agreeing to do. */}
        {campaign.ask && (
          <p className="mt-4 rounded-lg border-l-4 border-purple-600 dark:border-purple-500 bg-purple-50 dark:bg-purple-900/20 py-3 pl-4 pr-3 text-[15px] font-medium text-gray-900 dark:text-white">
            {campaign.ask}
          </p>
        )}

        {/* A local case has a background page: what is proposed, in a table,
            with the record it came from. The campaign carries two talking
            points, so the detail has to live somewhere a reader can reach. */}
        {(() => {
          const background = LOCAL_ACTIONS.find((a) => a.campaignSlug === campaign.slug);
          if (!background) return null;
          return (
            <Link
              href={`/advocacy/${background.slug}`}
              className="mt-3 inline-flex items-center gap-1.5 text-sm text-purple-700 dark:text-purple-300 hover:underline"
            >
              {pg.localBackground} &rarr;
            </Link>
          );
        })()}

        {/* Where do you stand? — both sides, visually equal, neither emphasized */}
        {campaign.is_official && campaign.case_for && campaign.case_against && (
          <div className="mt-6">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-3">
              {closed
                ? participateCopy(campaign.language).closedBothSides
                : campaign.language === 'es' ? 'Los dos lados' : 'The two sides'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-4 bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 flex flex-col">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">{campaign.language === 'es' ? 'Argumentos a favor' : 'The case for'}</p>
                <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed flex-1">{campaign.case_for}</p>
                {campaign.source_for_url && campaign.source_for_label && (
                  <a
                    href={campaign.source_for_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 text-xs text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 hover:underline"
                  >
                    {es ? 'Fuente' : 'Source'}: {campaign.source_for_label} &rarr;
                  </a>
                )}
              </div>
              <div className="p-4 bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 flex flex-col">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">{campaign.language === 'es' ? 'Argumentos en contra' : 'The case against'}</p>
                <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed flex-1">{campaign.case_against}</p>
                {campaign.source_against_url && campaign.source_against_label && (
                  <a
                    href={campaign.source_against_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 text-xs text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 hover:underline"
                  >
                    {es ? 'Fuente' : 'Source'}: {campaign.source_against_label} &rarr;
                  </a>
                )}
              </div>
            </div>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">
              {es ? 'My Democracy no toma partido. Cada fuente habla por un solo lado.' : 'My Democracy does not take a side. Each source speaks for one side only.'}
            </p>
          </div>
        )}

        {/* Bill detail — ONLY for campaigns explicitly flagged as an action on
            a specific bill. Neutral issues never reference a bill. */}
        {billSpecific && (
          billCard ? (
            <div className="mt-6 p-5 bg-surface dark:bg-gray-800 rounded-xl border-2 border-purple-300 dark:border-purple-700">
              <p className="text-xs font-semibold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-2">
                {es ? 'El proyecto de ley' : 'The bill this is about'}
              </p>
              <a
                href={billCard.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-base font-bold text-gray-900 dark:text-white hover:text-purple-700 dark:hover:text-purple-300 hover:underline"
              >
                {billCard.ref}: {billCard.title}
              </a>
              {billCard.summary && billCard.summarySource === 'crs' && (
                <div className="mt-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">{es ? 'Qué hace' : 'What it does'}</p>
                  <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">{billCard.summary}</p>
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-gray-600 dark:text-gray-400">
                {billCard.sponsor && (
                  <span>
                    <span className="font-semibold text-gray-700 dark:text-gray-300">{es ? 'Presentado por:' : 'Introduced by:'}</span>{' '}
                    {billCard.sponsor.name}
                    {billCard.sponsor.party || billCard.sponsor.state
                      ? ` (${[billCard.sponsor.party, billCard.sponsor.state].filter(Boolean).join('-')})`
                      : ''}
                  </span>
                )}
                {billCard.cosponsorCount !== null && (
                  <span>
                    <span className="font-semibold text-gray-700 dark:text-gray-300">{es ? 'Otros legisladores que lo respaldan:' : 'Other lawmakers signed on:'}</span> {billCard.cosponsorCount}
                  </span>
                )}
              </div>
              {billCard.latestAction && (
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  <span className="font-semibold text-gray-700 dark:text-gray-300">{es ? 'Último paso:' : 'Latest step:'}</span>{' '}
                  {billCard.latestAction}
                  {billCard.latestActionDate ? ` (${new Date(billCard.latestActionDate + 'T12:00:00').toLocaleDateString(pg.dateLocale, { month: 'short', day: 'numeric', year: 'numeric' })})` : ''}
                </p>
              )}
            </div>
          ) : campaign.bill_url ? (
            // Congress.gov fetch unavailable — fall back to a simple link.
            <a
              href={campaign.bill_url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 block text-sm text-purple-700 dark:text-purple-300 hover:underline"
            >
              {pg.billFallbackLabel}<span className="font-medium">{campaign.bill_title || pg.billFallbackLink}</span>
            </a>
          ) : null
        )}
        {/* Social proof bar. A small count works against the campaign, so
            nothing is shown until it reaches the first milestone. */}
        {closed ? null : (isStory ? storiesCount : isSignOn ? signatureCount : topicPage ? participantCount : lettersCount) < SOCIAL_PROOF_MIN ? (
          <div className="mt-4 flex justify-end">
            <CopyLinkButton slug={campaign.slug} lang={campaign.language} />
          </div>
        ) : (
        <div className="mt-4 p-3 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-700 rounded-xl">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <svg aria-hidden="true" className="w-5 h-5 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              {isStory ? (
                <>
                  <span className="text-lg font-bold text-purple-700 dark:text-purple-300">
                    {storytellers}
                  </span>
                  <span className="text-sm text-purple-600 dark:text-purple-400">
                    {pg.personHasShared(storytellers)}
                  </span>
                </>
              ) : isSignOn ? (
                <span className="text-sm text-purple-600 dark:text-purple-400">
                  <span className="text-lg font-bold text-purple-700 dark:text-purple-300">{signatureCount}</span>
                  {` ${pg.signaturesWord(signatureCount)}`}
                </span>
              ) : topicPage ? (
                <span className="text-sm text-purple-600 dark:text-purple-400">
                  <span className="text-lg font-bold text-purple-700 dark:text-purple-300">{participantCount}</span>
                  {` ${pg.peopleWord(participantCount)}`}
                </span>
              ) : (
                <span className="text-sm text-purple-600 dark:text-purple-400">
                  <span className="text-lg font-bold text-purple-700 dark:text-purple-300">{participantCount}</span>
                  {` ${pg.peopleWord(participantCount)}`}
                  <span className="mx-1.5 text-purple-400">·</span>
                  <span className="text-lg font-bold text-purple-700 dark:text-purple-300">{lettersCount}</span>
                  {` ${pg.lettersWord(lettersCount)}`}
                </span>
              )}
            </div>
            <CopyLinkButton slug={campaign.slug} lang={campaign.language} />
          </div>
          {/* Progress bar toward next milestone */}
          {(() => {
            // The line under the bar counts people, so the bar does too.
            const count = isSignOn ? signatureCount : figures.progress;
            const milestones = [10, 25, 50, 100, 250, 500, 1000];
            const next = milestones.find(m => m > count) ?? milestones[milestones.length - 1];
            const pct = Math.min((count / next) * 100, 100);
            return (
              <div>
                <div className="w-full bg-purple-200 dark:bg-purple-800 rounded-full h-2">
                  <div className="h-2 rounded-full bg-purple-600 dark:bg-purple-400 transition-all" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-xs text-purple-500 dark:text-purple-400 mt-1 text-right">
                  {isStory ? pg.progressStories(count) : isSignOn ? pg.progressSignatures(count) : topicPage ? pg.progressPeople(count) : pg.progressLetters(count)}
                </p>
              </div>
            );
          })()}
        </div>
        )}
      </div>

      {/* A closed campaign ends here: the banner, the outcome, a way onward. */}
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
        />
      ) : (
      <>
      {/* The letter, in full, before anyone is asked to put their name to it. */}
      {isSignOn && campaign.letter_body && (
        <section className="mb-8 bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">{pg.readTheLetter}</h2>
          <div className="whitespace-pre-wrap text-gray-700 dark:text-gray-300 leading-relaxed">
            {campaign.letter_body}
          </div>
          {signatureCount > 0 && (
            <p className="mt-6 pt-4 border-t border-rule dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300">
              {pg.signedCount(signatureCount)}
              {shownNames.length > 0 && (
                <>
                  {' '}
                  {shownNames.map((p) => [p.name, p.city].filter(Boolean).join(', ')).join(' · ')}
                </>
              )}
            </p>
          )}
        </section>
      )}

      {/* The campaign's contributed language, in the open (two-block model) */}
      {!isStory && !isSignOn && !topicPage && campaign.message_template && (
        <CampaignTalkingPoints
          template={campaign.message_template}
          {...(LOCAL_ACTIONS.some((a) => a.campaignSlug === campaign.slug)
            ? {}
            : { orgName: campaign.org_name ?? null })}
          accent={campaign.brand_color ?? null}
          language={campaign.language}
          coverage={effectiveCoverage(campaign)}
        />
      )}

      {/* Bill journey — parent campaigns show where the legislation stands */}
      {!isStory && !isSignOn && (!campaign.parent_campaign_id || ownBillAction) && (
        <BillJourney
          holderId={ownBillAction ? campaign.parent_campaign_id ?? undefined : undefined}
          campaign={{
            id: campaign.id,
            bill_ref: campaign.bill_ref ?? null,
            bill_level: campaign.bill_level ?? null,
            bill_state: campaign.bill_state ?? null,
            bill_title: campaign.bill_title ?? null,
          }}
          language={campaign.language}
        />
      )}

      {/* A campaign made of actions has no form of its own: it lists them. */}
      {topicPage ? (
        <section className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">{pg.actionsTitle}</h2>
          {openActions.length === 0 ? (
            <p className="text-gray-600 dark:text-gray-300">{pg.actionsNone}</p>
          ) : (
            <OpenActionsList actions={openActions} copy={pg} />
          )}
        </section>
      ) : (
      <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-6">
          {isStory ? (es ? 'Comparta su historia' : 'Share Your Story') : isSignOn ? (campaign.message_template ? (es ? 'Escriba a sus funcionarios' : 'Write to your officials') : pg.signTheLetter) : (es ? 'Escriba a sus funcionarios' : 'Write to your officials')}
        </h2>
        {isStory ? (
          <StorytellerFlow campaign={campaign} />
        ) : isSignOn ? (
          <SignOnChoice campaign={campaign} parentCampaign={parentLink ? parentCampaign : null} topic={topic} surface={surface} />
        ) : (
          <CampaignParticipate campaign={campaign} parentCampaign={parentLink ? parentCampaign : null} generalAction={generalAction} topic={topic} surface={surface} />
        )}
      </div>
      )}

      {/* The other ways to take part, under the campaign's own card. */}
      {!topicPage && openActions.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">{pg.otherWaysTitle}</h2>
          {listIntro(campaign.description) && (
            <p className="text-sm text-gray-700 dark:text-gray-300 mb-3">{listIntro(campaign.description)}</p>
          )}
          <OpenActionsList actions={openActions} copy={pg} />
        </section>
      )}
      </>
      )}

      {related.length > 0 && (
        <nav aria-label={es ? 'Temas relacionados' : 'Related issues'} className="mt-8">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2">
            {es ? 'Temas relacionados' : 'Related issues'}
          </h2>
          <ul className="space-y-1.5">
            {related.map((r) => (
              <li key={r.slug}>
                <Link href={`/campaign/${r.slug}`} className="text-sm text-purple-700 dark:text-purple-300 hover:underline">
                  {r.headline}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
