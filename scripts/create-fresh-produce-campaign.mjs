#!/usr/bin/env node
/**
 * MyDemocracy — Create the "Fresh Bucks / fresh produce" bill-specific campaign (2026-07-09)
 *
 * One official, bill-specific "where do you stand" campaign for H.R. 9581, the
 * Fresh Bucks for Fresh Produce Act (Rep. Jayapal). Neutral framing, one source
 * per side, bill linkage on (is_bill_specific = true) so the page shows the live
 * Congress.gov bill card.
 *
 * PREREQUISITE: the neutral-framing migration (case_for/case_against) and the
 * citations migration (source_* + is_bill_specific + bill_congress/type/number)
 * must already be applied.
 *
 * USAGE:
 *   node scripts/create-fresh-produce-campaign.mjs --dry-run
 *   node scripts/create-fresh-produce-campaign.mjs
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DRY_RUN = process.argv.includes("--dry-run");
const __dirname = dirname(fileURLToPath(import.meta.url));

function loadEnv() {
  const env = { ...process.env };
  try {
    const raw = readFileSync(join(__dirname, "..", ".env.local"), "utf8");
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
  return env;
}
const env = loadEnv();
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}
const REST = `${SUPABASE_URL}/rest/v1`;
const headers = {
  apikey: KEY,
  Authorization: `Bearer ${KEY}`,
  "Content-Type": "application/json",
  Prefer: "return=representation",
};

const CAMPAIGN = {
  slug: "fresh-produce-benefit-fb9x2k",
  headline: "Should the Government Help Families Buy More Fresh Produce?",
  description:
    "Rep. Pramila Jayapal introduced the Fresh Bucks for Fresh Produce Act (H.R. 9581), a five-year USDA pilot that would give states grants to provide $60 a month to households at or below 80% of area median income to buy fresh, frozen, or dried fruit and vegetables. Some see a low-cost way to cut food insecurity and improve nutrition; others question new federal spending and a produce-only program alongside SNAP. Where do you stand?",
  issue_area: "Agriculture and Food",
  target_level: "federal",
  message_template: null,
  case_for:
    "Supporters say a modest monthly produce benefit is a cheap, targeted way to fight food insecurity and diet-related disease, pointing to Seattle's Fresh Bucks program and studies showing incentive programs meaningfully raise fruit and vegetable purchases.",
  case_against:
    "Critics question adding new federal spending and a separate produce-only pilot on top of SNAP, arguing food aid is better delivered through existing programs or left to states, and that SNAP already carries high costs.",
  source_for_label: "American Cancer Society Cancer Action Network (supports produce incentives)",
  source_for_url:
    "https://www.fightcancer.org/sites/default/files/snap_fruit_and_vegetable_incentives_final_fact_sheet_1.05.24.pdf",
  source_against_label: "Cato Institute (critical of new SNAP spending)",
  source_against_url: "https://www.cato.org/briefing-paper/snap-high-costs-low-nutrition",
  is_bill_specific: true,
  bill_congress: 119,
  bill_type: "hr",
  bill_number: "9581",
};

async function main() {
  console.log(`\nCreate fresh-produce campaign ${DRY_RUN ? "(DRY RUN)" : "(LIVE)"}\n`);

  const cRes = await fetch(`${REST}/campaigns?select=creator_id&order=created_at.asc&limit=1`, { headers });
  const cJson = await cRes.json();
  const creatorId = cJson?.[0]?.creator_id;
  if (!creatorId) throw new Error("Could not find an existing creator_id.");

  if (DRY_RUN) {
    console.log(`WOULD INSERT  ${CAMPAIGN.slug}  →  "${CAMPAIGN.headline}"  (creator ${creatorId})`);
    console.log("\nDone. (no changes written)\n");
    return;
  }

  const res = await fetch(`${REST}/campaigns`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...CAMPAIGN,
      creator_id: creatorId,
      status: "active",
      action_count: 0,
      is_official: true,
      campaign_type: "weigh_in",
      distribution_plan: "Quote-tweet rapid response to the bill announcement; featured in rotation.",
    }),
  });
  const body = await res.json();
  if (!res.ok) console.error(`FAIL: ${res.status} ${JSON.stringify(body)}`);
  else console.log(`INSERTED  ${CAMPAIGN.slug}  →  "${CAMPAIGN.headline}"`);
  console.log("\nDone.\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
