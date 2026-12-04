import Link from 'next/link';
import { kindLabel, type OpenAction } from '@/lib/topic-open-actions';
import type { CampaignPageCopy } from '@/lib/copy/campaign-page';

/**
 * The open actions of a campaign, one row each: its title, a line on what
 * it is about, what kind of action it is, and a link to its own page.
 */
export function OpenActionsList({ actions, copy }: { actions: OpenAction[]; copy: CampaignPageCopy }) {
  return (
    <ul className="space-y-3">
      {actions.map((a) => (
        <li key={a.slug}>
          <Link
            href={`/campaign/${a.slug}`}
            className="block rounded-xl border border-rule dark:border-gray-700 p-4 hover:border-purple-400 dark:hover:border-purple-500"
          >
            <span className="block text-base font-semibold text-gray-900 dark:text-white">{a.headline}</span>
            {a.summary && (
              <span className="block text-sm text-gray-700 dark:text-gray-300 mt-1">{a.summary}</span>
            )}
            {a.bill && (
              <span className="block text-sm text-gray-700 dark:text-gray-300 mt-1">{copy.aboutBill(a.bill.ref, a.bill.title)}</span>
            )}
            <span className="block text-sm text-gray-600 dark:text-gray-400 mt-1">{kindLabel(a.kind, copy)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
