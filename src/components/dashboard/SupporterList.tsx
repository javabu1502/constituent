import Link from 'next/link';
import type { Supporter } from '@/lib/org-supporters';

/**
 * The people, by name.
 *
 * The supporters page showed a map and district counts and never once said
 * who anybody was. "Assembly District 1: 1 supporter" is not something an
 * organizer can act on. The point of a supporter list is to be able to call
 * someone, so this is the list.
 *
 * Owner-only by where it is rendered: /dashboard/supporters is the org's own
 * page and nothing here is reachable from the public org page or the embed.
 */
const SOURCE_LABEL: Record<string, string> = {
  joined: 'Joined',
  acted: 'Took part in a campaign',
  shared: 'Shared a story',
};

export const SUPPORTERS_PER_PAGE = 50;

export function SupporterList({
  supporters,
  anonymousActions,
  anonymousStories,
  page = 1,
  basePath = '/dashboard/supporters',
}: {
  /** Everyone; this component shows one page of them. */
  page?: number;
  basePath?: string;
  supporters: Supporter[];
  anonymousActions: number;
  anonymousStories: number;
}) {
  const sorted = [...supporters].sort((a, b) =>
    (a.name ?? a.email).localeCompare(b.name ?? b.email),
  );
  const pageCount = Math.max(1, Math.ceil(sorted.length / SUPPORTERS_PER_PAGE));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (current - 1) * SUPPORTERS_PER_PAGE;
  const shown = sorted.slice(start, start + SUPPORTERS_PER_PAGE);
  const pageHref = (n: number) => (n <= 1 ? `${basePath}#everyone` : `${basePath}?page=${n}#everyone`);
  const anonymous = anonymousActions + anonymousStories;

  if (supporters.length === 0) {
    return (
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Nobody yet. Share your sign-up page or run a campaign.
      </p>
    );
  }

  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-rule dark:border-gray-700">
        <table className="block md:table w-full text-sm">
          <thead className="hidden md:table-header-group bg-gray-50 dark:bg-gray-800/60 text-left">
            <tr className="text-gray-600 dark:text-gray-400">
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Email</th>
              <th className="px-4 py-2 font-medium">City and state</th>
              <th className="px-4 py-2 font-medium">District</th>
              <th className="px-4 py-2 font-medium">How they joined</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group divide-y divide-gray-100 dark:divide-gray-700">
            {shown.map((s) => {
              const districts = [
                s.upperDistrict ? `State Senate ${s.upperDistrict}` : null,
                s.lowerDistrict ? `State House or Assembly ${s.lowerDistrict}` : null,
              ].filter(Boolean);
              return (
                <tr key={s.email} className="block md:table-row px-4 py-3 md:p-0 text-gray-900 dark:text-gray-100">
                  <td className="block md:table-cell md:px-4 md:py-2 font-medium md:font-normal">{s.name || '(no name given)'}</td>
                  <td className="block md:table-cell md:px-4 md:py-2 break-all md:break-normal">
                    <a href={`mailto:${s.email}`} className="text-purple-700 dark:text-purple-300 hover:underline">
                      {s.email}
                    </a>
                  </td>
                  <td className="block md:table-cell md:px-4 md:py-2 text-gray-600 dark:text-gray-400">
                    <span className="md:hidden">City and state: </span>
                    {[s.city, s.state].filter(Boolean).join(', ') || 'No city on file'}
                  </td>
                  <td className="block md:table-cell md:px-4 md:py-2 text-gray-600 dark:text-gray-400">
                    <span className="md:hidden">District: </span>
                    {districts.length ? districts.join(' · ') : 'District not known'}
                  </td>
                  <td className="block md:table-cell md:px-4 md:py-2 text-gray-600 dark:text-gray-400">
                    <span className="md:hidden">How they joined: </span>
                    {[...s.sources].map((src) => SOURCE_LABEL[src] ?? src).join(', ')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pageCount > 1 && (
        <div className="mt-3 flex items-center gap-4 text-sm">
          {current > 1 ? (
            <Link href={pageHref(current - 1)} className="text-purple-700 dark:text-purple-300 hover:underline">
              Previous
            </Link>
          ) : null}
          {current < pageCount ? (
            <Link href={pageHref(current + 1)} className="text-purple-700 dark:text-purple-300 hover:underline">
              Next
            </Link>
          ) : null}
        </div>
      )}

      <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
        Showing {(start + 1).toLocaleString()}-{(start + shown.length).toLocaleString()} of {supporters.length.toLocaleString()}.
        {anonymous > 0 && (
          <>
            {' '}
            {anonymous} more took part or shared a story without leaving an email, so they are not listed.
          </>
        )}
      </p>
    </div>
  );
}
