/**
 * One address per seeded person, written to BOTH the campaign_actions row
 * (participant_email) and every messages row (advocate_email) for that person.
 *
 * Seeds used to write names only on messages and let a later script add
 * addresses to actions, so the same seeded person counted once from each
 * source. The subdomain has no MX record, so nothing here can ever be mailed.
 */
export function demoPersonEmail(name: string, n: number): string {
  const slug = name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
  return `${slug}.${n}@demo.mydemocracy.app`;
}
