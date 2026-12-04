/**
 * Daily check that the things a constituent does still work.
 *
 * Written after 2026-11-06, when one day turned up a schema that had been
 * rejecting every state and local message for eight months, a success screen
 * that said "Sent" regardless, a 500 on every campaign page, and a GitHub
 * runner change that killed the webform worker. Every one was found by a
 * person noticing something odd. None of them announced itself.
 *
 * It checks two things that cover most of that:
 *   1. The pages a visitor lands on return 200.
 *   2. track-send still accepts the payload shapes the clients actually send,
 *      federal, state and local, by inserting the row the real path would
 *      insert and deleting it again.
 *
 * That second check used to validate the request body and stop, which proved
 * only that zod was happy. It was: zod takes legislator_level as a string of
 * up to 20 characters, while the database allowed 'federal' and 'state' and
 * nothing else, so every message to a local official had failed on a 500
 * since the table was created and this check passed every day regardless.
 * Round-tripping a real insert is the only way it sees a constraint.
 *
 * What it still does not prove, because proving it needs a real letter or a
 * credential this job does not hold: that CWC accepts our key and IPs today,
 * that the offices accept the payload, that the queue drain and the
 * reconciler are running, that the web-form worker can file, and that a
 * constituent is emailed. Those need a supervised real send.
 *
 * Usage: npx tsx scripts/canary.ts
 * Needs CANARY_SECRET, and SITE_URL to point somewhere other than production.
 */

const SITE = (process.env.SITE_URL || 'https://www.mydemocracy.app').replace(/\/$/, '');
const SECRET = process.env.CANARY_SECRET;

const PAGES = ['/', '/issues', '/contact', '/representatives', '/trends', '/for-organizations', '/advocacy'];

/** The id shapes the app produces. A cap that fits only the first one is the
 *  bug this exists to catch. */
// What the real send flow attaches for a federal office. With it, the server's
// dry run also builds the queue item and round-trips it through the CWC and
// web-form queue tables (as a held test row, deleted at once).
const CWC_PAYLOAD = { prefix: 'Ms.', street: '100 Canary Way', zip: '89501', email: 'canary@example.com', subject: 'Daily canary check', senate_class: 1 };

const SEND_SHAPES: Array<Record<string, unknown> & { label: string }> = [
  { label: 'federal senate with queue round trip', legislator_id: 'C000127', legislator_level: 'federal', legislator_chamber: 'senate', cwc: CWC_PAYLOAD },
  { label: 'federal house with queue round trip', legislator_id: 'A000369', legislator_level: 'federal', legislator_chamber: 'house', advocate_district: '2', cwc: { ...CWC_PAYLOAD, senate_class: undefined } },
  { label: 'federal', legislator_id: 'C000127', legislator_level: 'federal', legislator_chamber: 'senate' },
  { label: 'state', legislator_id: 'ocd-person/9eddb3cd-868e-42ba-831a-b415fd7ed445', legislator_level: 'state', legislator_chamber: 'upper' },
  { label: 'local, no chamber', legislator_id: 'local:3260600:a-council-member', legislator_level: 'local' },
];

const failures: string[] = [];

async function checkPages() {
  for (const path of PAGES) {
    try {
      const res = await fetch(`${SITE}${path}`, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      if (!res.ok) failures.push(`page ${path} returned ${res.status}`);
      else console.log(`  ok   ${res.status}  ${path}`);
    } catch (e) {
      failures.push(`page ${path} threw: ${(e as Error).message}`);
    }
  }
}

async function checkSendShapes() {
  if (!SECRET) {
    failures.push('CANARY_SECRET is not set, so the send path was not checked');
    return;
  }
  for (const shape of SEND_SHAPES) {
    const { label, ...ids } = shape;
    const body = {
      dry_run: true,
      advocate_name: 'Canary Check',
      advocate_city: 'Reno',
      advocate_state: 'NV',
      legislator_name: 'Canary Target',
      legislator_party: 'Nonpartisan',
      issue_area: 'Housing',
      issue_subtopic: 'Land use and zoning',
      message_body: 'Daily check that this payload shape still inserts. The row is deleted immediately.',
      delivery_method: 'email',
      delivery_status: 'email_opened',
      ...ids,
    };
    try {
      const res = await fetch(`${SITE}/api/track-send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-canary-secret': SECRET },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown; queueInsertOk?: boolean; queueInsertError?: string } | null;
      if (ids.cwc && json?.queueInsertOk !== true) {
        // A server that predates the queue round trip leaves the field out. That is a failure too:
        // the check silently proving less than it claims is the thing this file exists to prevent.
        failures.push(`track-send did not confirm a queue insert for the ${label} shape: ${JSON.stringify(json)}`);
      } else if (!res.ok || !json?.ok) {
        failures.push(`track-send rejected the ${label} shape: ${res.status} ${JSON.stringify(json)}`);
      } else {
        console.log(`  ok   accepted  ${label}`);
      }
    } catch (e) {
      failures.push(`track-send threw on the ${label} shape: ${(e as Error).message}`);
    }
  }
}

/**
 * Every state has two senators. Always, including on the day an appointed
 * one's term lapses.
 *
 * Upstream ends an appointed senator's term on the date of the special
 * election and publishes nothing more until the winner is sworn in. Florida
 * and Ohio sat at one senator each for nine days in November 2026 because of
 * that gap, and nothing said so. The roster is local data, so this costs one
 * file read and would have caught it the next morning.
 */
async function checkSenateCoverage() {
  const { findSenators } = await import('../src/lib/legislators');
  const states = ['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
  let total = 0;
  for (const state of states) {
    const seated = findSenators(state).length;
    total += seated;
    if (seated !== 2) failures.push(`${state} has ${seated} senators on file, not 2`);
  }
  if (total === 100) console.log(`  ok   100  senate seats filled`);
}

/**
 * Build the CWC payload for one House and one Senate office through the same
 * code the send path uses, and validate it. No network, no credentials, no
 * delivery: it proves we can still produce a payload that passes our copy of
 * the CWC schema rules (office code, field lengths, topics, bill reference,
 * campaign id). It does NOT prove the offices accept it. Only a real send, or
 * the vendors' validate endpoint with the production key, proves that.
 */
async function checkCwcPayloads() {
  process.env.CWC_DELIVERY_AGENT ||= 'My Democracy';
  process.env.CWC_HOUSE_DELIVERY_AGENT ||= 'My Democracy';
  process.env.CWC_ACK_EMAIL ||= 'ack@example.com';
  process.env.CWC_CONTACT_NAME ||= 'Canary';
  process.env.CWC_CONTACT_EMAIL ||= 'canary@example.com';
  process.env.CWC_CONTACT_PHONE ||= '555-555-0100';
  const { buildCwcQueueItem } = await import('../src/lib/cwc/enqueue-from-send');
  const { buildCwcXml, newDeliveryId } = await import('../src/lib/cwc/xml');
  const base = {
    advocate_name: 'Jane Canary', advocate_city: 'Reno', advocate_state: 'NV', legislator_level: 'federal',
    issue_area: 'Housing', issue_subtopic: 'Land use and zoning',
    message_body: 'Daily check that a House and a Senate payload still build and validate. Nothing is sent.',
  };
  const cwc = { prefix: 'Ms.' as const, street: '100 Canary Way', zip: '89501', email: 'canary@example.com', subject: 'Daily canary check', senate_class: 1 };
  for (const [label, body, expected] of [
    ['house', { ...base, legislator_chamber: 'house', advocate_district: '2' }, 'HNV02'],
    ['senate', { ...base, legislator_chamber: 'senate' }, 'SNV01'],
  ] as const) {
    try {
      const built = buildCwcQueueItem({ body, cwc, campaign: null, messageId: 'canary' });
      if (!built.ok) { failures.push(`cwc ${label} payload could not be built: ${built.skip}`); continue; }
      if (built.item.delivery.officeCode !== expected) { failures.push(`cwc ${label} payload addressed ${built.item.delivery.officeCode}, expected ${expected}`); continue; }
      const xml = buildCwcXml({ ...built.item.delivery, deliveryId: newDeliveryId() });
      if (!xml.includes(expected)) { failures.push(`cwc ${label} XML does not carry the office code`); continue; }
      console.log(`  ok   valid ${label} payload  ${expected}`);
    } catch (e) {
      failures.push(`cwc ${label} payload failed validation: ${(e as Error).message}`);
    }
  }
}

async function main() {
  console.log(`canary against ${SITE}\n`);
  console.log('pages:');
  await checkPages();
  console.log('\nsend payload shapes:');
  await checkSendShapes();
  console.log('\ncwc payloads (offline, nothing sent):');
  await checkCwcPayloads();
  console.log('\nroster coverage:');
  await checkSenateCoverage();

  if (failures.length > 0) {
    console.error(`\n${failures.length} FAILED:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('\nall checks passed');
}

main().catch((e) => {
  console.error('canary itself failed:', e);
  process.exit(1);
});
