/**
 * Unlisted pitch demo for the Nevada Children's Lobby (Ali Caliendo):
 * "Make Hidden Foster Care Visible" — their real policy one-pager (developed
 * by Foster Kinship, "Count every child" agenda) turned into a live campaign
 * page. demo- slug prefix per the synthetic-data rule (kept out of public
 * stats/trends) + visibility 'unlisted' (link-only, noindex). Owned by the
 * demo org account so the analytics/report views are also link-viewable
 * through the public demo bypass.
 *
 * Data and asks transcribed from the Lobby's one-pager screenshot 2026-09-25.
 * Requires NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SECRET_KEY in the env.
 * Run: npx tsx scripts/create-hidden-foster-care-demo-2026-09-25.ts
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY.');
  process.exit(1);
}
const admin = createClient(url, key);
const DEMO_ORG_ID = '5b807805-8a66-4497-8f46-cf9b92bff610'; // jared@mydemocracy.app

const campaign = {
  creator_id: DEMO_ORG_ID,
  slug: 'demo-nv-hidden-foster-care',
  headline: 'Make Hidden Foster Care Visible',
  description:
    'Hidden foster care happens when Child Protective Services places a child with a relative or ' +
    'kin caregiver without the child formally entering foster care. These children experience the ' +
    'same separation from a parent as children in foster care, without equivalent visibility, legal ' +
    'protections, case planning, financial assistance, or services. Nevada data from 2021 to 2023 ' +
    'suggest that 41% to 46% of children who could have entered foster care were instead diverted ' +
    'to relatives. This campaign asks Nevada to define, document, and report these separations so ' +
    'every child stays visible and every family is connected to support. Policy developed by Foster Kinship.',
  issue_area: 'Families & Children',
  target_level: 'state',
  bill_level: 'state',
  bill_state: 'NV',
  campaign_type: 'advocacy',
  direction: 'support',
  status: 'active',
  approval_status: 'approved',
  visibility: 'unlisted',
  is_official: false,
  is_bill_specific: false,
  org_name: "Nevada Children's Lobby",
  org_url: 'https://nvchildrenslobby.com',
  brand_color: '#1D4ED8',
  distribution_plan: 'Pilot pitch demo for the Nevada Children’s Lobby; shared by link only.',
  message_template:
    'Hidden foster care keeps children invisible. When CPS facilitates a child living outside their ' +
    'parent’s home with a relative, without formal entry into foster care, the separation is often ' +
    'not documented, tracked, or connected to supports. Nevada estimates for 2021 to 2023 suggest 41% ' +
    'to 46% of children who could have entered foster care were instead diverted to relatives. In 2023 ' +
    'roughly 1,880 children were diverted while about 2,700 entered foster care, and rural diversion ' +
    'estimates ran from 57% to 64%. These figures may undercount the true scope because UNITY, the ' +
    'state’s child welfare data system, does not consistently record where a child lives after an ' +
    'investigation. Nevada should define CPS-facilitated parent-child separation in state policy, ' +
    'require documentation in UNITY or its successor system (where the child lives, caregiver ' +
    'relationship, arrangement type, date of separation, and referrals to services), establish a ' +
    'standardized referral pathway to Kinship Navigator Programs for legal, educational, financial, ' +
    'and community supports, and require annual reporting on the prevalence, characteristics, service ' +
    'connections, and outcomes of these arrangements. This does not require more children to enter ' +
    'foster care and does not automatically create custody, guardianship, or court involvement. It ' +
    'ensures that when CPS separates a child from a parent, the child stays visible and the family is ' +
    'connected to support.',
};

async function main() {
  const { data: existing } = await admin.from('campaigns').select('id').eq('slug', campaign.slug).maybeSingle();
  if (existing) {
    console.log('Campaign already exists:', campaign.slug);
    return;
  }
  const { data, error } = await admin.from('campaigns').insert(campaign).select('id, slug, visibility').single();
  if (error) {
    console.error('insert failed:', error.message);
    process.exit(1);
  }
  console.log('created:', data);
  console.log(`public page:  https://www.mydemocracy.app/campaign/${campaign.slug}`);
  console.log(`analytics:    https://www.mydemocracy.app/campaign/${campaign.slug}/analytics`);
}
main();
