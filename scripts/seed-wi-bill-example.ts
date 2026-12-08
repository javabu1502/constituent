/**
 * A Wisconsin sample campaign built around a bill, on the
 * jared@mydemocracy.app account, beside the no-bill Wisconsin sample
 * (scripts/seed-wi-example.ts). Jared, 2026-12-08: "add a sample bill focus
 * for the Campaigns to the WI legislature", and he chose a made-up bill, like
 * the Nevada samples.
 *
 * The bill is fictional. AB 1387 was checked against Open States on
 * 2026-12-08 and matches no real Wisconsin bill, so the live status lookup
 * finds nothing and never shows another bill's status under this title.
 *
 * Every slug keeps the demo- prefix: public trends, homepage stats and
 * campaign update emails all key on it (see the header of
 * scripts/seed-ga-example.ts).
 *
 * The organization is fictional. Legislators, parties and the Assembly
 * Committee on Children and Families and its members are the real roster.
 * Participants are simulated, and their letters are marked as shared with
 * the organization so the letters list and the CSV show text.
 *
 * Cleanup (children first):
 *   delete from messages where campaign_id in (select id from campaigns where slug like 'demo-wi-ab1387-%');
 *   delete from campaign_actions where campaign_id in (select id from campaigns where slug like 'demo-wi-ab1387-%');
 *   delete from campaigns where slug in ('demo-wi-ab1387-cosponsors', 'demo-wi-ab1387-committee');
 *   delete from campaigns where slug = 'demo-wi-ab1387-parent';
 *
 * Usage:
 *   npx tsx scripts/seed-wi-bill-example.ts           # prints the plan, writes nothing
 *   npx tsx scripts/seed-wi-bill-example.ts --apply   # writes
 */

import { demoPersonEmail } from './lib/demo-person-email';
import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import * as path from 'path';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mydemocracy.supabase.co';
const OWNER_ID = '5b807805-8a66-4497-8f46-cf9b92bff610'; // jared@mydemocracy.app
const PARENT_SLUG = 'demo-wi-ab1387-parent';

/** Same lookup as scripts/seed-ga-example.ts: env first, then .env.local. */
function serviceKey(): string {
  const fromEnv = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (fromEnv && fromEnv !== '...') return fromEnv;
  try {
    const envFile = fs.readFileSync('.env.local', 'utf8');
    for (const name of ['SUPABASE_SERVICE_KEY', 'SUPABASE_SECRET_KEY']) {
      const m = envFile.match(new RegExp(`^${name}=["']?([^"'\n]+)`, 'm'));
      if (m?.[1]?.trim()) return m[1].trim();
    }
  } catch {
    // fall through
  }
  throw new Error(
    'No service key.\n' +
    '  Either fill SUPABASE_SECRET_KEY in .env.local (it is there but empty),\n' +
    '  or prefix the command with SUPABASE_SERVICE_KEY=<the key>.\n' +
    '  Supabase dashboard, Project Settings, API keys, service_role.'
  );
}

// Deterministic, so a rerun after cleanup produces the same example.
let seed = 20261208;
function rnd(): number {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];

// --- Real Wisconsin roster -------------------------------------------------
type StateLeg = { id: string; name: string; chamber: 'upper' | 'lower'; party: string; district: string };
const wiLegs = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'src/data/states/WI.json'), 'utf-8')
) as StateLeg[];
const assembly = wiLegs.filter((l) => l.chamber === 'lower');
const senate = wiLegs.filter((l) => l.chamber === 'upper');
if (assembly.length !== 99 || senate.length !== 33) {
  throw new Error(`Unexpected WI roster: ${assembly.length} Assembly, ${senate.length} Senate`);
}

// Legislators who already carry the issue, so the example shows both the
// thank and the persuade path rather than one wall of asks.
const champions = new Set(wiLegs.filter(() => rnd() < 0.18).map((l) => l.id));

// --- Simulated participants ------------------------------------------------
// Wisconsin names: German, Polish and Scandinavian surnames alongside the
// Hmong communities in Wausau, Eau Claire, Green Bay and Sheboygan, and the
// Black and Latino communities in Milwaukee, Racine and Kenosha.
const FIRST = ['Katie', 'Derek', 'Marissa', 'Tyler', 'Jessica', 'Nathan', 'Amanda', 'Jordan', 'Brittany', 'Cole', 'Stephanie', 'Mai', 'Alyssa', 'Pang', 'Courtney', 'Isaiah', 'Rachel', 'Tou', 'Danielle', 'Marcus', 'Kelsey', 'Rosa', 'Brandon', 'Shannon', 'Miguel', 'Erin', 'Jamal', 'Paige', 'Lucas', 'Yesenia', 'Brett', 'Monique', 'Hannah', 'Devin', 'Claire'];
const LAST = ['Schmidt', 'Johnson', 'Olson', 'Nowak', 'Krueger', 'Hoffman', 'Larson', 'Zimmerman', 'Kowalski', 'Becker', 'Wagner', 'Vang', 'Thao', 'Xiong', 'Peterson', 'Wisniewski', 'Bauer', 'Hernandez', 'Ramirez', 'Washington', 'Robinson', 'Schultz', 'Lindgren', 'Dombrowski', 'Keller'];
// Weighted roughly like where Wisconsinites live.
const CITIES = [
  ...Array(8).fill('Milwaukee'), ...Array(4).fill('Madison'), ...Array(3).fill('Green Bay'),
  ...Array(2).fill('Kenosha'), ...Array(2).fill('Racine'), ...Array(2).fill('Appleton'),
  ...Array(2).fill('Waukesha'), 'Eau Claire', 'Oshkosh', 'Janesville', 'West Allis',
  'La Crosse', 'Sheboygan', 'Wauwatosa', 'Fond du Lac', 'Wausau', 'Brookfield',
  'Beloit', 'New Berlin', 'Manitowoc', 'Sun Prairie', 'Superior', 'Stevens Point',
  'Neenah', 'Menomonee Falls',
];
let personSeq = 0;
const person = () => {
  personSeq += 1;
  const name = `${pick(FIRST)} ${pick(LAST)}`;
  return { name, city: pick(CITIES), email: demoPersonEmail(name, personSeq) };
};

function at(day: string): string {
  const h = 7 + Math.floor(rnd() * 15);
  const m = Math.floor(rnd() * 60);
  return `${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-06:00`;
}


// --- The real committee ----------------------------------------------------
type Committee = { id: string; name: string; chamber: string; members: string[] };
const committees = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'src/data/state-committees/WI.json'), 'utf-8')
) as Committee[];
const childrenAndFamilies = committees.find((c) => c.chamber === 'lower' && c.name === 'Children and Families');
if (!childrenAndFamilies) throw new Error('Assembly Committee on Children and Families not found in WI committee data');
const committeeMembers = wiLegs.filter((l) => childrenAndFamilies.members.includes(l.id));
if (committeeMembers.length < 5) throw new Error(`Only ${committeeMembers.length} committee members matched the roster`);

type Curve = Record<string, number>;
// Launch spike, decay, a bump when a partner sent its own email.
const cosponsorCurve: Curve = {
  '2026-11-12': 11, '2026-11-13': 9, '2026-11-14': 5, '2026-11-15': 3, '2026-11-16': 4,
  '2026-11-17': 3, '2026-11-18': 2, '2026-11-19': 7, '2026-11-20': 5, '2026-11-21': 2,
  '2026-11-23': 3, '2026-11-24': 2, '2026-11-30': 4, '2026-12-01': 3, '2026-12-02': 2,
}; // = 65
const committeeCurve: Curve = {
  '2026-12-01': 5, '2026-12-02': 6, '2026-12-03': 4, '2026-12-04': 3, '2026-12-05': 2,
  '2026-12-06': 2, '2026-12-07': 4,
}; // = 26

const BODIES_PERSUADE = [
  'I am a parent in [CITY]. Our center told families it may close a classroom this spring. Please put your name on AB 1387 so programs like ours can keep their doors open.',
  'I direct a child care center in [CITY]. The monthly payments are what let me keep two teachers on staff. I am asking you to cosponsor AB 1387.',
  'Child care for our daughter in [CITY] went up twice this year. AB 1387 would keep the payments that hold tuition down. Please support it.',
  'I am a family child care provider in [CITY] and I have cared for children here for nine years. Without steady payments I will have to cut the number of children I take. Please back AB 1387.',
  'My employer in [CITY] has lost three workers this year who could not find child care. AB 1387 keeps programs open. I am asking for your support.',
];
const BODIES_THANK = [
  'Thank you for supporting child care funding before. I am a parent in [CITY]. Please add your name to AB 1387 and ask your colleagues to do the same.',
  'I know early learning matters to you, and I want to say thank you from [CITY]. Please stay with AB 1387 through the session.',
];
const BODIES_COMMITTEE = [
  'I live in [CITY] and I am asking the committee to give AB 1387 a public hearing early in the session. Families here are waiting to know whether their program will stay open.',
  'I teach toddlers at a center in [CITY]. Please schedule a hearing on AB 1387. Teachers and parents want the chance to tell you what the payments have meant.',
  'As a parent in [CITY], I am asking you to hear AB 1387 and vote to send it to the floor. Our family plans work around child care we can count on.',
];
const body = (kind: 'persuade' | 'thank' | 'committee', city: string) =>
  pick(kind === 'thank' ? BODIES_THANK : kind === 'committee' ? BODIES_COMMITTEE : BODIES_PERSUADE).replace('[CITY]', city);

// --- The campaign and its two actions --------------------------------------
const shared = {
  creator_id: OWNER_ID,
  // The dashboard lists campaigns by the organization that owns them.
  org_user_id: OWNER_ID,
  campaign_type: 'advocacy',
  visibility: 'unlisted',
  approval_status: 'approved',
  status: 'active',
  is_official: false,
  language: 'en',
  issue_area: 'Families',
  issue_subtopic: 'Child Care',
  target_level: 'state',
  direction: 'support',
  bill_level: 'state',
  bill_state: 'WI',
  bill_ref: 'AB 1387',
  bill_title: 'Child Care Stability Act',
  org_name: 'Badger State Families Alliance',
  brand_color: '#166534',
  talking_points_coverage: 'fit',
};

const parent = {
  ...shared,
  slug: PARENT_SLUG,
  headline: 'Pass AB 1387: Keep Wisconsin Child Care Programs Open',
  description:
    'AB 1387 would make monthly stability payments to child care programs a lasting part of the state budget. Programs use the payments to pay teachers and hold tuition down. We are following the bill through each vote in Madison. Take the action that is open now.',
  ask: 'Support AB 1387 and vote yes when it comes before you.',
  message_template: [
    'Monthly stability payments are what keep many Wisconsin child care programs staffed.',
    'When a program closes a classroom, parents in that community lose the care they work around.',
    'AB 1387 makes the payments a lasting part of the state budget so programs can plan past the next few months.',
  ].join('\n'),
  distribution_plan: 'Email list, partner child care centers and family providers, parent groups, regional early-learning coalitions.',
  created_at: '2026-11-12T08:00:00-06:00',
  action_count: 0,
};

const stageDefs = [
  {
    slug: 'demo-wi-ab1387-cosponsors',
    goal: 'cosponsor',
    headline: 'Ask your legislators to cosponsor AB 1387',
    desc: 'AB 1387 is collecting cosponsors before the Legislature convenes in January. Each name added makes a committee hearing more likely. Ask your Representative and your Senator to sign on.',
    ask: 'Add your name as a cosponsor of AB 1387 before the session opens.',
    created: '2026-11-12T08:05:00-06:00',
    curve: cosponsorCurve,
    filter: null,
  },
  {
    slug: 'demo-wi-ab1387-committee',
    goal: 'committee',
    headline: 'Ask Assembly Children and Families to hear AB 1387',
    desc: 'AB 1387 goes to the Assembly Committee on Children and Families. The committee decides which bills get a public hearing. Its members need to hear from the people they represent.',
    ask: 'Schedule a public hearing on AB 1387 early in the session and vote to send it to the floor.',
    created: '2026-12-01T08:00:00-06:00',
    curve: committeeCurve,
    filter: { type: 'committee', committee_id: childrenAndFamilies.id, state: 'WI' },
  },
] as const;

// The general action: the campaign's own page, where each supporter writes
// to their own Representative and Senator. Seeded on its own (--general)
// because the campaign and its two narrower actions were written first.
const generalCurve: Curve = {
  '2026-11-12': 9, '2026-11-13': 7, '2026-11-14': 4, '2026-11-16': 3, '2026-11-17': 3,
  '2026-11-19': 5, '2026-11-20': 3, '2026-11-23': 2, '2026-11-30': 3, '2026-12-01': 4,
  '2026-12-02': 3, '2026-12-04': 2, '2026-12-07': 3,
}; // = 51
const BODIES_GENERAL = [
  'I am a parent in [CITY]. Child care is the largest bill our family pays after housing. Please support AB 1387 so the programs we rely on can stay open.',
  'I work at a child care center in [CITY]. The monthly payments are why I got a raise last year and why I stayed. I am asking you to support AB 1387.',
  'My sister closed her family child care in [CITY] this fall because the numbers stopped working. AB 1387 would have kept her open. Please vote for it.',
  'I own a small business in [CITY] and two of my employees cut their hours this year for lack of child care. Please support AB 1387.',
];

async function seedGeneral(apply: boolean) {
  seed = 20261209;
  const actions: Record<string, unknown>[] = [];
  const messages: Record<string, unknown>[] = [];
  for (const [day, count] of Object.entries(generalCurve)) {
    for (let i = 0; i < count; i++) {
      personSeq += 1;
      const name = `${pick(FIRST)} ${pick(LAST)}`;
      // Offset so these addresses never collide with the first seeding's.
      const p = { name, city: pick(CITIES), email: demoPersonEmail(name, 5000 + personSeq) };
      const ts = at(day);
      const seats: StateLeg[] = [pick(assembly)];
      if (rnd() < 0.8) seats.push(pick(senate));
      actions.push({
        participant_name: p.name, participant_email: p.email, participant_city: p.city, participant_state: 'WI',
        messages_sent: seats.length, stance: 'support', created_at: ts,
      });
      for (const leg of seats) {
        messages.push({
          advocate_name: p.name, advocate_email: p.email, advocate_city: p.city, advocate_state: 'WI',
          legislator_name: leg.name, legislator_id: leg.id, legislator_party: leg.party,
          legislator_level: 'state', legislator_chamber: leg.chamber,
          issue_area: 'Families', issue_subtopic: 'Child Care',
          message_body: pick(BODIES_GENERAL).replace('[CITY]', p.city),
          delivery_method: 'email', delivery_status: 'sent', message_intent: 'persuade',
          share_with_org: true, created_at: ts,
        });
      }
    }
  }
  console.log(`general action (the campaign's own page, ${PARENT_SLUG}): ${actions.length} people, ${messages.length} letters`);
  if (!apply) {
    console.log('\nDry run. Nothing written. Re-run with --general --apply to write.');
    return;
  }
  const db = createClient(SUPABASE_URL, serviceKey(), { auth: { persistSession: false } });
  const { data: parentRow } = await db.from('campaigns').select('id').eq('slug', PARENT_SLUG).maybeSingle();
  if (!parentRow) throw new Error(`${PARENT_SLUG} does not exist. Seed the campaign first.`);
  const { count } = await db.from('messages').select('id', { count: 'exact', head: true }).eq('campaign_id', parentRow.id);
  if ((count ?? 0) > 0) throw new Error(`The general action already has ${count} letters. Nothing written.`);
  for (const row of actions) row.campaign_id = parentRow.id;
  for (const row of messages) row.campaign_id = parentRow.id;
  const a = await db.from('campaign_actions').insert(actions);
  if (a.error) throw new Error(`actions insert failed: ${a.error.message}`);
  const m = await db.from('messages').insert(messages);
  if (m.error) throw new Error(`messages insert failed: ${m.error.message}`);
  console.log(`Inserted ${actions.length} people and ${messages.length} letters on the general action.`);
}

async function main() {
  const apply = process.argv.includes('--apply');
  if (process.argv.includes('--general')) return seedGeneral(apply);

  // Built before anything is written, so the dry run shows the same numbers.
  const plan = stageDefs.map((s) => {
    const actions: Record<string, unknown>[] = [];
    const messages: Record<string, unknown>[] = [];
    for (const [day, count] of Object.entries(s.curve)) {
      for (let i = 0; i < count; i++) {
        const p = person();
        const ts = at(day);
        const recipients: { leg: StateLeg; kind: 'persuade' | 'thank' | 'committee' }[] = [];
        if (s.goal === 'cosponsor') {
          const rep = pick(assembly);
          recipients.push({ leg: rep, kind: champions.has(rep.id) ? 'thank' : 'persuade' });
          if (rnd() < 0.7) {
            const sen = pick(senate);
            recipients.push({ leg: sen, kind: champions.has(sen.id) ? 'thank' : 'persuade' });
          }
        } else {
          recipients.push({ leg: pick(committeeMembers), kind: 'committee' });
        }
        actions.push({
          campaign_id: null,
          participant_name: p.name,
          participant_email: p.email,
          participant_city: p.city,
          participant_state: 'WI',
          messages_sent: recipients.length,
          stance: 'support',
          created_at: ts,
        });
        for (const r of recipients) {
          messages.push({
            campaign_id: null,
            advocate_name: p.name,
            advocate_email: p.email,
            advocate_city: p.city,
            advocate_state: 'WI',
            legislator_name: r.leg.name,
            legislator_id: r.leg.id,
            legislator_party: r.leg.party,
            legislator_level: 'state',
            legislator_chamber: r.leg.chamber,
            issue_area: 'Families',
            issue_subtopic: 'Child Care',
            message_body: body(r.kind, p.city),
            delivery_method: 'email',
            delivery_status: 'sent',
            message_intent: r.kind === 'thank' ? 'thank' : 'persuade',
            // Fictional people, so the organization may read every letter.
            share_with_org: true,
            created_at: ts,
          });
        }
      }
    }
    return { def: s, actions, messages };
  });

  console.log(`campaign:  ${parent.headline}`);
  console.log(`slug:      ${PARENT_SLUG} (unlisted, state bill ${shared.bill_ref}, fictional)`);
  console.log(`org shown: ${shared.org_name} (fictional)`);
  for (const p of plan) {
    console.log(`  action ${p.def.goal}: ${p.def.headline}`);
    console.log(`    ${p.actions.length} people, ${p.messages.length} letters${p.def.filter ? `, to ${committeeMembers.length} members of ${childrenAndFamilies!.name}` : ''}`);
  }

  if (!apply) {
    console.log('\nDry run. Nothing written. Re-run with --apply to write.');
    return;
  }

  const db = createClient(SUPABASE_URL, serviceKey(), { auth: { persistSession: false } });
  const { data: existing } = await db.from('campaigns').select('id, slug').like('slug', 'demo-wi-ab1387-%');
  if (existing && existing.length > 0) {
    throw new Error(`Already seeded (${existing.map((e) => e.slug).join(', ')}). Run the cleanup in this file's header first.`);
  }

  const create = async (row: Record<string, unknown>): Promise<string> => {
    const { data, error } = await db.from('campaigns').insert(row).select('id').single();
    if (error) throw new Error(`campaign insert failed (${row.slug}): ${error.message}`);
    return data.id as string;
  };

  const parentId = await create(parent);
  console.log(`\nCreated campaign ${parentId}`);
  let people = 0;
  for (const p of plan) {
    const stageId = await create({
      ...shared,
      slug: p.def.slug,
      headline: p.def.headline,
      description: p.def.desc,
      ask: p.def.ask,
      distribution_plan: 'An action of the AB 1387 campaign.',
      parent_campaign_id: parentId,
      stage_goal: p.def.goal,
      target_filter: p.def.filter,
      created_at: p.def.created,
      action_count: p.actions.length,
    });
    for (const row of p.actions) row.campaign_id = stageId;
    for (const row of p.messages) row.campaign_id = stageId;
    for (let i = 0; i < p.actions.length; i += 200) {
      const { error } = await db.from('campaign_actions').insert(p.actions.slice(i, i + 200));
      if (error) throw new Error(`actions insert failed: ${error.message}`);
    }
    for (let i = 0; i < p.messages.length; i += 200) {
      const { error } = await db.from('messages').insert(p.messages.slice(i, i + 200));
      if (error) throw new Error(`messages insert failed: ${error.message}`);
    }
    people += p.actions.length;
    console.log(`  ${p.def.goal}: ${stageId} (${p.actions.length} people, ${p.messages.length} letters)`);
  }
  await db.from('campaigns').update({ action_count: people }).eq('id', parentId);

  console.log('\nOpen as jared@mydemocracy.app:');
  console.log(`  Campaign page: https://www.mydemocracy.app/campaign/${PARENT_SLUG}/analytics`);
  console.log(`  Report:        https://www.mydemocracy.app/campaign/${PARENT_SLUG}/report`);
}

main().catch((err) => { console.error(err); process.exit(1); });
