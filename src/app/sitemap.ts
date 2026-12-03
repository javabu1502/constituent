import type { MetadataRoute } from 'next';
import { createAdminClient } from '@/lib/supabase';
import { US_STATES } from '@/lib/constants';
import { getAllFederalLegislators } from '@/lib/legislators';
import { POLICY_TOPICS } from '@/lib/policy-topics';
import { LOCAL_ACTIONS } from '@/data/local-actions';
import { slugsForState } from '@/lib/state-legislator-slug';
import { sitemapIssueEntries } from '@/lib/weigh-in-seo';

// Rebuilt hourly. Without this the file is generated once at deploy time, so an
// issue closed afterwards stays out (or in) until the next deploy.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://www.mydemocracy.app';

  const staticPages: MetadataRoute.Sitemap = [
    { url: baseUrl, changeFrequency: 'weekly', priority: 1 },
    { url: `${baseUrl}/representatives`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/legislators`, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${baseUrl}/trends`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${baseUrl}/vote`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/issues`, changeFrequency: 'daily', priority: 0.8 },
    // One address per policy topic. /issues alone is a single URL behind a
    // client-side filter, so a search for "gun bills in congress" had nowhere
    // specific to land.
    ...POLICY_TOPICS.filter((t) => t.slug !== 'other').map((t) => ({
      url: `${baseUrl}/issues/${t.slug}`,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    })),
    { url: `${baseUrl}/advocacy`, changeFrequency: 'weekly', priority: 0.8 },
    // Pages for what people actually type when they mean to act now, rather
    // than to read about how a bill becomes law. The guides cover the second
    // kind well and had nothing for the first.
    { url: `${baseUrl}/email-my-representative`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/email-my-senator`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/contact-my-state-representative`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/write-a-letter-to-congress`, changeFrequency: 'monthly', priority: 0.9 },
    // Measured here, so it is the one page an answer engine has a reason to cite.
    { url: `${baseUrl}/research/how-hard-is-it-to-contact-your-legislature`, changeFrequency: 'monthly', priority: 0.8 },
    // A local case is the kind of thing people search for by name once a
    // notice lands in their mailbox, so each gets its own address.
    ...LOCAL_ACTIONS.map((a) => ({
      url: `${baseUrl}/advocacy/${a.slug}`,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    })),
    { url: `${baseUrl}/for-organizations`, changeFrequency: 'weekly', priority: 0.6 },
    { url: `${baseUrl}/contact`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/about`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/team`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/privacy`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/terms`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${baseUrl}/guides`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-contact-your-congressman`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-contact-your-state-legislators`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/write-effective-letter-to-congress`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-a-bill-becomes-law`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/tell-your-story`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-run-a-successful-campaign`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-register-to-vote`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-attend-a-town-hall`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-get-involved-in-local-politics`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-track-legislation`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/who-are-my-representatives`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-vote-in-a-primary-election`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/what-does-my-congressman-do`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/understanding-your-ballot`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-congress-votes`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/what-is-gerrymandering`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/constituent-services`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-government-spending-works`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-organize-your-neighbors`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-testify-at-a-public-hearing`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/news-media-literacy`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/civic-engagement-new-citizens`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-comment-on-regulations`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/social-media-advocacy`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/executive-orders`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-the-supreme-court-works`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/state-vs-federal-power`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-research-candidates`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/ballot-measures`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-to-start-a-petition`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/write-op-ed-letter-to-editor`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/civic-engagement-for-students`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-primaries-and-caucuses-work`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-impeachment-works`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-the-census-works`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/guides/how-local-government-works`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/regulations`, changeFrequency: 'daily', priority: 0.8 },
  ];

  // Fetch dynamic campaign slugs
  let campaignPages: MetadataRoute.Sitemap = [];
  try {
    const admin = createAdminClient();
    // Only public, approved, official issues belong in the sitemap, open ones
    // and ones closed with a recorded outcome (a record of what happened).
    // Unlisted campaigns (all storytelling ones) are shared by link only and
    // must never be handed to search engines.
    const { data: campaigns } = await admin
      .from('campaigns')
      .select('slug, created_at, updated_at, status, outcome, is_official, visibility, approval_status, campaign_type')
      .eq('visibility', 'public')
      .eq('campaign_type', 'advocacy')
      .eq('approval_status', 'approved')
      .eq('is_official', true)
      .or('status.eq.active,and(status.eq.paused,outcome.not.is.null)')
      .order('created_at', { ascending: false })
      .limit(2000);

    if (campaigns) {
      campaignPages = sitemapIssueEntries(campaigns);
    }
  } catch {
    // Supabase unavailable at build time — skip dynamic campaigns
  }

  // State hub pages (higher priority — comprehensive info hubs)
  const stateHubPages: MetadataRoute.Sitemap = US_STATES.map((s) => ({
    url: `${baseUrl}/states/${s.name.toLowerCase().replace(/\s+/g, '-')}`,
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }));

  // State legislator pages
  const statePages: MetadataRoute.Sitemap = US_STATES.map((s) => ({
    url: `${baseUrl}/legislators/${s.name.toLowerCase().replace(/\s+/g, '-')}`,
    changeFrequency: 'weekly' as const,
    priority: 0.7,
  }));

  // States index page
  const statesIndexPage: MetadataRoute.Sitemap = [
    { url: `${baseUrl}/states`, changeFrequency: 'monthly', priority: 0.8 },
  ];

  // Individual legislator profile pages
  const repPages: MetadataRoute.Sitemap = getAllFederalLegislators().map((leg) => ({
    url: `${baseUrl}/rep/${leg.id}`,
    changeFrequency: 'weekly' as const,
    priority: 0.7,
  }));

  // Every state legislator gets an address. This is the largest surface the
  // site has: 7,000-odd people that nothing else covers well, against the 537
  // in Congress who are covered everywhere. The pages render on demand, so
  // this listing is how they get found at all.
  const stateLegislatorPages: MetadataRoute.Sitemap = US_STATES.flatMap((s) => {
    const stateSlug = s.name.toLowerCase().replace(/\s+/g, '-');
    return slugsForState(s.code).map((e) => ({
      url: `${baseUrl}/legislators/${stateSlug}/${e.slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.5,
    }));
  });

  // /vote/[state] SEO redirect pages
  const voteStatePages: MetadataRoute.Sitemap = US_STATES.map((s) => ({
    url: `${baseUrl}/vote/${s.name.toLowerCase().replace(/\s+/g, '-')}`,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }));

  return [
    ...staticPages,
    ...statesIndexPage,
    ...stateHubPages,
    ...voteStatePages,
    ...statePages,
    ...repPages,
    ...campaignPages,
    ...stateLegislatorPages,
  ];
}
