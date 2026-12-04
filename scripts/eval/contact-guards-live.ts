/**
 * Live check of the /contact guide on this branch: the real contactGuideTurn (the function the route calls), the real model, no HTTP and no database.
 * The simulated person is the cheapest model (see sxs3-personas.ts). Every guide line is recorded with its source (model, retry, fixed), every guard hit with the rejected wording, and the payload with its subject line.
 *
 *   set -a; . ./.env.local; set +a; CONGRESS_API_KEY=placeholder-not-used \
 *   OUT_DIR=<dir> EVAL_CALL_LOG=<log> EVAL_CALL_CAP=150 npx tsx scripts/eval/contact-guards-live.ts [id-prefixes]
 */
import './call-budget';
import * as fs from 'fs';
import * as path from 'path';
import { people, nextLine, personaModel, type Intent } from './sxs3-personas';
import { mine } from './contact-guards-people';
import { people as people4, nextLine as nextLine4 } from './sxs4-personas';
import { callClaudeStreamFast, readWhole } from '../../src/lib/claude-stream';
import { contactGuideTurn } from '../../src/lib/contact-guide-turn';
import { INTERVIEW_GREETING } from '../../src/lib/interview-system-prompt';
import { tryParseInterviewResult } from '../../src/lib/interview-handoff';
import { callsMade } from './call-budget';

const KEY = process.env.ANTHROPIC_API_KEY!;

async function main() {
  const outDir = process.env.OUT_DIR!;
  fs.mkdirSync(outDir, { recursive: true });
  // LIST=sxs4 runs the independent check's twelve (sxs4-personas.ts); otherwise the earlier twelve and my four.
  const sxs4 = process.env.LIST === 'sxs4';
  const all = sxs4 ? (people4 as unknown as typeof people) : [...people, ...mine];
  const nextLineFor = sxs4 ? (nextLine4 as unknown as typeof nextLine) : nextLine;
  const only = process.argv[2];
  const picked = only ? only.split(',').flatMap((k) => all.filter((x) => x.id.startsWith(k))) : all;
  for (const p of picked) {
    const messages: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'assistant', content: INTERVIEW_GREETING }];
    console.log(`\n=== ${p.id} ===`);
    let payload: ReturnType<typeof tryParseInterviewResult> = null;
    const used = new Set<Intent>();
    const log: { turn: number; person: string; how: string; guide: string; source: string; kind: string; trace: string[]; guideCalls: number; personaCalls: number }[] = [];
    const start = callsMade();
    for (let turn = 1; turn <= (p.maxTurns ?? 6); turn++) {
      const b0 = callsMade();
      const { text, how } = turn === 1 ? { text: p.first, how: 'first' } : await nextLineFor(p, turn, messages[messages.length - 1].content, used, () => personaModel(KEY, p.brief, messages));
      const personaCalls = callsMade() - b0;
      const before = callsMade();
      messages.push({ role: 'user', content: text });
      const t = await contactGuideTurn(messages, { complete: (system, msgs, max, prefill) => readWhole(callClaudeStreamFast(system, msgs, max, prefill, 'contact-interview')) });
      const calls = callsMade() - before;
      if (t.text === null) { log.push({ turn, person: text, how, guide: '[no new message, HTTP 204]', source: 'none', kind: 'none', trace: t.trace, guideCalls: calls, personaCalls }); continue; }
      messages.push({ role: 'assistant', content: t.text });
      const parsed = tryParseInterviewResult(t.text);
      log.push({ turn, person: text, how, guide: parsed ? '[hand-off]' : t.text, source: t.source, kind: t.kind, trace: t.trace, guideCalls: calls, personaCalls });
      console.log(`  P [${how}]: ${text}\n  G: ${parsed ? '[hand-off]' : t.text}   [${t.source}; ${calls} guide calls]${t.trace.length ? '\n     ' + t.trace.join('\n     ') : ''}`);
      if (parsed) { payload = parsed; console.log(`  PAYLOAD: ${JSON.stringify(parsed)}`); break; }
    }
    const subject = payload?.issue ? `From your constituent: ${payload.issue.trim().slice(0, 100)}` : null;
    const total = callsMade() - start;
    console.log(`  SUBJECT: ${subject}\n  CALLS: ${total}`);
    fs.writeFileSync(path.join(outDir, `${p.id}.json`), JSON.stringify({ persona: p, messages, log, payload, subject, calls: total }, null, 2));
  }
  console.log(`\nCALLS MADE SO FAR (shared log): ${callsMade()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
