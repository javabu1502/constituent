/**
 * The campaign's contributed language, out in the open — the visible half of
 * the two-block model. Participants see exactly what the org adds to every
 * message BEFORE they write; everything else is their own words. Rendered on
 * campaign/stage pages and (collapsed) on the review step.
 */
import { campaignPageCopy } from '@/lib/copy/campaign-page';

export function CampaignTalkingPoints({
  template,
  orgName,
  accent,
  subtitle,
  language,
  coverage = 'all',
}: {
  template: string;
  /** Null drops the possessive: used where the byline already names the org. */
  orgName?: string | null;
  accent?: string | null;
  subtitle?: string;
  /** The campaign's language. Omitted, the text is English. */
  language?: string | null;
  /** 'fit' when the letter may leave out points that do not fit what the supporter said. */
  coverage?: 'all' | 'fit';
}) {
  const c = campaignPageCopy(language);
  const color = accent || '#7C3AED';
  return (
    <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8 mb-6">
      <div className="flex items-center gap-2 mb-1">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
          {orgName ? c.pointsTitleOrg(orgName) : c.pointsTitle}
        </h2>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
        {subtitle ?? (coverage === 'fit' ? c.pointsSubtitleFit : c.pointsSubtitle)}
      </p>
      <blockquote className="border-l-4 pl-4 py-1 text-sm text-gray-700 dark:text-gray-300 whitespace-pre-line" style={{ borderColor: color }}>
        {template}
      </blockquote>
    </div>
  );
}
