/**
 * Pair seeded demo messages with the seeded participation they belong to.
 *
 * Demo seeds wrote a name and no address on `messages`, and a different name
 * and an address on `campaign_actions` (a later script rewrote the actions), so
 * the same seeded person counted once from each table. Name, city and state no
 * longer agree between the two, but every seeder inserted the action and its
 * messages with the SAME created_at, and the stage split kept each row's
 * created_at while sometimes moving a message and its action into different
 * steps. So the match is: same initiative (the parent campaign, steps rolled
 * in) and same created_at.
 *
 * Inside one such moment the messages are grouped into people by their own
 * name, city and state. If the number of people equals the number of actions,
 * they are paired in a fixed order. Any other shape is ambiguous and left
 * unmatched rather than guessed. Pairing order cannot change a people count,
 * because each action address is used by exactly one person.
 */
export interface MatchMessage {
  id: string;
  campaign_id: string;
  advocate_name?: string | null;
  advocate_city?: string | null;
  advocate_state?: string | null;
  created_at?: string | null;
}
export interface MatchAction {
  id: string;
  campaign_id: string;
  participant_email?: string | null;
  created_at?: string | null;
}

export function matchDemoMessageEmails(
  messages: MatchMessage[],
  actions: MatchAction[],
  rootOf: (campaignId: string) => string,
): { emailFor: Map<string, string>; unmatched: string[] } {
  const momentKey = (campaignId: string, createdAt?: string | null) => `${rootOf(campaignId)}|${new Date(createdAt ?? '').getTime()}`;
  const actionsBy = new Map<string, MatchAction[]>();
  for (const a of actions) {
    const email = (a.participant_email ?? '').trim().toLowerCase();
    if (!email) continue;
    const k = momentKey(a.campaign_id, a.created_at);
    actionsBy.set(k, [...(actionsBy.get(k) ?? []), { ...a, participant_email: email }]);
  }
  const messagesBy = new Map<string, MatchMessage[]>();
  for (const m of messages) {
    const k = momentKey(m.campaign_id, m.created_at);
    messagesBy.set(k, [...(messagesBy.get(k) ?? []), m]);
  }

  const emailFor = new Map<string, string>();
  const unmatched: string[] = [];
  for (const [k, msgs] of messagesBy) {
    const acts = [...(actionsBy.get(k) ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    const people = new Map<string, MatchMessage[]>();
    for (const m of msgs) {
      const pk = [m.advocate_name, m.advocate_city, m.advocate_state].map((v) => (v ?? '').trim().toLowerCase()).join('|');
      people.set(pk, [...(people.get(pk) ?? []), m]);
    }
    if (acts.length === 0 || acts.length !== people.size) {
      unmatched.push(...msgs.map((m) => m.id));
      continue;
    }
    [...people.keys()].sort().forEach((pk, i) => {
      for (const m of people.get(pk)!) emailFor.set(m.id, acts[i].participant_email as string);
    });
  }
  return { emailFor, unmatched };
}
