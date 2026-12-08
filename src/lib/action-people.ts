import { isMessageRow, personActivity, personKey, type CountedRow, type PersonActivity } from '@/lib/campaign-counts';

/** One thing a person did in an action. */
export interface PersonEntry {
  kind: 'letter' | 'participation' | 'story' | 'signature';
  /** The official a letter, call or form went to. */
  official: string | null;
  /** The raw delivery status of a message row, for deliveryStatusLabel. */
  status: string | null;
  /** How a message row travelled, for a row with no status. */
  method: string | null;
  at: string | null;
}

export interface ActionPerson extends PersonActivity {
  entries: PersonEntry[];
}

/**
 * The people behind one action's counted rows, most recent first.
 *
 * The people are exactly `personActivity(rows)`, the list `summarizeRows`
 * counts for "people took part", so the list is as long as the number on the
 * action's row. Each person carries every row that is theirs, failed
 * deliveries included, so a letter that did not arrive is shown as such.
 */
export function actionPeople(rows: CountedRow[]): ActionPerson[] {
  const entriesByKey = new Map<string, PersonEntry[]>();
  const ordered = [...rows].sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
  for (const r of ordered) {
    const key = personKey(r);
    const list = entriesByKey.get(key) ?? [];
    list.push({
      kind: isMessageRow(r) ? 'letter' : (r.bucket as 'participation' | 'story' | 'signature'),
      official: isMessageRow(r) ? (r.legislator_name ?? '').trim() || null : null,
      status: isMessageRow(r) ? r.delivery_status ?? null : null,
      method: isMessageRow(r) ? r.delivery_method ?? null : null,
      at: r.created_at ?? null,
    });
    entriesByKey.set(key, list);
  }
  return personActivity(rows)
    .map((p) => ({ ...p, entries: entriesByKey.get(p.key) ?? [] }))
    .sort((a, b) => b.lastMs - a.lastMs);
}
