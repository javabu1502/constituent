/**
 * Apply a refresh of local bodies, read by a person or an agent, to a roster.
 *
 *   npx tsx scripts/apply-local-refresh.ts <state> <dir>            # check and show the diff
 *   npx tsx scripts/apply-local-refresh.ts <state> <dir> --apply    # write the roster and recipes
 *
 * <dir> holds one JSON file per body in the shape docs/local-rosters.md
 * describes (body, roster_url_used, blocked, read_at, seats[], recipe_changes).
 *
 * Nothing is taken on trust. Every seat's sourceUrl is loaded in a real
 * browser and must contain the seat's name, and its email when one is given,
 * or the whole body is refused. A blocked body, an empty one, or one whose
 * pages are on another site is refused too. A refused body is left exactly
 * as it was.
 */
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';
import { chromium, type Browser } from 'playwright';

interface InSeat {
  district: string; title: string; name: string; email: string | null; emailIsShared?: boolean;
  contactFormUrl: string | null; phone: string | null; termEnd: string | number | null; sourceUrl: string;
  unverified?: boolean; evidence?: string;
  /** The official page that shows the email, when it is not the page that shows the name. */
  emailSourceUrl?: string;
}
interface InBody {
  body: string; roster_url_used: string; blocked: boolean; read_at: string; seats: InSeat[];
  changes_vs_current?: string[]; recipe_changes?: { roster_url?: string | null; seats_expected?: number | null; quirks_add?: string[] }; notes?: string;
}
type Seat = Record<string, unknown> & { name: string; district: string | null };

const [state, dir] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
if (!state || !dir) { console.error('usage: apply-local-refresh.ts <state> <dir> [--apply]'); process.exit(2); }
const st = state.toLowerCase();
const rosterFile = `src/data/local/${st}.json`;
const recipeFile = `src/data/local/recipes/${st}.yaml`;
const roster = JSON.parse(fs.readFileSync(rosterFile, 'utf8')) as { updatedAt: string; bodies: Array<{ name: string; website?: string; seats: Seat[] }> };
const recipeDoc = YAML.parseDocument(fs.readFileSync(recipeFile, 'utf8'));

/** The registrable part of a host: reno.gov from www.reno.gov, cityofelko.org from www.cityofelko.org. */
const site = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '').split('.').slice(-2).join('.'); } catch { return ''; } };
const squash = (s: string) => s.toLowerCase().replace(/&nbsp;| /g, ' ').replace(/\s+/g, ' ');
/** A name is on the page when its first and last words are, in order within a short span (pages add middle names and nicknames). */
const nameOnPage = (name: string, page: string) => {
  const words = squash(name).replace(/[^a-z\s'-]/g, ' ').split(' ').filter((w) => w.length > 1);
  if (words.length < 2) return page.includes(squash(name));
  const [first, last] = [words[0], words[words.length - 1]];
  let i = page.indexOf(first);
  while (i !== -1) { const j = page.indexOf(last, i); if (j !== -1 && j - i < 60) return true; i = page.indexOf(first, i + 1); }
  return false;
};

/**
 * A continuing member whose term, as the page states it or as we had it, ended this year or earlier:
 * they were re-elected or the page was never updated, and the page does not say which.
 */
function upForElection(prior: Seat | undefined, s: InSeat, readAt: string): boolean {
  if (!prior) return false;
  const y = Number(String(s.termEnd ?? prior.termEnd ?? '').slice(0, 4));
  return Number.isFinite(y) && y > 0 && y <= Number(readAt.slice(0, 4));
}

const pageCache = new Map<string, string>();
async function pageText(browser: Browser, url: string): Promise<string> {
  if (pageCache.has(url)) return pageCache.get(url)!;
  const p = await browser.newPage();
  let text = '';
  try {
    await p.goto(url, { waitUntil: 'load', timeout: 60_000 });
    await p.waitForTimeout(2500);
    text = squash(`${await p.locator('body').innerText().catch(() => '')} ${await p.content()}`);
  } catch (e) { text = ''; console.warn(`  could not load ${url}: ${(e as Error).message.slice(0, 80)}`); }
  await p.close();
  pageCache.set(url, text);
  return text;
}

async function main() {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const browser = await chromium.launch();
  const accepted: InBody[] = [];
  for (const f of files) {
    const b = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as InBody;
    const current = roster.bodies.find((x) => x.name === b.body);
    const refuse = (why: string) => console.log(`REFUSED  ${b.body}: ${why}`);
    if (!current) { refuse('no body by that name in the roster'); continue; }
    if (b.blocked) { refuse('the site blocked automated reading; a person needs to read it'); continue; }
    if (!b.seats?.length) { refuse('no seats'); continue; }
    const home = site(b.roster_url_used);
    const problems: string[] = [];
    for (const s of b.seats) {
      // An unverified seat is someone the page no longer confirms. It may only be carried over from the roster, never added.
      if (s.unverified) {
        if (!current.seats.some((c) => squash(c.name) === squash(s.name ?? ''))) problems.push(`${s.name}: marked unverified but not in the current roster`);
        continue;
      }
      if (!s.name?.trim() || !/^https:\/\//.test(s.sourceUrl ?? '')) { problems.push(`a seat has no name or no https source`); continue; }
      if (site(s.sourceUrl) !== home) problems.push(`${s.name}: source ${s.sourceUrl} is not on ${home}`);
      const text = await pageText(browser, s.sourceUrl);
      if (!text) { problems.push(`${s.name}: source page did not load`); continue; }
      if (!nameOnPage(s.name, text)) problems.push(`${s.name}: name not found on ${s.sourceUrl}`);
      if (s.email && !text.includes(s.email.toLowerCase())) {
        // The address may be on the roster page or a contact page rather than the member's page; look there before refusing.
        const others = [b.roster_url_used, s.emailSourceUrl].filter((u): u is string => !!u && site(u) === home);
        let found = false;
        for (const u of others) if ((await pageText(browser, u)).includes(s.email.toLowerCase())) { found = true; break; }
        if (!found) problems.push(`${s.name}: email ${s.email} not found on an official page we loaded`);
      }
    }
    if (problems.length) { refuse(problems.join('; ')); continue; }

    const before = new Map(current.seats.map((s) => [squash(s.name), s]));
    const after = new Set(b.seats.map((s) => squash(s.name)));
    const left = current.seats.filter((s) => !after.has(squash(s.name))).map((s) => `${s.name} (${s.district ?? s.title})`);
    const arrived = b.seats.filter((s) => !before.has(squash(s.name))).map((s) => `${s.name} (${s.district})`);
    console.log(`OK       ${b.body}: ${b.seats.length} seats${left.length ? `; left: ${left.join(', ')}` : ''}${arrived.length ? `; arrived: ${arrived.join(', ')}` : ''}${!left.length && !arrived.length ? '; no change of members' : ''}`);
    if (b.notes) console.log(`         note: ${b.notes.slice(0, 300)}`);
    accepted.push(b);
  }
  await browser.close();

  if (!apply) { console.log(`\n${accepted.length} of ${files.length} bodies pass. Run again with --apply to write them.`); return; }

  for (const b of accepted) {
    const current = roster.bodies.find((x) => x.name === b.body)!;
    const keep = new Map(current.seats.map((s) => [squash(s.name), s]));
    current.seats = b.seats.map((s) => {
      const prior = keep.get(squash(s.name));
      if (s.unverified && prior) return { ...prior, unverified: true } as Seat;
      return {
        name: s.name.trim(),
        title: s.title,
        district: s.district,
        party: (prior?.party as string | null | undefined) ?? null,
        email: s.email,
        emailIsShared: !!s.emailIsShared,
        contactFormUrl: s.contactFormUrl,
        phone: s.phone,
        website: (prior?.website as string | undefined) ?? s.sourceUrl,
        // A photo belongs to the person: keep it only for someone still in office.
        photoUrl: (prior?.photoUrl as string | null | undefined) ?? null,
        // The page often states no term. Keep a prior term end for the same person while it is still in the future;
        // one that has already passed is no longer true (they were re-elected or the page is stale), so it goes.
        termEnd: s.termEnd ?? (prior && Number(String(prior.termEnd ?? '').slice(0, 4)) > Number(b.read_at.slice(0, 4)) ? prior.termEnd : null),
        sourceUrl: s.sourceUrl,
        // A seat that was up for election, still listed, with no new term on the page: the page may simply not be updated.
        // It keeps its old verification date, so the check keeps asking a person to confirm it. An unverified seat does too.
        verifiedAt: s.unverified || upForElection(prior, s, b.read_at) ? ((prior?.verifiedAt as string | undefined) ?? b.read_at) : b.read_at,
        unverified: !!s.unverified,
      } as Seat;
    });
    const bodies = recipeDoc.get('bodies') as YAML.YAMLSeq;
    const node = bodies.items.find((n) => (n as YAML.YAMLMap).get('name') === b.body) as YAML.YAMLMap | undefined;
    if (node) {
      node.set('seats_expected', b.seats.length);
      if (b.recipe_changes?.roster_url) node.set('roster_url', b.recipe_changes.roster_url);
      const add = (b.recipe_changes?.quirks_add ?? []).filter(Boolean);
      if (add.length) {
        const existing = (node.get('quirks') as YAML.YAMLSeq | undefined)?.toJSON() as string[] | undefined;
        node.set('quirks', [...new Set([...(existing ?? []), ...add])]);
      }
    }
  }
  roster.updatedAt = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(rosterFile, JSON.stringify(roster, null, 2) + '\n');
  fs.writeFileSync(recipeFile, recipeDoc.toString({ lineWidth: 0 }));
  console.log(`\nwrote ${accepted.length} bodies to ${rosterFile} and ${recipeFile}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
