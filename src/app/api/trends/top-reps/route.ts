import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { demoCampaignFilter, realSends, senderKey } from '@/lib/trends-filters';

interface RepCount {
  legislatorId: string;
  name: string;
  party: string;
  chamber: string;
  count: number;
}

export async function GET() {
  try {
    const supabase = createAdminClient();

    // Same filters as /api/trends. This route had none, so seeded demo
    // letters to real House members were published as real ones.
    const demoFilter = await demoCampaignFilter(supabase);
    const { data: messages, error } = await realSends(
      supabase
        .from('messages')
        .select('legislator_id, legislator_name, legislator_party, legislator_chamber, advocate_email, advocate_name, advocate_city, advocate_state')
        .eq('legislator_level', 'federal')
        .limit(10000),
      demoFilter,
    );

    if (error) {
      console.error('[top-reps] Error fetching messages:', error);
      return NextResponse.json({ senate: [], house: [] });
    }

    // People per legislator, not rows: one person clicking twice was two.
    const counts = new Map<string, { name: string; party: string; chamber: string; people: Set<string> }>();
    for (const msg of messages || []) {
      if (!msg.legislator_id) continue;
      let entry = counts.get(msg.legislator_id);
      if (!entry) {
        entry = {
          name: msg.legislator_name || 'Unknown',
          party: msg.legislator_party || '',
          chamber: msg.legislator_chamber || '',
          people: new Set(),
        };
        counts.set(msg.legislator_id, entry);
      }
      entry.people.add(senderKey(msg));
    }

    // Split into Senate and House, sort by count, take top 10 each
    const allReps: RepCount[] = [...counts.entries()].map(([id, { people, ...data }]) => ({
      legislatorId: id,
      ...data,
      count: people.size,
    }));

    const senate = allReps
      .filter((r) => r.chamber.toLowerCase() === 'senate')
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const house = allReps
      .filter((r) => r.chamber.toLowerCase() === 'house')
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return NextResponse.json(
      { senate, house },
      {
        headers: {
          // Short CDN window so newly-sent messages surface within a minute
          // (the previous 1h s-maxage made the list read as "not updating").
          // SWR still absorbs traffic spikes without hammering the DB.
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      }
    );
  } catch (error) {
    console.error('[top-reps] Unexpected error:', error);
    return NextResponse.json({ senate: [], house: [] });
  }
}
