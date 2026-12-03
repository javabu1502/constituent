import Link from 'next/link';
import { CopyLinkButton } from '@/components/campaign/CopyLinkButton';
import { EmbedCodeButton } from '@/components/campaign/EmbedCodeButton';
import { QrCodeButton } from '@/components/campaign/QrCodeButton';
import { DeleteCampaignButton } from '@/components/campaign/DeleteCampaignButton';
import { CloseCampaignButton } from '@/components/campaign/CloseCampaignButton';

const SECONDARY =
  'px-3 py-1.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium rounded-lg transition-colors';

/**
 * The controls for one campaign, in the header of its hub page. A step gets
 * the subset that applies to it: it is edited and deleted through its
 * campaign.
 */
export function CampaignHubToolbar({
  slug,
  headline,
  closed,
  stepCount,
  isStory,
  isStep,
  canEditAction = false,
  showImpactReport = true,
  participantsCsv = false,
}: {
  slug: string;
  headline: string;
  closed: boolean;
  stepCount: number;
  isStory: boolean;
  isStep: boolean;
  /** A sign-on action is edited on its own, like a story action. */
  canEditAction?: boolean;
  showImpactReport?: boolean;
  participantsCsv?: boolean;
}) {
  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/campaign/${slug}`}
          className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium rounded-lg transition-colors"
        >
          View public page
        </Link>
        {showImpactReport && (
          <Link href={`/campaign/${slug}/report`} className={SECONDARY}>
            Campaign report
          </Link>
        )}
        <CopyLinkButton slug={slug} />
        {!isStep && <EmbedCodeButton slug={slug} />}
        <QrCodeButton slug={slug} />
        {/* A letter step is edited through its campaign. A story action has
            no such structure, so it is edited on its own. */}
        {(!isStep || isStory || canEditAction) && (
          <Link href={`/campaign/${slug}/edit`} className={SECONDARY}>
            Edit
          </Link>
        )}
        <CloseCampaignButton
          slug={slug}
          headline={headline}
          closed={closed}
          stepCount={stepCount}
          isStory={isStory}
        />
        {!isStep && (
          <DeleteCampaignButton slug={slug} headline={headline} closed={closed} stepCount={stepCount} />
        )}
      </div>
      {participantsCsv && (
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
          <a
            href={`/api/campaigns/${slug}/participants?format=csv`}
            className="text-purple-700 dark:text-purple-300 hover:underline"
          >
            Download everyone who took part (CSV)
          </a>{' '}
          The file has each person&apos;s name, email, city and state, one row per person. People with no email on file are left out.
        </p>
      )}
    </div>
  );
}
