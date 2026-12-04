import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveOrgContext, canActForCampaign } from '@/lib/org-context';
import { CampaignForm } from '@/components/campaign/CampaignForm';

export const metadata: Metadata = {
  title: 'Start a campaign | My Democracy',
  description: 'Create a shareable campaign page to rally others around an issue you care about.',
};

const COPY = {
  topic: {
    heading: 'Start a campaign',
    subtitle: 'Name your campaign first. Then add the actions people can take, such as letters to officials or story collection.',
    what: 'A campaign is the issue you are working on. Each campaign holds actions: ways for supporters to take part, such as writing to their officials or sharing a story.',
    points: [
      'Create the campaign with a name and a short description.',
      'Add actions to it, such as letters to officials or story collection.',
      'See everyone who took part across all of its actions in one place.',
    ],
  },
  advocacy: {
    heading: 'Start a letter campaign',
    subtitle: 'Create a shareable page so others can contact their representatives about your issue.',
    what: 'Ask people to write to their elected officials about an issue. You set the issue and your points. Each supporter writes their own letter to their own officials.',
    points: [
      'Supporters open one link to take part.',
      "Each supporter's letter goes to their own officials.",
      'See how many people took part and how many letters were sent.',
    ],
  },
  signon: {
    heading: 'Start a sign-on letter',
    subtitle: 'Write one letter and let supporters put their name to it.',
    what: 'Write a single letter. Supporters read it and add their name and address. You send it to each office with its signers attached.',
    points: [
      'Supporters open one link, read the letter and sign it.',
      'Each office gets the letter with the names of its own constituents.',
      'See how many people signed.',
    ],
  },
  storytelling: {
    heading: 'Start a Storytelling Campaign',
    subtitle: 'Collect personal stories from your supporters. Each person is guided step by step, and their story is saved to your campaign page.',
    what: 'Collect personal stories from your supporters. A guided chat helps each person write their story in their own words. They choose how they’re credited, and it’s saved to your campaign page.',
    points: [
      'Share the link with the people you want to hear from. Supporters write their story with guided help.',
      'They choose how they’re credited and how their story may be used.',
      'Every story lands on your campaign page, where you can read them all and download a spreadsheet.',
    ],
  },
};

export default async function CreateCampaignPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; parent?: string; parent_name?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const { type, parent, parent_name } = await searchParams;
  const isStory = type === 'storytelling';
  const isSignon = type === 'signon';
  // The first screen is the campaign, not the action: with no type and no
  // campaign to add to, this creates a new campaign.
  const isTopic = !type && !parent;
  // Adding a step to an existing campaign: say so, or people think they
  // lost their place and are starting a second, unrelated campaign.
  const copy = parent && isSignon
    ? {
        ...COPY.signon,
        heading: parent_name ? `Add a sign-on letter to “${parent_name}”` : 'Add a sign-on letter to your campaign',
        subtitle: 'Supporters sign the letter at its own link. The signatures are added to your campaign totals.',
      }
    : parent && isStory
    ? {
        ...COPY.storytelling,
        heading: parent_name ? `Add a story collection to “${parent_name}”` : 'Add a story collection to your campaign',
        subtitle: 'Supporters share their story at its own link. The stories are added to your campaign totals.',
      }
    : parent
    ? {
        ...COPY.advocacy,
        heading: parent_name ? `Add an action to “${parent_name}”` : 'Add an action to your campaign',
        subtitle: 'An action is one way to take part in your campaign. For example, an action can ask a committee to pass the bill. Each action has its own link and its own list of officials.',
      }
    : isTopic ? COPY.topic : isSignon ? COPY.signon : isStory ? COPY.storytelling : COPY.advocacy;
  const createPath = `/campaign/create${isTopic ? '' : isSignon ? '?type=signon' : isStory ? '?type=storytelling' : '?type=advocacy'}`;

  // Campaigns are run by advocacy organizations. Signed-in constituents get a
  // clear explanation + how to get an org account, not a mystery 403.
  // The campaign's bill, for the line that replaces the bill picker when an
  // action is added. Read only after the person is checked against the campaign.
  let parentBill: string | null = null;
  let parentDirection: 'support' | 'oppose' | null = null;
  if (user) {
    const admin = createAdminClient();
    // A teammate acts for their organization, so its account type decides.
    const orgCtx = await resolveOrgContext(user.id);
    const { data: creatorProfile } = await admin
      .from('profiles')
      .select('account_type')
      .eq('user_id', orgCtx.orgUserId)
      .single();
    if (creatorProfile?.account_type !== 'organization') {
      return (
        <div className="max-w-2xl mx-auto px-4 py-12 text-center">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">Campaigns are for advocacy organizations</h1>
          <p className="text-gray-600 dark:text-gray-400 mb-6 max-w-lg mx-auto">
            Running a campaign on My Democracy is for advocacy groups, nonprofits, and civic organizations. As an
            individual, you can write about an open issue or write to your officials
            directly. It takes about two minutes.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center mb-8">
            <Link href="/issues" className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg">
              See open issues
            </Link>
            <Link href="/contact" className="px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium rounded-lg">
              Contact your officials
            </Link>
          </div>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Organizations can{' '}
            <Link href="/for-organizations#apply" className="text-purple-600 dark:text-purple-400 hover:underline">
              apply for the advocacy platform pilot
            </Link>
            .
          </p>
        </div>
      );
    }
    if (parent) {
      const { data: parentRow } = await admin
        .from('campaigns')
        .select('creator_id, org_user_id, bill_ref, bill_title, direction')
        .eq('id', parent)
        .maybeSingle();
      if (parentRow && (parentRow.direction === 'support' || parentRow.direction === 'oppose') && (await canActForCampaign(user.id, parentRow))) {
        parentDirection = parentRow.direction;
      }
      if (parentRow && parentRow.bill_ref && (await canActForCampaign(user.id, parentRow))) {
        parentBill = parentRow.bill_title ? `${parentRow.bill_ref}, ${parentRow.bill_title}` : String(parentRow.bill_ref);
      }
    }
  }

  // Logged-out visitors get a public explainer instead of a cold redirect to
  // the login box. The explainer has to say that campaigns are for
  // organizations, or a constituent signs up and lands on a 403.
  if (!user) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-8">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{copy.heading}</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-2">{copy.subtitle}</p>
        </div>

        <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
          <p className="text-gray-700 dark:text-gray-200">{copy.what}</p>
          <ul className="mt-4 space-y-2">
            {copy.points.map((pt) => (
              <li key={pt} className="flex items-start gap-2 text-sm text-gray-600 dark:text-gray-300">
                <svg className="w-5 h-5 text-purple-600 dark:text-purple-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                <span>{pt}</span>
              </li>
            ))}
          </ul>

          <div className="mt-6 p-4 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-700 rounded-xl">
            <p className="text-sm text-purple-800 dark:text-purple-200 mb-1 font-medium">
              Campaigns are run by advocacy organizations.
            </p>
            <p className="text-sm text-purple-800 dark:text-purple-200 mb-3">
              Running a campaign needs an organization account, which we set up for advocacy groups, nonprofits, and
              civic organizations. A personal account cannot create one. If you represent an organization, apply for
              the pilot and we will get your account set up. If you already have an organization account, sign in.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <Link
                href="/for-organizations#apply"
                className="flex-1 text-center px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors"
              >
                Apply for an organization account
              </Link>
              <Link
                href={`/login?redirectTo=${encodeURIComponent(createPath)}`}
                className="flex-1 text-center px-4 py-2.5 border-2 border-purple-600 text-purple-600 dark:text-purple-400 dark:border-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 text-sm font-medium rounded-lg transition-colors"
              >
                Sign in
              </Link>
            </div>
          </div>
        </div>

        <p className="text-center text-sm text-gray-500 dark:text-gray-400 mt-6">
          Individuals can{' '}
          <Link href="/issues" className="text-purple-600 dark:text-purple-400 hover:underline font-medium">write about an open issue</Link>
          {' '}or{' '}
          <Link href="/contact" className="text-purple-600 dark:text-purple-400 hover:underline font-medium">write to your officials</Link>{' '}without an organization account.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <div className="text-center mb-8">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{copy.heading}</h1>
        <p className="text-gray-600 dark:text-gray-400 mt-2">{copy.subtitle}</p>
      </div>

      <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
        <CampaignForm initialType={isTopic ? 'topic' : isSignon ? 'signon' : isStory ? 'storytelling' : 'advocacy'} parentBill={parentBill} parentDirection={parentDirection} />
      </div>
    </div>
  );
}
