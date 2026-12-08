import type { createAdminClient } from '@/lib/supabase';
import { pickGeneralAction, type ActionRow } from '@/lib/general-action';

const COLUMNS = 'slug, headline, campaign_type, status, approval_status, recipient_email, target_filter, created_at';

export type GeneralActionRow = ActionRow & { headline: string };

/**
 * The general action of a campaign, read fresh: the campaign's own link when
 * it writes letters to everyone, otherwise its oldest open action that does.
 * Null when it has none, and null on a failed read, so a caller that only
 * wants a better link falls back to what it showed before.
 */
export async function fetchGeneralAction(
  admin: ReturnType<typeof createAdminClient>,
  campaignId: string,
): Promise<GeneralActionRow | null> {
  try {
    const [{ data: own }, { data: actions }] = await Promise.all([
      admin.from('campaigns').select(COLUMNS).eq('id', campaignId).maybeSingle(),
      admin.from('campaigns').select(COLUMNS).eq('parent_campaign_id', campaignId),
    ]);
    if (!own) return null;
    return pickGeneralAction(own as GeneralActionRow, (actions ?? []) as GeneralActionRow[]);
  } catch {
    return null;
  }
}
