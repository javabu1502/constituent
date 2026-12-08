#!/usr/bin/env node
/**
 * MyDemocracy — Add 6 new neutral campaigns (2026-07-09)
 *
 * Fills coverage gaps found in the audit: crypto, data privacy, Big Tech
 * antitrust, housing supply, energy permitting, and Social Security. All
 * neutral ("where do you stand") with a fair case_for / case_against.
 *
 * PREREQUISITE: run supabase/migrations/20260709_campaign_neutral_framing.sql
 * first (adds case_for / case_against columns).
 *
 * USAGE:
 *   node scripts/add-campaigns-2026-07-09.mjs --dry-run
 *   node scripts/add-campaigns-2026-07-09.mjs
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

const DISTRIBUTION =
  "Featured on the MyDemocracy homepage and shared across our social channels (X, Bluesky).";

const NEW = [
  {
    slug: "how-should-us-regulate-crypto-cr7m2x",
    headline: "How Should the U.S. Regulate Cryptocurrency?",
    description:
      "Congress is writing the rules for digital assets — which agency oversees them, how stablecoins are backed, and how much protection consumers get. Regulators face a mid-2026 deadline to finalize stablecoin rules, and a broader 'market structure' bill is moving through the Senate. Where do you stand?",
    issue_area: "Finance and Financial Sector",
    case_for:
      "Supporters of comprehensive federal rules say clear lines — which agency regulates what, how stablecoins are backed — protect consumers from fraud and collapses, give honest businesses certainty, and keep crypto jobs in the U.S. instead of pushing them offshore.",
    case_against:
      "Skeptics argue the current bills tilt toward the industry (for example, stablecoin yield that could pull deposits from banks) and that moving fast risks locking in weak consumer protections. Some prefer applying existing securities law instead of writing new rules.",
  },
  {
    slug: "national-data-privacy-law-pv4k9w",
    headline: "Should America Have a National Data Privacy Law?",
    description:
      "The U.S. still has no comprehensive federal law governing how companies collect, share, and sell your personal data — a patchwork of state laws fills the gap. Congress is again weighing a single national standard. Where do you land?",
    issue_area: "Science, Technology, Communications",
    case_for:
      "A single national standard, supporters say, would give everyone baseline privacy rights, make compliance simpler than 50 different state laws, and finally give Americans real control over their own data.",
    case_against:
      "Past bills stalled over the details: whether a federal law should override stronger state protections, and whether people can sue companies directly. A weak national law, critics warn, could preempt better state ones and lock in fewer rights.",
  },
  {
    slug: "big-tech-self-preferencing-tp8n3v",
    headline: "Should Big Tech Be Barred From Favoring Its Own Products?",
    description:
      "A bipartisan bill would stop the largest online platforms from ranking their own products ahead of competitors', using business customers' data against them, or blocking data portability. Supporters call it fair competition; opponents call it government micromanagement. Where do you stand?",
    issue_area: "Commerce",
    case_for:
      "Supporters say dominant platforms use gatekeeper power to squeeze out rivals and raise prices, and that fair-competition rules would spur innovation and give consumers more choice.",
    case_against:
      "Opponents argue the rules could break popular free features, raise privacy and security risks, and amount to the government micromanaging product design — and that antitrust enforcers already have tools to act.",
  },
  {
    slug: "tackle-the-housing-shortage-hs5r2k",
    headline: "How Should Washington Tackle the Housing Shortage?",
    description:
      "The U.S. is short millions of affordable homes, and rents and prices have outpaced incomes. A bipartisan housing-supply package is moving in Congress. Some favor federal incentives to build more; others favor cutting regulations or leaving it to states and localities. Where do you land?",
    issue_area: "Housing and Community Development",
    case_for:
      "Supporters of federal action point to a shortage of roughly 7 million affordable rentals (NLIHC) and argue that incentives to build more homes, plus tenant protections, are needed to bring costs down at scale.",
    case_against:
      "Others argue housing is mostly a local issue driven by zoning and permitting, and that the fastest fix is removing regulatory barriers to building — not new federal spending or mandates.",
  },
  {
    slug: "build-energy-projects-faster-ep6m4z",
    headline: "Should Congress Make It Easier to Build Energy Projects?",
    description:
      "Building power lines, pipelines, and energy projects can take a decade under current permitting rules. A bipartisan push would streamline approvals to add capacity and lower costs; critics worry about weakening environmental and community review. Where do you stand?",
    issue_area: "Energy",
    case_for:
      "Faster permitting, supporters say, is essential to expand the grid, lower energy prices, and connect new power — both clean and traditional — before demand outpaces supply.",
    case_against:
      "Critics warn that speeding approvals can cut out environmental review and the voices of affected communities, and they disagree over whether reform would mostly help fossil-fuel or clean-energy projects.",
  },
  {
    slug: "keep-social-security-solvent-ss3k7n",
    headline: "How Should We Keep Social Security Solvent?",
    description:
      "Social Security's trust funds are projected to run short within about a decade, which would trigger automatic benefit cuts unless Congress acts. Options include raising the payroll tax cap, changing the retirement age, adjusting benefits, or a mix. Where do you stand?",
    issue_area: "Social Welfare",
    case_for:
      "Supporters of shoring up revenue — like lifting the cap on wages subject to the payroll tax — say benefits shouldn't be cut for retirees who paid in their whole careers, and that higher earners can afford to contribute more.",
    case_against:
      "Others argue demographics make tax increases alone unsustainable and favor gradually raising the retirement age or slowing benefit growth, warning that revenue-only fixes don't solve the long-term shortfall.",
  },
];

async function main() {
  console.log(`\nAdd new campaigns ${DRY_RUN ? "(DRY RUN)" : "(LIVE)"}\n`);

  const cRes = await fetch(`${REST}/campaigns?select=creator_id&order=created_at.asc&limit=1`, { headers });
  const cJson = await cRes.json();
  const creatorId = cJson?.[0]?.creator_id;
  if (!creatorId) throw new Error("Could not find an existing creator_id.");
  console.log(`Using creator_id: ${creatorId}\n`);

  for (const c of NEW) {
    if (DRY_RUN) {
      console.log(`WOULD INSERT  ${c.slug}  →  "${c.headline}"`);
      continue;
    }
    const res = await fetch(`${REST}/campaigns`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...c,
        creator_id: creatorId,
        target_level: "federal",
        message_template: null,
        status: "active",
        action_count: 0,
        distribution_plan: DISTRIBUTION,
      }),
    });
    const body = await res.json();
    if (!res.ok) console.error(`FAIL ${c.slug}: ${res.status} ${JSON.stringify(body)}`);
    else console.log(`INSERTED  ${c.slug}  →  "${c.headline}"`);
  }
  console.log(`\nDone.${DRY_RUN ? " (no changes written)" : ""}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
