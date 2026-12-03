/**
 * What search engines and answer engines read from an official weigh-in page:
 * the title, the description, the structured data and the sitemap rules.
 *
 * Pure functions, so the wording can be tested. Everything here is built from
 * text the page already shows. Nothing adds a claim, and nothing favors a
 * side: the two cases are carried as two labelled parts with their sources,
 * never as an answer to the headline.
 */
import { formatBillRef, congressGovBillUrl } from '@/lib/congress-api';
import { isBallotMeasure, outcomeStatement } from '@/lib/closed-notice';
import { topicFor } from '@/lib/policy-topics';
import { resolveCampaignSlug } from '@/lib/campaign-slug-redirects';

export const SITE_URL = 'https://www.mydemocracy.app';
export const SITE_NAME = 'My Democracy';
const LOGO_URL = `${SITE_URL}/apple-touch-icon.png`;

export const TITLE_TARGET = 65;
export const DESCRIPTION_TARGET = 155;

export interface WeighInSeoRow {
  slug: string;
  headline: string;
  description: string;
  language?: string | null;
  issue_area?: string | null;
  status?: string | null;
  outcome?: string | null;
  outcome_note?: string | null;
  created_at: string;
  updated_at?: string | null;
  is_bill_specific?: boolean | null;
  bill_congress?: number | null;
  bill_type?: string | null;
  bill_number?: string | number | null;
  bill_level?: string | null;
  bill_state?: string | null;
  bill_ref?: string | null;
  bill_title?: string | null;
  bill_url?: string | null;
  case_for?: string | null;
  case_against?: string | null;
  source_for_label?: string | null;
  source_for_url?: string | null;
  source_against_label?: string | null;
  source_against_url?: string | null;
}

export interface BillFacts {
  /** "H.R. 4763", "AB 280", "Question 6". */
  identifier: string;
  /** The official page for it, when the row has one. */
  url: string | null;
  title: string | null;
  /** "US" or a state code. */
  jurisdiction: string;
  ballotMeasure: boolean;
}

/** The bill an issue is about, from the same fields the page uses to show it. */
export function billFacts(row: Partial<WeighInSeoRow>): BillFacts | null {
  const federal = !!(row.is_bill_specific && row.bill_congress && row.bill_type && row.bill_number);
  if (federal) {
    const number = String(row.bill_number);
    return {
      identifier: formatBillRef(row.bill_type!, number),
      url: congressGovBillUrl(row.bill_congress!, row.bill_type!, number),
      title: row.bill_title?.trim() || null,
      jurisdiction: 'US',
      ballotMeasure: false,
    };
  }
  // The page keeps a state weigh-in's reference and link and clears the rest.
  if ((row.bill_level ?? '').toLowerCase() === 'state' && row.bill_ref?.trim()) {
    return {
      identifier: row.bill_ref.trim(),
      url: row.bill_url?.trim() || null,
      title: row.bill_title?.trim() || null,
      jurisdiction: row.bill_state?.trim() || 'US',
      ballotMeasure: isBallotMeasure({ bill_ref: row.bill_ref, bill_level: row.bill_level }),
    };
  }
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** True for an issue that stopped collecting with a recorded outcome. */
export function isDecided(row: Pick<WeighInSeoRow, 'status' | 'outcome'>): boolean {
  return (row.status ?? 'active') !== 'active' && !!row.outcome;
}

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '')}…`;
}

/**
 * "Should Congress raise the federal minimum wage? (H.R. 4763) | My Democracy".
 * The headline is never cut. The bill identifier follows it in parentheses when
 * the headline lacks it, and the site name is added only when the whole title
 * stays within the target.
 *
 * A closed issue gets no "(decided)": next to a bill identifier it reads as a
 * second parenthesis. The outcome is in the description.
 */
export function buildIssueTitle(row: Pick<WeighInSeoRow, 'headline'> & Partial<WeighInSeoRow>): string {
  const headline = row.headline.trim();
  const bill = billFacts(row);
  const tag = bill && !norm(headline).includes(norm(bill.identifier)) ? ` (${bill.identifier})` : '';
  const suffix = ` | ${SITE_NAME}`;
  const full = `${headline}${tag}`;
  return full.length + suffix.length <= TITLE_TARGET ? `${full}${suffix}` : full;
}

/** The first sentences of `text` that fit in `max`; cut at a word only when no sentence fits. */
export function trimToSentences(text: string, max = DESCRIPTION_TARGET): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const sentences = clean.split(/(?<=[.!?]["')\]]?)\s+/);
  let out = '';
  for (const s of sentences) {
    const next = out ? `${out} ${s.trim()}` : s.trim();
    if (next.length > max) break;
    out = next;
  }
  return out || cutAtWord(clean, max);
}

/**
 * One or two factual sentences. A decided issue leads with the recorded
 * outcome note, the public record of what happened, then as much of the
 * description as fits.
 */
export function buildIssueDescription(row: Pick<WeighInSeoRow, 'description'> & Partial<WeighInSeoRow>): string {
  const description = row.description ?? '';
  if (isDecided(row)) {
    const statement = outcomeStatement(row.outcome_note, row.language);
    if (statement) {
      if (statement.length >= DESCRIPTION_TARGET) return trimToSentences(statement);
      const room = DESCRIPTION_TARGET - statement.length - 1;
      const rest = room > 40 ? trimToSentences(description, room) : '';
      // A first sentence that does not fit comes back cut mid-phrase. Leave it out.
      return rest && !rest.endsWith('…') ? `${statement} ${rest}` : statement;
    }
  }
  return trimToSentences(description);
}

export function canonicalIssueUrl(slug: string): string {
  return `${SITE_URL}/campaign/${resolveCampaignSlug(slug)}`;
}

/** Closed issues stay indexable when they were decided. Any other closed campaign does not. */
export function issueRobots(row: {
  status?: string | null;
  outcome?: string | null;
  visibility?: string | null;
  is_official?: boolean | null;
}): { index: false; follow: false } | undefined {
  const status = row.status ?? 'active';
  if (row.visibility === 'unlisted') return { index: false, follow: false };
  // Retired ('archived') issues leave the index even with an outcome on record.
  if (status === 'archived') return { index: false, follow: false };
  if (status !== 'active' && !(row.is_official && row.outcome)) return { index: false, follow: false };
  return undefined;
}

/** JSON for a <script type="application/ld+json">, safe against "</script>" in data. */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(new RegExp(String.fromCharCode(0x2028), "g"), "\\u2028")
    .replace(new RegExp(String.fromCharCode(0x2029), "g"), "\\u2029");
}

export interface CaseLabels {
  caseFor: string;
  caseAgainst: string;
}

export const CASE_LABELS_EN: CaseLabels = { caseFor: 'The case for', caseAgainst: 'The case against' };
export const CASE_LABELS_ES: CaseLabels = { caseFor: 'Argumentos a favor', caseAgainst: 'Argumentos en contra' };

function casePart(name: string, text: string | null | undefined, label?: string | null, url?: string | null) {
  if (!text) return null;
  return {
    '@type': 'CreativeWork',
    name,
    text,
    ...(label && url ? { citation: { '@type': 'CreativeWork', name: label, url } } : {}),
  };
}

/**
 * The page as an Article. `description` is the page's visible description, so
 * the markup says what a reader sees. The two cases are parts, each with its
 * own source as a citation. Neither is marked as an accepted answer.
 */
export function buildIssueJsonLd(row: WeighInSeoRow, opts: { caseLabels?: CaseLabels } = {}) {
  const url = canonicalIssueUrl(row.slug);
  const labels = opts.caseLabels ?? (row.language === 'es' ? CASE_LABELS_ES : CASE_LABELS_EN);
  const bill = billFacts(row);
  const parts = [
    casePart(labels.caseFor, row.case_for, row.source_for_label, row.source_for_url),
    casePart(labels.caseAgainst, row.case_against, row.source_against_label, row.source_against_url),
  ].filter(Boolean);
  const publisher = {
    '@type': 'Organization',
    name: SITE_NAME,
    url: SITE_URL,
    logo: { '@type': 'ImageObject', url: LOGO_URL },
  };

  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: row.headline,
    description: row.description,
    url,
    inLanguage: row.language || 'en',
    datePublished: row.created_at,
    dateModified: row.updated_at || row.created_at,
    isAccessibleForFree: true,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    publisher,
    author: publisher,
    // A ballot question is decided by voters, so it is not marked as legislation.
    ...(bill && !bill.ballotMeasure
      ? {
          about: {
            '@type': 'Legislation',
            name: bill.title || bill.identifier,
            legislationIdentifier: bill.identifier,
            legislationJurisdiction: bill.jurisdiction,
            ...(bill.url ? { url: bill.url } : {}),
          },
        }
      : {}),
    ...(parts.length ? { hasPart: parts } : {}),
  };
}

/** Home > Issues > (topic) > this issue. */
export function buildIssueBreadcrumbs(row: Pick<WeighInSeoRow, 'slug' | 'headline' | 'issue_area'>) {
  const topic = topicFor(row.issue_area);
  const crumbs = [
    { name: 'Home', url: SITE_URL },
    { name: 'Issues', url: `${SITE_URL}/issues` },
    ...(topic.slug !== 'other' ? [{ name: topic.label, url: `${SITE_URL}/issues/${topic.slug}` }] : []),
    { name: row.headline, url: canonicalIssueUrl(row.slug) },
  ];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })),
  };
}

/** The /issues list, in the order it is shown. */
export function buildIssuesItemList(items: { slug: string; headline: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: items.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.headline,
      url: canonicalIssueUrl(c.slug),
    })),
  };
}

/** Zone for every date shown on an issue page, so the day does not depend on the server. */
export const DISPLAY_TIME_ZONE = 'America/New_York';

/** "December 2, 2026", from an ISO timestamp, as the calendar date in US Eastern time. */
export function formatReviewedDate(iso: string | null | undefined, language?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(language === 'es' ? 'es-US' : 'en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: DISPLAY_TIME_ZONE,
  });
}

interface SitemapRow {
  status?: string | null;
  outcome?: string | null;
  is_official?: boolean | null;
  visibility?: string | null;
  approval_status?: string | null;
  campaign_type?: string | null;
}

/**
 * Sitemap rule: an official, public, approved advocacy issue that is open, or
 * closed with a recorded outcome. The query applies the same rule; this is the
 * check on the rows that come back.
 */
export function isSitemapIssue(row: SitemapRow): boolean {
  if (!row.is_official) return false;
  if (row.visibility !== 'public' || row.approval_status !== 'approved' || row.campaign_type !== 'advocacy') return false;
  return row.status === 'active' || (row.status === 'paused' && !!row.outcome);
}

export function sitemapIssueEntries(
  rows: (SitemapRow & { slug: string; created_at: string; updated_at?: string | null })[],
  baseUrl = SITE_URL
) {
  return rows.filter(isSitemapIssue).map((c) => ({
    url: `${baseUrl}/campaign/${c.slug}`,
    lastModified: c.updated_at || c.created_at,
    changeFrequency: (c.status === 'active' ? 'weekly' : 'monthly') as 'weekly' | 'monthly',
    priority: c.status === 'active' ? 0.6 : 0.4,
  }));
}
