/**
 * What a roster refresh changed, as Markdown.
 *
 * Compares the snapshots in the working tree with the ones in a git ref
 * (default HEAD), so it reads the same whether a person or the scheduled
 * workflow ran the refresh. Reads only; writes nothing but stdout.
 *
 * Usage:
 *   npx tsx scripts/roster-diff-summary.ts            # against HEAD
 *   npx tsx scripts/roster-diff-summary.ts origin/main
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

const REF = process.argv[2] ?? 'HEAD';
const STATES_DIR = 'src/data/states';
const FEDERAL_FILE = 'src/data/legislators/federal/legislators-current.yaml';

interface Member { id: string; name: string; chamber: string; district: string; email?: string; phone?: string; website?: string }
interface FederalTerm { type: 'sen' | 'rep'; start: string; end: string; state: string; district?: number; class?: number }
interface FederalMember { id: { bioguide: string }; name: { first: string; last: string; official_full?: string }; terms: FederalTerm[] }

function atRef(file: string): string | null {
  try {
    return execFileSync('git', ['show', `${REF}:${file}`], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null; // the file did not exist at that ref
  }
}

const seat = (m: Member) => `${m.chamber} ${m.district}`;
const CONTACT_FIELDS = ['email', 'phone', 'website'] as const;

function stateSection(): string[] {
  const rows: string[] = [];
  const detail: string[] = [];
  let added = 0, removed = 0, changed = 0;

  for (const file of fs.readdirSync(STATES_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const code = file.replace('.json', '');
    const now = JSON.parse(fs.readFileSync(path.join(STATES_DIR, file), 'utf-8')) as Member[];
    const before = JSON.parse(atRef(`${STATES_DIR}/${file}`) ?? '[]') as Member[];
    const beforeById = new Map(before.map((m) => [m.id, m]));
    const nowById = new Map(now.map((m) => [m.id, m]));

    const joined = now.filter((m) => !beforeById.has(m.id));
    const left = before.filter((m) => !nowById.has(m.id));
    const moved = now.filter((m) => { const p = beforeById.get(m.id); return p && seat(p) !== seat(m); });
    const edited = now.filter((m) => {
      const p = beforeById.get(m.id);
      return p && JSON.stringify(p) !== JSON.stringify(m);
    });
    if (joined.length + left.length + edited.length === 0) continue;

    added += joined.length; removed += left.length; changed += edited.length;
    rows.push(`| ${code} | ${now.length} | ${joined.length} | ${left.length} | ${edited.length} |`);

    if (joined.length + left.length + moved.length > 0) {
      detail.push(`\n**${code}**`);
      for (const m of joined) {
        const routes = CONTACT_FIELDS.filter((f) => m[f]);
        detail.push(`- added ${m.name} (${seat(m)}): ${routes.length ? routes.join(', ') : 'NO CONTACT ROUTE'}`);
      }
      for (const m of moved) detail.push(`- moved ${m.name}: ${seat(beforeById.get(m.id)!)} to ${seat(m)}`);
      for (const m of left) detail.push(`- removed ${m.name} (${seat(m)})`);
    }
  }

  if (rows.length === 0) return ['### State legislators', '', 'No changes.'];
  return [
    '### State legislators',
    '',
    `${added} added, ${removed} removed, ${changed} with changed details.`,
    '',
    '| State | Members | Added | Removed | Details changed |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows,
    ...detail,
  ];
}

function federalSection(): string[] {
  const load = (text: string | null) => (text ? (parseYaml(text) as FederalMember[]) : []);
  const now = load(fs.readFileSync(FEDERAL_FILE, 'utf-8'));
  const before = load(atRef(FEDERAL_FILE));
  const label = (m: FederalMember) => {
    const t = m.terms[m.terms.length - 1];
    const where = t.type === 'sen' ? `Senate ${t.state} class ${t.class}` : `House ${t.state}-${t.district}`;
    return `${m.name.official_full ?? `${m.name.first} ${m.name.last}`} (${m.id.bioguide}), ${where}, term ${t.start} to ${t.end}`;
  };
  const beforeById = new Map(before.map((m) => [m.id.bioguide, m]));
  const nowById = new Map(now.map((m) => [m.id.bioguide, m]));
  const lines: string[] = [];
  for (const m of now) {
    const p = beforeById.get(m.id.bioguide);
    if (!p) lines.push(`- added ${label(m)}`);
    else if (label(p) !== label(m)) lines.push(`- changed ${label(p)} => ${label(m)}`);
  }
  for (const m of before) if (!nowById.has(m.id.bioguide)) lines.push(`- removed ${label(m)}`);

  const today = new Date().toISOString().slice(0, 10);
  const sitting = now.filter((m) => m.terms[m.terms.length - 1].end >= today);
  const senators = sitting.filter((m) => m.terms[m.terms.length - 1].type === 'sen').length;
  const house = sitting.length - senators;
  return [
    '### Congress',
    '',
    `${senators} senators and ${house} House members and delegates with a current term.${senators === 100 ? '' : ' **The Senate is not at 100.**'}`,
    '',
    ...(lines.length ? lines : ['No membership changes.']),
  ];
}

console.log([...stateSection(), '', ...federalSection()].join('\n'));
