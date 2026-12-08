import fs from 'fs'; import { execSync } from 'child_process';
import { openingEchoInBody } from '@/lib/letter-fidelity';
const files = execSync(`find ${process.argv[2]} -name '*.json' -size +2k`).toString().trim().split('\n');
const seen = new Set<string>(); let n=0, hits=0;
for (const f of files) { let d: any; try { d = JSON.parse(fs.readFileSync(f,'utf8')); } catch { continue; }
  if (!Array.isArray(d)) continue;
  for (const r of d) { const out = r?.output; if (typeof out !== 'string' || seen.has(out)) continue; seen.add(out);
    const paras = out.split(/\n\s*\n/); if (paras.length < 3) continue;
    const opening = paras[0], body = paras.slice(1, -1).join('\n\n'); n++;
    const e = openingEchoInBody(opening, body);
    if (e.drop) { hits++; console.log(`--- ${e.drop} | ${f.split('/').slice(-2).join('/')} ${r.key ?? ''}\nOPEN: ${opening}\nBODY1: ${body.split(/(?<=[.!?])\s+/).slice(0,2).join(' ')}\n`); } } }
console.log(`letters ${n}, flagged ${hits}`);
