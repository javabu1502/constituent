/**
 * Bulk refresh script for state legislator data.
 *
 * Downloads the OpenStates people repository as a tarball, extracts all
 * state legislature YAML files, and saves per-state JSON caches.
 *
 * Usage: npm run refresh-states
 *
 * Data source: https://github.com/openstates/people (CC0 license)
 *
 * This merges into the existing snapshot instead of replacing it. A member
 * still in the same seat keeps any contact field upstream has gone blank on,
 * and the hand-verified corrections in
 * src/data/state-legislator-overrides.json are applied on top. The rules and
 * the reasons are in src/lib/roster-merge.ts.
 */

import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { parse as parseYaml } from 'yaml';
import {
  applyOverrides,
  carryForward,
  looksTruncated,
  type RosterOverride,
} from '../src/lib/roster-merge';

const TARBALL_URL =
  'https://github.com/openstates/people/archive/refs/heads/main.tar.gz';
const OUTPUT_DIR = path.join(process.cwd(), 'src', 'data', 'states');
const OVERRIDES_FILE = path.join(process.cwd(), 'src', 'data', 'state-legislator-overrides.json');

function loadOverrides(): RosterOverride[] {
  if (!fs.existsSync(OVERRIDES_FILE)) return [];
  // A file that is there but unreadable is an error, not "no overrides":
  // carrying on would silently strip every verified address.
  const parsed = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf-8')) as { overrides?: RosterOverride[] };
  return parsed.overrides ?? [];
}

function loadPrevious(file: string): StateLegislator[] {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as StateLegislator[];
}

// All 50 states + DC
const STATES = [
  'al', 'ak', 'az', 'ar', 'ca', 'co', 'ct', 'de', 'dc', 'fl',
  'ga', 'hi', 'id', 'il', 'in', 'ia', 'ks', 'ky', 'la', 'me',
  'md', 'ma', 'mi', 'mn', 'ms', 'mo', 'mt', 'ne', 'nv', 'nh',
  'nj', 'nm', 'ny', 'nc', 'nd', 'oh', 'ok', 'or', 'pa', 'ri',
  'sc', 'sd', 'tn', 'tx', 'ut', 'vt', 'va', 'wa', 'wv', 'wi',
  'wy',
];

interface OpenStatesData {
  id: string;
  name: string;
  given_name?: string;
  family_name?: string;
  email?: string;
  image?: string;
  party?: Array<{ name: string }>;
  roles?: Array<{
    type: 'upper' | 'lower';
    district: string;
    start_date?: string;
    end_date?: string;
  }>;
  offices?: Array<{
    classification: string;
    address?: string;
    voice?: string;
  }>;
  links?: Array<{
    url: string;
    note?: string;
  }>;
  /** Where OpenStates got the record. Usually includes Wikipedia and Ballotpedia. */
  sources?: Array<{
    url: string;
    note?: string;
  }>;
  ids?: Record<string, string>;
  other_identifiers?: Array<{ identifier: string; scheme: string }>;
}

interface StateLegislator {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  chamber: 'upper' | 'lower';
  district: string;
  party: string;
  email?: string;
  phone?: string;
  photoUrl?: string;
  website?: string;
  office?: string;
  /** The office they keep in the district, when it differs from the capitol. */
  districtOffice?: string;
  districtPhone?: string;
  /** Written by people, not inferred by a model. OpenStates has already
   *  matched the article to the person, which is the hard half. */
  wikipediaUrl?: string;
  ballotpediaUrl?: string;
  twitter?: string;
  facebook?: string;
}

function parseLegislator(data: OpenStatesData): StateLegislator | null {
  const now = new Date();
  // A role counts only once it has started. Upstream publishes the next term
  // ahead of time: in December 2026 six Arizona legislators changing chamber
  // already carried a role starting 2027-01-11, listed first, and taking the
  // first role without an end date moved them a month early.
  const currentRole = data.roles?.find((role) => {
    if (role.start_date && new Date(role.start_date) > now) return false;
    if (role.end_date) {
      return new Date(role.end_date) > now;
    }
    return true;
  });

  if (!currentRole) return null;

  const capitolOffice = data.offices?.find(
    (o) => o.classification === 'capitol'
  );
  const districtOffice = data.offices?.find(
    (o) => o.classification === 'district'
  );
  const phone = capitolOffice?.voice || districtOffice?.voice;
  const office = capitolOffice?.address || districtOffice?.address;

  const homepage = data.links?.find((l) => l.note === 'homepage');
  const website = homepage?.url || data.links?.[0]?.url;

  // Wikipedia and Ballotpedia turn up in sources, occasionally in links.
  const urls = [...(data.sources ?? []), ...(data.links ?? [])].map((l) => l.url).filter(Boolean);
  const wikipediaUrl = urls.find((u) => /^https?:\/\/en\.wikipedia\.org\/wiki\//.test(u));
  const ballotpediaUrl = urls.find((u) => /^https?:\/\/ballotpedia\.org\//.test(u));

  const handle = (scheme: string) =>
    data.ids?.[scheme] ?? data.other_identifiers?.find((i) => i.scheme === scheme)?.identifier;

  return {
    id: data.id,
    name: data.name,
    firstName: data.given_name,
    lastName: data.family_name,
    chamber: currentRole.type,
    district: currentRole.district,
    party: data.party?.[0]?.name || 'Unknown',
    email: data.email,
    phone,
    photoUrl: data.image,
    website,
    office,
    districtOffice: districtOffice?.address !== office ? districtOffice?.address : undefined,
    districtPhone: districtOffice?.voice !== phone ? districtOffice?.voice : undefined,
    wikipediaUrl,
    ballotpediaUrl,
    twitter: handle('twitter'),
    facebook: handle('facebook'),
  };
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openstates-'));

  try {
    const tarPath = path.join(tmpDir, 'people.tar.gz');

    console.log('Downloading OpenStates people data...');
    // -f: an error page from GitHub must fail here, not be untarred.
    execSync(`curl -sfL --retry 3 "${TARBALL_URL}" -o "${tarPath}"`);

    console.log('Extracting...');
    execSync(`tar xzf "${tarPath}" -C "${tmpDir}"`);

    const dataDir = path.join(tmpDir, 'people-main', 'data');

    if (!fs.existsSync(dataDir)) {
      console.error(
        'Error: expected data directory not found after extraction.'
      );
      process.exit(1);
    }

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    const overrides = loadOverrides();
    const notes: string[] = [];
    const refused: string[] = [];
    let totalLegislators = 0;
    let statesProcessed = 0;

    for (const state of STATES) {
      const legislatureDir = path.join(dataDir, state, 'legislature');

      if (!fs.existsSync(legislatureDir)) {
        console.log(`  ${state.toUpperCase()}: no data (skipped)`);
        continue;
      }

      const files = fs
        .readdirSync(legislatureDir)
        .filter((f: string) => f.endsWith('.yml'));
      const legislators: StateLegislator[] = [];

      for (const file of files) {
        try {
          const content = fs.readFileSync(
            path.join(legislatureDir, file),
            'utf-8'
          );
          const data = parseYaml(content) as OpenStatesData;
          const legislator = parseLegislator(data);
          if (legislator) legislators.push(legislator);
        } catch {
          console.warn(`  Warning: failed to parse ${state}/${file}`);
        }
      }

      const code = state.toUpperCase();
      const outputFile = path.join(OUTPUT_DIR, `${code}.json`);
      const previous = loadPrevious(outputFile);

      if (looksTruncated(previous.length, legislators.length)) {
        refused.push(`${code}: upstream has ${legislators.length} members, the snapshot has ${previous.length}`);
        console.log(`  ${code}: REFUSED, ${legislators.length} members against ${previous.length} on file (kept the old snapshot)`);
        totalLegislators += previous.length;
        continue;
      }

      // Corrections first, against what upstream actually says, so a note
      // that upstream has caught up with one is true. Then fill what is
      // still blank from the last snapshot.
      const corrected = applyOverrides(legislators, overrides, code);
      notes.push(...corrected.notes);
      const carried = carryForward(corrected.members, previous);

      const keptCount = Object.values(carried.kept).reduce((a, b) => a + b, 0);
      const keptText = keptCount
        ? `, kept ${Object.entries(carried.kept).map(([f, n]) => `${n} ${f}`).join(', ')} upstream dropped`
        : '';
      fs.writeFileSync(outputFile, JSON.stringify(carried.members, null, 2));
      console.log(`  ${code}: ${carried.members.length} legislators${keptText}`);
      totalLegislators += carried.members.length;
      statesProcessed++;
    }

    // Prefixed so the scheduled workflow can lift these into the pull request.
    for (const note of notes) console.log(`NOTE: ${note}`);

    console.log(
      `\nDone! ${totalLegislators} legislators across ${statesProcessed} states.`
    );
    console.log(`Cache saved to: ${OUTPUT_DIR}`);

    if (refused.length > 0) {
      for (const line of refused) console.error(`NOTE: refused ${line}`);
      console.error('\nSome states were not refreshed. See above.');
      process.exitCode = 1;
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Refresh failed:', err);
  process.exit(1);
});
