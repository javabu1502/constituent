import type { Metadata } from 'next';
import { canActForCampaign } from '@/lib/org-context';
import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { openingQuestion } from '@/lib/opening-question';
import { actionBill } from '@/lib/action-bill';
import { CampaignForm, type CampaignEditInitial } from '@/components/campaign/CampaignForm';

export const metadata: Metadata = {
  title: 'Edit Campaign | My Democracy',
  description: 'Edit your campaign. Changes go live immediately, and your campaign link does not change.',
};

export default async function EditCampaignPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?redirectTo=${encodeURIComponent(`/campaign/${slug}/edit`)}`);
  }

  const admin = createAdminClient();
  const { data: campaign } = await admin
    .from('campaigns')
    .select('*')
    .eq('slug', slug)
    .single();

  if (!campaign || !(await canActForCampaign(user.id, campaign))) {
    notFound();
  }
  // A letter step carries structure (parent, goal, committee) that isn't
  // editable: recreate the step if it needs different targeting. A story
  // action or a sign-on action has none of that and is edited like any other
  // campaign of its kind.
  if (campaign.parent_campaign_id && campaign.campaign_type !== 'storytelling' && campaign.campaign_type !== 'signon') {
    redirect('/dashboard');
  }

  // An action is about its campaign's bill unless it has one of its own.
  const { data: parentRow } = campaign.parent_campaign_id
    ? await admin
        .from('campaigns')
        .select('bill_level, bill_state, bill_ref, bill_title, bill_url, direction')
        .eq('id', campaign.parent_campaign_id)
        .maybeSingle()
    : { data: null };
  const bill = actionBill(campaign, parentRow);
  const parentBill = parentRow?.bill_ref
    ? parentRow.bill_title ? `${parentRow.bill_ref}, ${parentRow.bill_title}` : String(parentRow.bill_ref)
    : null;

  const initial: CampaignEditInitial = {
    ownBill: campaign.parent_campaign_id ? bill.own : undefined,
    campaignType:
      campaign.campaign_type === 'storytelling' ? 'storytelling'
      : campaign.campaign_type === 'signon' ? 'signon'
      : campaign.campaign_type === 'topic' ? 'topic'
      : 'advocacy',
    letterBody: campaign.letter_body ?? '',
    isChild: !!campaign.parent_campaign_id,
    language: campaign.language === 'es' ? 'es' : 'en',
    headline: campaign.headline ?? '',
    description: campaign.description ?? '',
    // Creation stores category in issue_area and the picked issue in
    // issue_subtopic when a category was chosen — reverse that mapping here.
    issueArea: campaign.issue_subtopic || campaign.issue_area || '',
    issueCategory: campaign.issue_subtopic ? campaign.issue_area ?? '' : '',
    targetLevel: (campaign.target_level as 'federal' | 'state' | 'both' | 'local') ?? 'federal',
    direction: (campaign.direction as 'support' | 'oppose' | null) ?? '',
    messageTemplate: campaign.message_template ?? '',
    ask: campaign.ask ?? '',
    redirectUrl: campaign.redirect_url ?? '',
    extraRecipients: (
      ((campaign.target_filter as { recipients?: Array<{ name?: string; title?: string; email?: string }> } | null)?.recipients) ?? []
    ).map((r) => ({ name: r.name ?? '', title: r.title ?? '', email: r.email ?? '' })),
    recipientsMode: (campaign.target_filter as { recipients_mode?: string } | null)?.recipients_mode === 'when_no_member' ? 'when_no_member' : 'always',
    talkingPointsCoverage: campaign.talking_points_coverage === 'fit' ? 'fit' : 'all',
    socialToolkit: campaign.social_toolkit === true,
    socialTag: campaign.social_tag ?? '',
    storyPrompt: campaign.campaign_type === 'storytelling' ? campaign.story_prompt ?? '' : '',
    openingQuestion: openingQuestion(campaign) ?? '',
    usageStatement: campaign.usage_statement ?? '',
    usageTags: campaign.usage_tags ?? [],
    // An action shows its bill in the picker only when the bill is its own.
    resolvedBill: campaign.bill_ref && (!campaign.parent_campaign_id || bill.own)
      ? {
          level: campaign.bill_level === 'state' ? 'state' : 'federal',
          state: campaign.bill_state ?? undefined,
          ref: campaign.bill_ref,
          title: campaign.bill_title ?? '',
          url: campaign.bill_url ?? '',
        }
      : null,
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <div className="mb-6">
        <Link href={`/campaign/${slug}/analytics`} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
          &larr; Campaign hub
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white mt-2">{campaign.campaign_type === 'topic' ? 'Campaign details' : 'Edit Campaign'}</h1>
        <p className="text-gray-600 dark:text-gray-400 mt-1">{campaign.headline}</p>
      </div>

      <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
        <CampaignForm
          edit={{
            slug,
            initial,
          }}
          parentBill={parentBill}
        />
      </div>
    </div>
  );
}
