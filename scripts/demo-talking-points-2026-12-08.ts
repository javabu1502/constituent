/**
 * Talking points for the sample campaigns, one point per line.
 *
 * Most samples stored one paragraph as a single point. Since points go into
 * each letter word for word, a paragraph went in whole. Each sample now has
 * three to five separate one-sentence points, taken from the same facts the
 * paragraph already stated. No new numbers are introduced. Flat sentences, no
 * dashes.
 *
 * Usage:
 *   npx tsx scripts/demo-talking-points-2026-12-08.ts           # prints the plan
 *   npx tsx scripts/demo-talking-points-2026-12-08.ts --apply
 */
import { createClient } from '@supabase/supabase-js';
import * as fs from 'fs';

const AB1387 = [
  'Monthly stability payments are what keep many Wisconsin child care programs staffed.',
  'When a program closes a classroom, parents in that community lose the care they work around.',
  'AB 1387 makes the payments a lasting part of the state budget so programs can plan past the next few months.',
];

/** slugs (without the demo- prefix) -> points. `ask` is set only where given. */
const SETS: { slugs: string[]; points: string[]; ask?: string }[] = [
  {
    slugs: ['nv-ab201-prek', 'nv-ab201-prek-cosponsor', 'nv-ab201-prek-committee', 'nv-ab201-prek-floor-house', 'nv-ab201-prek-floor-senate', 'nv-ab201-prek-thank-you'],
    points: [
      'AB 201 phases in pre-K for every Nevada 4-year-old over four years.',
      'Every dollar invested in early education returns up to seven in lower remediation and social costs.',
      'Fourteen states already offer universal pre-K.',
    ],
  },
  {
    slugs: ['nv-sb118-counselors', 'nv-sb118-counselors-cosponsor', 'nv-sb118-counselors-committee', 'nv-sb118-counselors-floor-senate', 'nv-sb118-counselors-thank-you'],
    points: [
      'Nevada has one school counselor for every 464 students, against a recommended 250.',
      'SB 118 funds the gap over three bienniums.',
      'Early help at school is suicide prevention.',
    ],
  },
  {
    slugs: ['nv-ab342-social-media', 'nv-ab342-social-media-cosponsor', 'nv-ab342-social-media-committee', 'nv-ab342-social-media-floor-house'],
    points: [
      'AB 342 requires platforms to be safe by default for minors.',
      'Children under 16 would not get algorithmic feeds unless they opt in.',
      'Notifications would stop at night, and parents would get controls that work.',
      'Platform design is a product safety issue.',
    ],
  },
  {
    slugs: ['nv-sb89-childcare-wages', 'nv-sb89-childcare-wages-cosponsor', 'nv-sb89-childcare-wages-committee'],
    points: [
      'Child care classrooms close because workers can earn more at a warehouse.',
      'SB 89 funds a wage supplement that keeps trained caregivers in the field.',
      'Without it, waitlists grow and parents leave the workforce.',
    ],
  },
  {
    slugs: ['nv-ab233-sugary-drinks', 'nv-ab233-sugary-drinks-cosponsor', 'nv-ab233-sugary-drinks-committee', 'nv-ab233-sugary-drinks-floor-house'],
    points: [
      'One in five Nevada kindergartners is already obese.',
      'AB 233 ends sugary drink marketing aimed at children under 12 on school property and state-regulated media.',
      'The limit is modest and backed by evidence.',
    ],
  },
  {
    slugs: ['nv-sb264-child-labor', 'nv-sb264-child-labor-committee', 'nv-sb264-child-labor-thank-you'],
    points: [
      'SB 264 would let 14- and 15-year-olds work until 10 p.m. on school nights.',
      'Pediatricians and teachers say later shifts mean less sleep and lower grades for the youngest workers.',
      'Nevada should not loosen its child labor protections.',
    ],
  },
  {
    slugs: ['fed-hr2184-school-meals', 'fed-hr2184-cosponsors', 'fed-hr2184-committee'],
    points: [
      'H.R. 2184 updates school meal reimbursement rates for the first time in a decade.',
      'It cuts the eligibility paperwork that families and schools fill out.',
      'District nutrition directors in all 50 states report that reimbursements no longer cover costs.',
      'The bill is bipartisan and fully offset.',
    ],
  },
  {
    slugs: ['ab156-parent'],
    points: [
      'AB 156 provides free school breakfast to every K-12 student in Nevada, with no paperwork.',
      'One in six Nevada kids lives in a household that does not always have enough food.',
      'Schools with universal breakfast see better attendance and fewer nurse visits.',
      'The program costs less than 0.3% of the state education budget and draws federal matching dollars.',
    ],
  },
  {
    slugs: ['ab156-cosponsors'],
    points: [
      'AB 156 makes school breakfast universal in Nevada K-12 schools.',
      'One in six Nevada kids lives in a household that does not always have enough food.',
      'A universal program means no child is singled out in a free breakfast line.',
      'Federal matching funds cover a large share of the cost.',
    ],
  },
  {
    slugs: ['ab156-committee'],
    points: [
      'AB 156 is before the Assembly Education Committee on July 16.',
      'Nevada schools that piloted universal breakfast saw attendance rise within weeks.',
      'Teachers now pay out of pocket to feed hungry students.',
      'The cost is under 0.3% of the education budget, with a federal match.',
    ],
  },
  {
    slugs: ['ab156-assembly-floor'],
    points: [
      'AB 156 cleared committee with bipartisan support.',
      'The program is universal, so no family fills out paperwork and no child is singled out.',
      'A yes vote means every Nevada student starts the day ready to learn.',
    ],
  },
  {
    slugs: ['ab156-senate-floor'],
    points: [
      'AB 156 passed the Assembly 28 to 14.',
      'The Senate vote is the last step before the Governor\'s desk.',
      'Universal school breakfast improves attendance and test scores, with the biggest gains for the students furthest behind.',
    ],
  },
  {
    slugs: ['ab156-thanks'],
    points: [
      'AB 156 passed both chambers.',
      'Universal school breakfast begins statewide in January 2027.',
      'Your vote means no Nevada student starts the school day hungry.',
    ],
  },
  {
    slugs: ['nv-ab410-foster-housing', 'nv-ab410-foster-housing-cosponsor'],
    points: [
      'A third of foster youth experience homelessness within four years of aging out of care.',
      'AB 410 funds housing support from age 18 to 21.',
      'Each young person would get a housing voucher and a caseworker.',
    ],
  },
  {
    slugs: ['nv-hidden-foster-care', 'nv-hidden-foster-care-general'],
    ask: 'Put a definition of CPS-facilitated separation into state policy, and require that each one is documented and reported every year.',
    points: [
      'Hidden foster care is when CPS arranges for a child to live with a relative without the child formally entering foster care.',
      'Nevada estimates suggest 41% to 46% of children who could have entered foster care from 2021 to 2023 were placed with relatives instead.',
      'The state\'s child welfare data system does not consistently record where a child lives after an investigation.',
      'Nevada should define these separations in state policy and require that each one is documented.',
      'Families in these arrangements should be referred to Kinship Navigator Programs for support.',
    ],
  },
  {
    slugs: ['wi-ab1387-cosponsors'],
    points: [...AB1387, 'The Legislature convenes in January, and a bill with more cosponsors is more likely to get a hearing.'],
  },
  {
    slugs: ['wi-ab1387-committee'],
    points: [...AB1387, 'The Assembly Committee on Children and Families decides whether AB 1387 gets a public hearing.'],
  },
];

async function main() {
  const apply = process.argv.includes('--apply');
  for (const set of SETS) {
    for (const p of set.points) {
      if (/[—–]/.test(p)) throw new Error(`dash in a point: ${p}`);
      if (/\n/.test(p)) throw new Error(`line break in a point: ${p}`);
    }
    if (set.points.length > 5) throw new Error(`more than 5 points for ${set.slugs[0]}`);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });

  const slugs = SETS.flatMap((s) => s.slugs.map((x) => `demo-${x}`));
  const { data: rows, error } = await db.from('campaigns').select('id, slug, message_template, ask').in('slug', slugs);
  if (error) throw new Error(error.message);
  const found = new Set((rows ?? []).map((r) => r.slug as string));
  const missing = slugs.filter((s) => !found.has(s));
  if (missing.length) throw new Error(`not found: ${missing.join(', ')}`);
  console.log(`${SETS.length} sets of points for ${slugs.length} sample campaigns and actions.`);
  if (!apply) {
    console.log('Plan only. Nothing written. Re-run with --apply.');
    return;
  }
  const backup = `backups/demo-talking-points-before-${new Date().toISOString().slice(0, 10)}.json`;
  fs.writeFileSync(backup, JSON.stringify(rows, null, 1));
  console.log(`Backup: ${backup}`);
  for (const set of SETS) {
    const patch: Record<string, string> = { message_template: set.points.join('\n') };
    if (set.ask) patch.ask = set.ask;
    const { error: upErr } = await db.from('campaigns').update(patch).in('slug', set.slugs.map((x) => `demo-${x}`));
    if (upErr) throw new Error(`${set.slugs[0]}: ${upErr.message}`);
  }
  console.log('Done.');
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
