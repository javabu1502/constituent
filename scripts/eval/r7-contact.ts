/** Round 4 runner, same file on both sides: the real /api/chat/interview POST in process (quota stubbed), spies record where each line came from. SIDE=live|new. */
import './r7-budget';
import * as fs from 'fs';
import * as path from 'path';
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';
delete process.env.TURNSTILE_SECRET_KEY;
const SIDE = process.env.SIDE as 'live' | 'new';
const REV = process.env.REV || '';

function setCache(mod: string, exports: Record<string, unknown>) {
  const file = require.resolve(mod);
  require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [], path: path.dirname(file) } as unknown as NodeJS.Module;
}
setCache('../../src/lib/usage-quota', {
  resolveUsageIdentity: async () => ({ userId: null, tier: 'anon' }),
  enforceDailyQuota: async () => ({ allowed: true }),
});
const trace: string[] = [];
let lastTurn: { kind: string; source: string; trace: string[]; pieces: unknown } | null = null;
if (SIDE === 'live') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const realReply = require('../../src/lib/contact-guide-reply');
  setCache('../../src/lib/contact-guide-reply', {
    ...realReply,
    templatedQuestion: (...a: unknown[]) => { trace.push('template'); return realReply.templatedQuestion(...a); },
    guardedContactQuestion: async (opts: { call: (extra?: string) => Promise<string> }) => {
      let n = 0; const raws: string[] = [];
      const out = await realReply.guardedContactQuestion({ ...opts, call: async (extra?: string) => { n++; const r = await opts.call(extra); raws.push(r); return r; } });
      trace.push(out === null ? `guard-null(${n} tries: ${raws.map((r) => JSON.stringify(r.slice(0, 160))).join(' | ')})` : typeof out === 'object' ? `discarded-as-answered(${JSON.stringify((out as { answered: string }).answered)})` : n === 1 ? 'model' : `retry(first: ${JSON.stringify(raws[0].slice(0, 220))})`);
      return out;
    },
  });
} else {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const realTurn = require('../../src/lib/contact-guide-turn');
  setCache('../../src/lib/contact-guide-turn', {
    ...realTurn,
    contactGuideTurn: async (...a: unknown[]) => { const t = await realTurn.contactGuideTurn(...a); lastTurn = t; return t; },
  });
}

import { people, nextLine, personaModel, type Intent } from './r7-contact-personas';
const KEY = process.env.ANTHROPIC_API_KEY!;

async function main() {
  const { NextRequest } = await import('next/server');
  const chat = (await import('../../src/app/api/chat/interview/route')).POST;
  const { INTERVIEW_GREETING } = await import('../../src/lib/interview-system-prompt');
  const { tryParseInterviewResult } = await import('../../src/lib/interview-handoff');
  const { callsMade } = await import('./r7-budget');
  const outDir = process.env.OUT_DIR!;
  fs.mkdirSync(outDir, { recursive: true });
  const only = process.argv[2];
  const hdr = { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  for (const p of (only ? only.split(',').flatMap((k) => people.filter((x) => x.id.startsWith(k))) : people)) {
    const messages: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'assistant', content: INTERVIEW_GREETING }];
    console.log(`\n=== ${SIDE.toUpperCase()} ${p.id} ===`);
    let payload: { issue?: string } | null = null;
    const used = new Set<Intent>();
    const log: { turn: number; person: string; how: string; guide: string; source: string; guards: string[]; pieces?: unknown; guideCalls: number; personaCalls: number }[] = [];
    const startCalls = callsMade();
    for (let turn = 1; turn <= (p.maxTurns ?? 6); turn++) {
      const b0 = callsMade();
      const { text, how } = turn === 1 ? { text: p.first, how: 'first' } : await nextLine(p, turn, messages[messages.length - 1].content, used, () => personaModel(KEY, p.brief, messages));
      const personaCalls = callsMade() - b0;
      const before = callsMade();
      trace.length = 0; lastTurn = null;
      messages.push({ role: 'user', content: text });
      const res = await chat(new NextRequest('http://localhost/api/chat/interview', { method: 'POST', headers: hdr, body: JSON.stringify({ messages }) }));
      const guards = lastTurn ? [...(lastTurn as { trace: string[] }).trace] : [];
      const pieces = lastTurn ? (lastTurn as { pieces: unknown }).pieces : undefined;
      if (res.status === 204) { console.log(`  P [${how}]: ${text}\n  G: [no new message]`); log.push({ turn, person: text, how, guide: '[no new message, HTTP 204]', source: 'none', guards, pieces, guideCalls: callsMade() - before, personaCalls }); continue; }
      const reply = (await res.text()).trim();
      if (!res.ok) { console.log(`  [${res.status}] ${reply}`); break; }
      messages.push({ role: 'assistant', content: reply });
      const parsed = tryParseInterviewResult(reply);
      const source = SIDE === 'new'
        ? `${(lastTurn as unknown as { kind: string }).kind}/${(lastTurn as unknown as { source: string }).source}`
        : parsed ? `handoff (model-written block)${trace.length ? '; before it: ' + trace.join(' > ') : ''}` : trace.length ? trace.join(' > ') : 'fixed line (code)';
      console.log(`  P [${how}]: ${text}\n  G: ${parsed ? '[hand-off]' : reply}   [${source}; ${callsMade() - before} guide calls]`);
      for (const g of guards) console.log(`      ${g}`);
      log.push({ turn, person: text, how, guide: parsed ? '[hand-off]' : reply, source, guards, pieces, guideCalls: callsMade() - before, personaCalls });
      if (parsed) { payload = parsed as { issue?: string }; console.log(`  PAYLOAD: ${JSON.stringify(parsed)}`); break; }
    }
    // MessageStep.tsx buildFallbackMessage: the subject and opening the form builds from the label when the letter model does not supply its own.
    // As each side's MessageStep.tsx buildFallbackMessage builds them (NEW keeps a Spanish label out of the English subject and opening).
    const iss = payload?.issue ?? '';
    const spanishIssue = false && (/[\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1\u00bf\u00a1]/i.test(iss) || (iss.match(/\b(?:de|del|la|el|los|las|para|falta|con|sin)\b/gi) ?? []).length >= 2);
    const subject = payload?.issue ? (spanishIssue ? 'A letter from your constituent' : `From your constituent: ${iss.trim().slice(0, 100)}`) : null;
    const opening = payload?.issue ? `I am writing about ${spanishIssue ? 'this issue' : iss.trim()}.` : null;
    const calls = callsMade() - startCalls;
    console.log(`  SUBJECT: ${subject}\n  CALLS: ${calls}`);
    const tag = `${(process.env.WHICH || '').toUpperCase()} ${REV}`;
    fs.writeFileSync(path.join(outDir, `${p.id}.json`), JSON.stringify({ side: tag, persona: p, messages, log, payload, subject, opening, calls }, null, 2));
    fs.writeFileSync(path.join(outDir, `${p.id}.md`), `# ${p.id} (${tag})\n\nGreeting (fixed): ${INTERVIEW_GREETING}\n\n${log.map((l) => `**P${l.turn}** _(${l.how})_: ${l.person}\n\n**G:** ${l.guide}  \n_source: ${l.source}; ${l.guideCalls} guide model calls_${l.guards.length ? '  \nguards: ' + l.guards.join(' | ') : ''}\n`).join('\n')}\n${payload ? '```json\n' + JSON.stringify(payload, null, 2) + '\n```\nSubject: ' + subject + '\nOpening (fallback draft): ' + opening + '\n' : 'No hand-off payload within the turn cap.\n'}\nModel calls this conversation (guide and simulated person): ${calls}\n`);
  }
  console.log(`\nCALLS MADE SO FAR (shared log): ${callsMade()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
