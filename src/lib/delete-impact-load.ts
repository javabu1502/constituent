import type { createAdminClient } from '@/lib/supabase';
import { buildCountsIndex, fetchInitiativeSources, initiativeLinks } from '@/lib/campaign-counts';
import { fetchAllRowsIn } from '@/lib/paged';
import type { DeleteImpact } from '@/lib/delete-impact';

type DbClient = ReturnType<typeof createAdminClient>;

export interface DeletePlan extends DeleteImpact {
  /** Actions under the campaign that hold stories: detached and closed, not deleted. */
  keepIds: string[];
}

/**
 * Work out what deleting a campaign touches, from the shared counts source.
 * Story rows are counted whatever their status, because a withdrawn story is
 * still a record that must not go. THROWS when a read fails, so the caller
 * never acts on a partial picture.
 */
export async function planDelete(db: DbClient, campaign: { id: string; parent_campaign_id?: string | null }): Promise<DeletePlan> {
  const links = await initiativeLinks(db, campaign.id);
  const ids = links.map((l) => l.id);
  const storyRows = await fetchAllRowsIn<{ id: string; campaign_id: string }>(ids, (slice, from, to) =>
    db.from('stories').select('id, campaign_id').in('campaign_id', slice).order('id').range(from, to),
  );
  if (!storyRows) throw new Error('Could not read the stories.');
  const perCampaign = new Map<string, number>();
  for (const r of storyRows) perCampaign.set(r.campaign_id, (perCampaign.get(r.campaign_id) ?? 0) + 1);

  const childIds = ids.filter((i) => i !== campaign.id);
  const keepIds = childIds.filter((i) => (perCampaign.get(i) ?? 0) > 0);
  const deletedIds = ids.filter((i) => !keepIds.includes(i));

  const src = await fetchInitiativeSources(db, ids);
  if (!src) throw new Error('Could not read the letters for this campaign.');
  const index = buildCountsIndex(links, src.rows, src.actions, src.stories, src.signatures);

  return {
    keepIds,
    isAction: !!campaign.parent_campaign_id,
    actions: childIds.length - keepIds.length,
    letters: index.initiative(campaign.id).messages,
    signatures: deletedIds.reduce((n, i) => n + index.own(i).signatures, 0),
    keptCollections: keepIds.length,
    keptStories: keepIds.reduce((n, i) => n + (perCampaign.get(i) ?? 0), 0),
    ownStories: perCampaign.get(campaign.id) ?? 0,
  };
}
