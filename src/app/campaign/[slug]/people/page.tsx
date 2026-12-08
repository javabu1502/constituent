import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { canActForCampaign } from '@/lib/org-context';
import { isDemoCampaign } from '@/lib/demo';
import { DemoBanner } from '@/components/demo/DemoBanner';
import { getCountsIndex } from '@/lib/campaign-counts';
import { actionPeople, type PersonEntry } from '@/lib/action-people';
import { actionKind, actionCountLine, ACTION_KIND_LABELS } from '@/lib/campaign-actions';
import { deliveryStatusLabel, deliveryMethodLabel } from '@/lib/delivery-status';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export const metadata: Metadata = { title: 'Who took part | My Democracy' };

/** At most this many people on screen. The file has everyone. */
const SHOWN = 500;

const fmtDate = (iso: string | null | number) =>
  iso === null || iso === 0
    ? ''
    : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });

function entryLine(e: PersonEntry): string {
  if (e.kind === 'story') return 'Shared a story';
  if (e.kind === 'signature') return 'Signed the letter';
  if (e.kind === 'participation') return 'Took part';
  const outcome = e.status ? deliveryStatusLabel(e.status) : e.method ? deliveryMethodLabel(e.method) : null;
  return [e.official ? `To ${e.official}` : 'To an official', outcome].filter(Boolean).join(' · ');
}

/**
 * Who took part in one action: that action's own rows and nothing from the
 * campaign's other actions. The people are the ones its row in the actions
 * list counts, from the same rows, so the two numbers always agree.
 * For the organisation that runs the campaign, and read-only on the demo.
 */
export default async function ActionPeoplePage({ params }: PageProps) {
  const { slug } = await params;
  const admin = createAdminClient();
  const { data: campaign } = await admin.from('campaigns').select('*').eq('slug', slug).maybeSingle();
  if (!campaign) notFound();

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isOwner = !!user && (await canActForCampaign(user.id, campaign));
  const isDemo = !isOwner && isDemoCampaign(campaign);
  if (!isOwner && !isDemo) {
    if (!user) redirect(`/login?redirectTo=${encodeURIComponent(`/campaign/${slug}/people`)}`);
    redirect(`/campaign/${slug}`);
  }

  const { data: parent } = campaign.parent_campaign_id
    ? await admin.from('campaigns').select('slug, headline').eq('id', campaign.parent_campaign_id).maybeSingle()
    : { data: null };
  const hubSlug = (parent?.slug as string | undefined) ?? slug;
  const hubName = (parent?.headline as string | undefined) ?? (campaign.headline as string);

  const index = await getCountsIndex(admin, [
    { id: campaign.id as string, slug, parent_campaign_id: (campaign.parent_campaign_id as string | null) ?? null },
  ]);
  const kind = actionKind(campaign.campaign_type);
  const summary = index?.own(campaign.id as string) ?? null;
  const people = index ? actionPeople(index.ownRows(campaign.id as string)) : [];
  const count = summary ? actionCountLine(kind, summary) : null;
  // The file is built from the letter flow's records, so a story or sign-on
  // action would download with no one in it.
  const csv = !isDemo && campaign.is_official === false && kind !== 'story' && kind !== 'signon';

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {isDemo && <DemoBanner />}
      <div className="mb-6">
        <Link href={`/campaign/${hubSlug}/analytics`} className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
          &larr; {hubName}
        </Link>
      </div>

      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{campaign.headline}</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-2">
          {ACTION_KIND_LABELS[kind]}
          {summary && count && (
            <>
              {' · '}
              {summary.participants.toLocaleString()} {summary.participants === 1 ? 'person' : 'people'} took part · {count.value.toLocaleString()} {count.unit}
            </>
          )}
        </p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {(campaign.parent_campaign_id || kind === 'story') && (
            <Link href={`/campaign/${slug}/analytics`} className="font-medium text-purple-700 dark:text-purple-300 hover:underline">
              {kind === 'story' ? 'Read the stories' : 'Action details'}
            </Link>
          )}
          {csv && (
            <a href={`/api/campaigns/${slug}/participants?format=csv&own=1`} className="font-medium text-purple-700 dark:text-purple-300 hover:underline">
              Download people with an email address (CSV)
            </a>
          )}
        </div>
      </div>

      {!index ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">Counts unavailable. Try again in a minute.</p>
      ) : people.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">Nobody has taken part in this action yet.</p>
      ) : (
        <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700">
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {people.slice(0, SHOWN).map((p) => {
              const did = p.entries.some((e) => e.kind !== 'participation')
                ? p.entries.filter((e) => e.kind !== 'participation')
                : p.entries.slice(0, 1);
              const storyOnly = did.every((e) => e.kind === 'story');
              return (
                <li key={p.key} className="px-5 py-4 flex flex-col gap-2 sm:flex-row sm:justify-between sm:gap-6">
                  <div className="min-w-0 sm:w-64 sm:shrink-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white">
                      {p.name ?? (storyOnly ? 'A storyteller' : 'Name not given')}
                    </p>
                    {(p.city || p.state) && (
                      <p className="text-xs text-gray-500 dark:text-gray-400">{[p.city, p.state].filter(Boolean).join(', ')}</p>
                    )}
                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                      {fmtDate(p.firstMs)}
                      {fmtDate(p.lastMs) !== fmtDate(p.firstMs) ? ` to ${fmtDate(p.lastMs)}` : ''}
                    </p>
                  </div>
                  <ul className="min-w-0 flex-1 space-y-1">
                    {did.map((e, i) => (
                      <li key={i} className="text-sm text-gray-700 dark:text-gray-300">
                        {entryLine(e)}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
          {people.length > SHOWN && (
            <p className="px-5 py-3 text-xs text-gray-500 dark:text-gray-400 border-t border-rule dark:border-gray-700">
              Showing the {SHOWN.toLocaleString()} most recent of {people.length.toLocaleString()} people.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
