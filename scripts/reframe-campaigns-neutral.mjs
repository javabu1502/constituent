#!/usr/bin/env node
/**
 * MyDemocracy — Neutral reframing of all campaigns (2026-07-09)
 *
 * Rewrites every campaign to present the issue as a question, with a fair
 * "case for" and "case against," instead of a directional ask. Clears the old
 * directional message_template (the message is now built from the user's own
 * chosen stance in the contact flow).
 *
 * PREREQUISITE: run supabase/migrations/20260709_campaign_neutral_framing.sql
 * first (adds case_for / case_against columns).
 *
 * Uses the Supabase REST API with SUPABASE_SECRET_KEY from .env.local.
 *
 * USAGE:
 *   node scripts/reframe-campaigns-neutral.mjs --dry-run   # preview
 *   node scripts/reframe-campaigns-neutral.mjs             # apply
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

// Each entry: neutral headline (a question), neutral description, and a fair
// case_for / case_against. No directional ask anywhere.
const CAMPAIGNS = [
  {
    slug: "ban-congressional-stock-trading-8h4n6c",
    headline: "Should Members of Congress Trade Stocks?",
    description:
      "Members of Congress vote on laws that move markets, and many also buy and sell individual stocks. Some lawmakers have proposed banning the practice for members and their families. Where do you stand? Weigh both sides below and tell your representatives your own view.",
    case_for:
      "A ban removes the appearance and reality of insider advantage, since members regularly see market-moving information. Public support is broad and bipartisan, current disclosure rules are enforced weakly, and a clean rule could help rebuild trust in Congress.",
    case_against:
      "Members already must disclose trades publicly, and most hold diversified funds. A blanket ban could deter qualified people from serving, is hard to enforce across family finances, and punishes everyone for the misconduct of a few — better enforcement of existing law may be enough.",
  },
  {
    slug: "lower-drug-prices-medicare-3w7k1z",
    headline: "Should Medicare Negotiate More Drug Prices?",
    description:
      "Medicare recently began negotiating prices on a small number of prescription drugs. Some in Congress want to expand that power to many more medications; others want to limit or repeal it. Where do you land? See both sides and tell your reps.",
    case_for:
      "Americans pay far more for many drugs than people in other wealthy countries. Expanding negotiation could save seniors and taxpayers billions and cap out-of-pocket costs, using government bulk-buying power the way other large payers already do.",
    case_against:
      "Negotiation is effectively government price-setting that could cut the revenue funding risky, expensive drug development — potentially slowing new cures and reducing the number of drugs brought to market, with costs shifting elsewhere.",
  },
  {
    slug: "demand-a-vote-on-tariffs-7p3q8w",
    headline: "Who Should Control Tariffs — Congress or the President?",
    description:
      "A key tariff authority is up for renewal, reviving a long debate over trade. The Constitution gives Congress power over tariffs, but recent presidents have set many through executive authority — and Americans disagree about tariffs themselves. Where do you stand?",
    case_for:
      "Tariffs are taxes that raise prices on everyday goods, and the Constitution assigns tariff power to Congress. A formal congressional vote brings transparency and lets elected representatives answer to voters for trade policy.",
    case_against:
      "Trade and national security sometimes require fast, decisive action a slow congressional process can't provide. Executive flexibility gives the President leverage in negotiations, and tariffs can protect strategic industries and jobs.",
  },
  {
    slug: "authorize-military-force-demand-congress-vote-on-iran",
    headline: "Who Decides When America Goes to War?",
    description:
      "The Constitution gives Congress the power to declare war, but presidents have ordered many military actions without a formal vote. Some want to require a congressional vote under the War Powers Act before new operations abroad; others say the commander-in-chief needs flexibility. Where do you stand?",
    case_for:
      "The Constitution deliberately split war powers so no one person could commit the nation to conflict. Requiring a vote forces public debate and accountability before Americans are put in harm's way, guarding against open-ended, unauthorized wars.",
    case_against:
      "Modern threats can demand an immediate response, and public debate can undermine operations and safety. As commander-in-chief, the President may need to act quickly to protect national security and forces already in the field.",
  },
  {
    slug: "protect-healthcare-restore-aca-subsidies",
    headline: "Should Congress Extend the Enhanced ACA Subsidies?",
    description:
      "Enhanced Affordable Care Act premium subsidies expired at the start of 2026, and marketplace premiums are rising sharply for many enrollees. The House passed a multi-year extension; the Senate has not acted. Where do you land?",
    case_for:
      "Without the enhanced subsidies, premiums more than double on average for many subsidized enrollees (KFF), and millions could drop coverage. Affordable insurance keeps people healthier, out of emergency rooms, and stabilizes the marketplace.",
    case_against:
      "The enhanced subsidies cost tens of billions a year and were meant as temporary pandemic-era relief. Critics argue they also subsidize higher earners, mask underlying cost growth, and that the money could be spent or saved differently.",
  },
  {
    slug: "prevent-voter-suppression-vote-no-on-the-save-act-bqq31c",
    headline: "How Should Voter Registration Verify Citizenship?",
    description:
      "Some states and federal proposals would require documentary proof of citizenship — like a passport or birth certificate — to register to vote. Supporters cite election integrity; opponents cite access for eligible voters. Where do you stand?",
    case_for:
      "Requiring proof of citizenship, supporters argue, ensures only eligible citizens register and bolsters public confidence in elections — a common-sense safeguard similar to ID rules used by many institutions.",
    case_against:
      "Documented noncitizen voting is vanishingly rare, while millions of eligible citizens — people who changed their names, rural voters, seniors — lack easy access to the required documents, risking disenfranchisement for a problem that barely exists.",
  },
  {
    slug: "stop-the-medicaid-coverage-cliff-5r9t2v",
    headline: "Should Medicaid Add Work and Eligibility Requirements?",
    description:
      "New rules would add work-reporting requirements, more frequent eligibility checks, and narrowed eligibility for some Medicaid enrollees. Supporters see accountability; critics see paperwork that drops eligible people. Where do you land?",
    case_for:
      "Supporters argue work requirements encourage employment and that regular eligibility checks reduce fraud and improper payments, directing limited resources to those who truly qualify and keeping the program sustainable.",
    case_against:
      "Evidence from similar rules suggests they mainly drop eligible people over paperwork — including workers, caregivers, and people with disabilities — without meaningfully increasing employment, raising the number of uninsured.",
  },
  {
    slug: "real-guardrails-for-ai-9k2m4x",
    headline: "Who Should Regulate AI — Washington or the States?",
    description:
      "Congress is debating whether to set federal AI rules and whether they should override (preempt) state AI laws. Some want strong national standards with room for states; others favor a single federal framework or a lighter touch. Where do you stand?",
    case_for:
      "Supporters of accountability say AI needs real rules — transparency, safety testing, protection from deepfakes and discrimination — and that wiping out state protections without strong federal ones would leave people exposed.",
    case_against:
      "Others argue a patchwork of 50 state laws is unworkable for a national technology, and that heavy regulation could slow innovation and cede ground to competitors abroad — favoring a single, lighter federal framework.",
  },
  {
    slug: "no-data-centers-w7bwco",
    headline: "Who Should Pay for AI's Rising Energy Demand?",
    description:
      "The AI boom is driving a surge of large data centers that use enormous amounts of electricity, and some regions have seen utility rates rise. Should big energy users pay more of the grid costs they drive, or would that deter investment? Where do you land?",
    case_for:
      "Households shouldn't see higher bills to subsidize grid upgrades driven by giant data centers. Large users, supporters argue, should pay their fair share of the infrastructure they strain.",
    case_against:
      "Data centers bring jobs, tax revenue, and strategic AI capacity. Heavy new charges could push that investment elsewhere; critics favor expanding the grid and market solutions over new mandates.",
  },
  {
    slug: "tell-your-child-care-story-xqqt5m",
    headline: "What Should the Federal Role in Child Care Be?",
    description:
      "Child care costs more than rent or college tuition in much of the country. Some in Congress want major federal investment to lower costs; others favor tax credits, deregulation, or leaving it to states and families. Where do you stand?",
    case_for:
      "Affordable child care lets parents work and boosts the economy. Supporters say direct federal investment or subsidies are the fastest way to cut costs that families can't shoulder alone.",
    case_against:
      "Large federal programs are costly and can push prices up. Critics prefer tax credits, cutting regulations that raise costs, or state and community solutions over a new federal spending program.",
  },
  {
    slug: "end-the-shutdown-cycle-pass-a-real-budget",
    headline: "How Should Congress Handle the Federal Budget?",
    description:
      "Congress has repeatedly funded the government with short-term stopgaps and last-minute deals, and shutdown standoffs have become routine. Some want a return to full-year appropriations; others use funding deadlines as leverage. Where do you land?",
    case_for:
      "Supporters of regular order say stopgaps waste money, harm federal workers and services, and create uncertainty. Passing full-year budgets on time is Congress doing its most basic job.",
    case_against:
      "Others argue funding deadlines are one of the few tools to force negotiation on important priorities, and that insisting on 'regular order' can mean caving on issues a bloc considers essential.",
  },
  {
    slug: "protect-fed-independence",
    headline: "How Independent Should the Federal Reserve Be?",
    description:
      "The Federal Reserve sets interest rates, traditionally insulated from day-to-day politics. Some argue that independence must be protected from political pressure; others say the Fed should be more accountable to elected officials. Where do you stand?",
    case_for:
      "Central-bank independence keeps monetary policy focused on economic data, not the election calendar. Supporters warn that political interference risks higher inflation and instability — a lesson from many countries' histories.",
    case_against:
      "An unelected Fed wields enormous power with limited accountability. Critics argue elected officials should have more say over decisions that shape jobs, borrowing costs, and everyday Americans' lives.",
  },
  {
    slug: "develop-mixed-use-and-walkable-communities-co5nb4",
    headline: "How Should Federal Transportation Dollars Be Spent?",
    description:
      "Federal transportation funding heavily favors roads and highways. Some want more invested in transit, safe streets, and walkable, mixed-use development; others prioritize roads, rural access, and local control. Where do you land?",
    case_for:
      "More balanced funding, supporters say, reduces traffic deaths, expands options for people who can't or don't want to drive, meets rising demand for walkable communities, and eases congestion.",
    case_against:
      "Most Americans rely on cars, and transit projects can be costly and underused outside dense cities. Critics argue funding should prioritize roads, rural connectivity, and decisions made locally.",
  },
  {
    slug: "humane-immigration-reform",
    headline: "What Should Immigration Reform Look Like?",
    description:
      "Most agree the immigration system is broken, but Americans disagree sharply on the fix — from stronger enforcement and border security to expanded legal pathways and protections. Where do you stand?",
    case_for:
      "Supporters of comprehensive reform argue the system needs both a secure border and workable, fair legal pathways, plus due process — and that enforcement-only or open-border approaches each fail on their own.",
    case_against:
      "Others prioritize enforcement first — securing the border and applying existing law — before changing legal pathways, arguing that expanding pathways without control encourages more unlawful migration.",
  },
];

async function main() {
  console.log(`\nNeutral reframing ${DRY_RUN ? "(DRY RUN)" : "(LIVE)"}\n`);
  for (const c of CAMPAIGNS) {
    const { slug, ...fields } = c;
    if (DRY_RUN) {
      console.log(`WOULD UPDATE  ${slug}  →  "${fields.headline}"`);
      continue;
    }
    const res = await fetch(`${REST}/campaigns?slug=eq.${encodeURIComponent(slug)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ ...fields, message_template: null }),
    });
    const body = await res.json();
    if (!res.ok) console.error(`FAIL ${slug}: ${res.status} ${JSON.stringify(body)}`);
    else if (!body.length) console.warn(`WARN  no row matched slug ${slug}`);
    else console.log(`UPDATED  ${slug}  →  "${fields.headline}"`);
  }
  console.log(`\nDone.${DRY_RUN ? " (no changes written)" : ""}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
