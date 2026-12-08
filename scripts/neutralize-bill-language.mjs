#!/usr/bin/env node
/**
 * MyDemocracy — Neutralize bill-specific language (2026-07-09)
 *
 * Rewrites the descriptions of the campaigns that read like they're about a
 * specific pending bill (naming a "bill moving through Congress," a deadline,
 * or specific chamber action) into clean, issue-level "where do you stand"
 * copy. No migration needed — updates the existing `description` column only.
 *
 * USAGE:
 *   node scripts/neutralize-bill-language.mjs --dry-run
 *   node scripts/neutralize-bill-language.mjs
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

const UPDATES = [
  {
    slug: "how-should-us-regulate-crypto-cr7m2x",
    description:
      "Cryptocurrency has grown into a major market, but the U.S. still hasn't settled the basics: which agency should oversee digital assets, how stablecoins should be backed, and how much consumer protection is enough. Some want clear federal rules; others favor a lighter touch or applying existing law. Where do you stand?",
  },
  {
    slug: "big-tech-self-preferencing-tp8n3v",
    description:
      "Should the largest online platforms be barred from ranking their own products ahead of competitors', using business customers' data against them, or blocking data portability? Supporters call such limits fair competition; opponents call them government micromanagement. Where do you stand?",
  },
  {
    slug: "tackle-the-housing-shortage-hs5r2k",
    description:
      "The U.S. is short millions of affordable homes, and rents and prices have outpaced incomes. Some favor federal incentives to build more; others favor cutting regulations or leaving it to states and localities. Where do you land?",
  },
  {
    slug: "protect-healthcare-restore-aca-subsidies",
    description:
      "Enhanced Affordable Care Act premium subsidies expired at the start of 2026, and marketplace premiums are rising sharply for many enrollees. Some want Congress to extend the subsidies to keep coverage affordable; others point to the cost and question their design. Where do you land?",
  },
  {
    slug: "demand-a-vote-on-tariffs-7p3q8w",
    description:
      "The Constitution gives Congress power over tariffs, but recent presidents have set many through executive authority — reviving a long debate over who should control trade policy, and over tariffs themselves. Some want Congress to reassert control; others say the executive needs flexibility to act fast. Where do you stand?",
  },
  {
    slug: "build-energy-projects-faster-ep6m4z",
    description:
      "Building power lines, pipelines, and energy projects can take a decade under current permitting rules. Some want to streamline approvals to add capacity and lower costs; critics worry that speeding things up weakens environmental and community review. Where do you stand?",
  },
];

async function main() {
  console.log(`\nNeutralize bill language ${DRY_RUN ? "(DRY RUN)" : "(LIVE)"}\n`);
  for (const u of UPDATES) {
    const { slug, description } = u;
    if (DRY_RUN) {
      console.log(`WOULD UPDATE  ${slug}`);
      continue;
    }
    const res = await fetch(`${REST}/campaigns?slug=eq.${encodeURIComponent(slug)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ description }),
    });
    const body = await res.json();
    if (!res.ok) console.error(`FAIL ${slug}: ${res.status} ${JSON.stringify(body)}`);
    else if (!body.length) console.warn(`WARN  no row matched slug ${slug}`);
    else console.log(`UPDATED  ${slug}`);
  }
  console.log(`\nDone.${DRY_RUN ? " (no changes written)" : ""}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
