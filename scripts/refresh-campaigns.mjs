#!/usr/bin/env node
/**
 * MyDemocracy — Campaign refresh + expansion (2026-07-07)
 *
 * Refreshes all 9 existing active campaigns with fresh, current copy and
 * inserts 5 new campaigns tied to what is being debated federally right now.
 *
 * Uses the Supabase REST API with SUPABASE_SECRET_KEY from .env.local.
 * No database password / connection string needed.
 *
 * USAGE:
 *   node scripts/refresh-campaigns.mjs --dry-run   # preview, no writes
 *   node scripts/refresh-campaigns.mjs             # apply to production
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DRY_RUN = process.argv.includes("--dry-run");
const __dirname = dirname(fileURLToPath(import.meta.url));

// --- Load env from .env.local -------------------------------------------------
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

// --- Content ------------------------------------------------------------------
const UPDATES = [
  {
    slug: "no-data-centers-w7bwco",
    headline: "Stop Data Centers From Spiking Your Electric Bill",
    description:
      "The AI boom is driving a wave of massive data centers that consume enormous amounts of electricity — and utilities are passing the costs on to households, with some regions already seeing double-digit rate increases. Tell Congress and federal regulators to require large energy users to pay their fair share for the grid they strain, so families are not left footing the bill for the AI arms race.",
    issue_area: "Energy",
    target_level: "both",
    message_template:
      "As your constituent, I am concerned that the surge in data center construction is raising electricity costs for ordinary families. Please support policies that require large energy users to pay their fair share and protect households from rate hikes.",
  },
  {
    slug: "tell-your-child-care-story-xqqt5m",
    headline: "Make Child Care Affordable for Working Families",
    description:
      "In much of the country, child care now costs more than rent or in-state college tuition, pushing parents out of the workforce and straining family budgets. Federal support has stalled while waitlists grow. Tell Congress to expand child care assistance and cap costs so working families can afford the care they need to stay employed.",
    issue_area: "Families",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to support real federal investment in affordable child care. Families in our community cannot work when care costs as much as a second rent payment.",
  },
  {
    slug: "prevent-voter-suppression-vote-no-on-the-save-act-bqq31c",
    headline: "Protect the Freedom to Vote",
    description:
      "New proof-of-citizenship and documentation requirements are making it harder for eligible Americans — including married women who changed their names, rural voters, and seniors — to register and stay registered. Federal data shows noncitizen registration is vanishingly rare, so these rules block far more lawful voters than they stop. Tell your representatives to protect secure, straightforward access to the ballot and reject unnecessary registration barriers.",
    issue_area: "Civil Rights and Liberties, Minority Issues",
    target_level: "both",
    message_template:
      "As your constituent, I urge you to protect the freedom to vote and oppose burdensome proof-of-citizenship registration requirements that block eligible voters. Secure elections and easy access to the ballot can coexist.",
  },
  {
    slug: "protect-fed-independence",
    headline: "Protect the Fed From Political Pressure",
    description:
      "The Federal Reserve should set interest rates based on economic data — not the political calendar. Growing pressure to cut rates for short-term political gain risks reigniting inflation and destabilizing the economy for years. Tell Congress to defend the Fed's independence and safeguard long-term economic stability.",
    issue_area: "Economics and Public Finance",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to defend the independence of the Federal Reserve. Monetary policy should be guided by economic data, not political pressure, so that we avoid higher inflation and instability.",
  },
  {
    slug: "humane-immigration-reform",
    headline: "Fix Immigration With Dignity and Common Sense",
    description:
      "Our immigration system is broken, and neither enforcement-only crackdowns nor an open border serve the country well. Tell your representatives to pursue durable reform that secures the border, respects due process, treats people humanely, and creates fair, workable legal pathways.",
    issue_area: "Immigration",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to support comprehensive, humane immigration reform that secures the border, protects due process, and creates fair legal pathways. We need lasting solutions, not endless crisis.",
  },
  {
    slug: "end-the-shutdown-cycle-pass-a-real-budget",
    headline: "End Governing by Crisis: Pass a Real Budget",
    description:
      "Repeated shutdown threats and last-minute stopgaps hurt federal workers, delay essential services, and waste taxpayer money. Congress keeps kicking the can with short-term continuing resolutions instead of doing its core job. Demand that your representatives pass full-year appropriations and end governing from one manufactured crisis to the next.",
    issue_area: "Economics and Public Finance",
    target_level: "federal",
    message_template:
      "As your constituent, I am urging you to end the cycle of shutdown threats and stopgap funding. Please pass full-year appropriations bills so our government can function without lurching from crisis to crisis.",
  },
  {
    slug: "protect-healthcare-restore-aca-subsidies",
    headline: "Reverse the Health Premium Spike",
    description:
      "Enhanced Affordable Care Act subsidies expired at the start of 2026, and marketplace premiums are more than doubling on average — from about $888 to roughly $1,900 a year for subsidized enrollees. The House passed a multi-year extension, but it is stalled in the Senate. Tell your Senators to restore the subsidies before more families are priced out of coverage.",
    issue_area: "Health",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to restore the enhanced ACA premium tax credits. Premiums have more than doubled for many families, and people in our community are being priced out of health coverage.",
  },
  {
    slug: "authorize-military-force-demand-congress-vote-on-iran",
    headline: "No War Without a Vote",
    description:
      "The Constitution gives Congress — not the President — the power to take the nation to war. Before any new or expanded U.S. military action abroad, your representatives should be required to debate and vote under the War Powers Act. Tell Congress to reclaim its constitutional role and refuse open-ended, unauthorized conflicts.",
    issue_area: "Armed Forces and National Security",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to insist on a formal congressional debate and vote under the War Powers Act before any new or expanded U.S. military action abroad. Congress must not hand over its constitutional war powers.",
  },
  {
    slug: "develop-mixed-use-and-walkable-communities-co5nb4",
    headline: "Fund Safe Streets and Walkable Communities",
    description:
      "Federal transportation dollars still overwhelmingly favor car-only infrastructure, even as pedestrian deaths climb and families ask for safer, more walkable neighborhoods. Tell Congress to prioritize safe streets, public transit, and mixed-use development in federal infrastructure funding.",
    issue_area: "Transportation and Public Works",
    target_level: "both",
    message_template:
      "As your constituent, I am asking you to prioritize safe streets, public transit, and walkable, mixed-use development in federal transportation funding. Our communities deserve more than car-only design.",
  },
];

const DISTRIBUTION =
  "Featured on the MyDemocracy homepage and shared across our social channels (X, Bluesky, TikTok).";

const INSERTS = [
  {
    slug: "real-guardrails-for-ai-9k2m4x",
    headline: "Real Guardrails for AI, Not Blank Checks",
    description:
      "Congress is deciding whether to wipe out state AI protections while setting few federal rules of its own. Americans deserve real accountability for artificial intelligence — transparency, safety testing, and protection from deepfakes and discrimination — without stripping states of the power to protect their residents. Tell Congress to pass meaningful AI guardrails and reject blanket federal preemption.",
    issue_area: "Science, Technology, Communications",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to support strong federal accountability rules for AI and to oppose blanket preemption of state AI protections. We need real guardrails, not a blank check for the AI industry.",
  },
  {
    slug: "demand-a-vote-on-tariffs-7p3q8w",
    headline: "Demand a Vote Before the Tariff Deadline",
    description:
      "A key tariff authority expires this month, creating a rare moment for Congress to weigh in on trade. Tariffs raise prices on everyday goods, and Americans deserve a transparent debate — not a rubber stamp. Tell your representatives to hold an open vote and reassert Congress's constitutional authority over tariffs.",
    issue_area: "Foreign Trade and International Finance",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to demand a transparent congressional vote on tariff policy and to reassert Congress's authority over trade. Families are paying more, and we deserve real debate and accountability.",
  },
  {
    slug: "stop-the-medicaid-coverage-cliff-5r9t2v",
    headline: "Stop the Medicaid Coverage Cliff",
    description:
      "New work-reporting rules, twice-a-year eligibility checks, and narrowed eligibility are set to strip health coverage from millions of working Americans, seniors, and people with disabilities — often over paperwork, not actual eligibility. Tell Congress to protect Medicaid and cut the red tape that drops eligible people from coverage.",
    issue_area: "Health",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to protect Medicaid and stop new red-tape requirements that will drop eligible working families, seniors, and people with disabilities from coverage.",
  },
  {
    slug: "ban-congressional-stock-trading-8h4n6c",
    headline: "Ban Members of Congress From Trading Stocks",
    description:
      "Members of Congress vote on laws that move markets — and then trade individual stocks on the side. Large bipartisan majorities of Americans want it to stop. Tell your representatives to pass a ban on individual stock trading by members of Congress and their immediate families. Public service should not be a portfolio strategy.",
    issue_area: "Government Operations and Politics",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to support a ban on individual stock trading by members of Congress and their families. Lawmakers should not profit from information their office gives them.",
  },
  {
    slug: "lower-drug-prices-medicare-3w7k1z",
    headline: "Lower Drug Prices: Let Medicare Negotiate More",
    description:
      "Americans pay far more for prescription drugs than people in any other wealthy country. Medicare has only just begun negotiating prices on a handful of medications — Congress can expand that power to cover many more drugs and cap out-of-pocket costs. Tell your representatives to put patients ahead of pharmaceutical profits.",
    issue_area: "Health",
    target_level: "federal",
    message_template:
      "As your constituent, I am asking you to expand Medicare's authority to negotiate prescription drug prices and to cap out-of-pocket costs. No American should ration medication because of price.",
  },
];

// --- Execution ----------------------------------------------------------------
async function main() {
  console.log(`\nMyDemocracy campaign refresh ${DRY_RUN ? "(DRY RUN)" : "(LIVE)"}\n`);

  // Look up a creator_id to attach the new campaigns to.
  const cRes = await fetch(`${REST}/campaigns?select=creator_id&order=created_at.asc&limit=1`, {
    headers,
  });
  const cJson = await cRes.json();
  const creatorId = cJson?.[0]?.creator_id;
  if (!creatorId) throw new Error("Could not find an existing creator_id to attach new campaigns.");
  console.log(`Using creator_id: ${creatorId}\n`);

  // Refresh existing
  for (const u of UPDATES) {
    const { slug, ...fields } = u;
    if (DRY_RUN) {
      console.log(`WOULD UPDATE  ${slug}  →  "${fields.headline}"`);
      continue;
    }
    const res = await fetch(`${REST}/campaigns?slug=eq.${encodeURIComponent(slug)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ ...fields, status: "active" }),
    });
    const body = await res.json();
    if (!res.ok) console.error(`FAIL update ${slug}: ${res.status} ${JSON.stringify(body)}`);
    else if (!body.length) console.warn(`WARN  no row matched slug ${slug} (skipped)`);
    else console.log(`UPDATED  ${slug}  →  "${fields.headline}"`);
  }

  console.log("");

  // Insert new
  for (const ins of INSERTS) {
    if (DRY_RUN) {
      console.log(`WOULD INSERT  ${ins.slug}  →  "${ins.headline}"`);
      continue;
    }
    const res = await fetch(`${REST}/campaigns`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        ...ins,
        creator_id: creatorId,
        status: "active",
        action_count: 0,
        distribution_plan: DISTRIBUTION,
      }),
    });
    const body = await res.json();
    if (!res.ok) console.error(`FAIL insert ${ins.slug}: ${res.status} ${JSON.stringify(body)}`);
    else console.log(`INSERTED  ${ins.slug}  →  "${ins.headline}"`);
  }

  console.log(`\nDone.${DRY_RUN ? " (no changes written)" : ""}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
