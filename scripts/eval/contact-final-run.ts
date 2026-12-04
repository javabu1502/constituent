/**
 * Live check of the /contact guide, end to end, with no database.
 *
 * Runs `contactGuideTurn` (the function the route calls) with the route's own
 * model calls: the wording on Haiku, the sufficiency judge on the default
 * generation model. Seven scripted people; a persona model (the cheapest
 * model) plays the ones without fixed lines. Every guide line is saved with
 * where it came from (model first try, retry, generator or code), with the
 * model calls it cost, and the final hand-off payload.
 *
 *   EVAL_CALL_LOG=/path/calls.jsonl EVAL_CALL_CAP=80 OUT_DIR=/path npx tsx scripts/eval/contact-interview-live.ts [persona-id-substring]
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local; values are never printed).
 */
import './call-budget';
import * as fs from 'fs';
import * as path from 'path';

for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';

import { contactPersonas as BASE } from './sxs2-personas';
import { newContactPersonas } from './contact-final-personas';
const PERSONAS = [...BASE, ...newContactPersonas];

const KEY = process.env.ANTHROPIC_API_KEY!;
/** The person is played by the cheapest model. */
async function persona(brief: string, transcript: { role: string; content: string }[]): Promise<string> {
  const convo = transcript.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001', max_tokens: 120,
      system: `${brief}\nYou are talking to a guide who helps you write to your elected officials. Reply with only your next message, in your own voice, no quotes, no stage directions.`,
      messages: [{ role: 'user', content: `${convo}\n\nYour next message:` }],
    }),
  });
  const d = await r.json();
  return (d.content ?? []).map((b: { text?: string }) => b.text ?? '').join('').trim();
}
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

async function main() {
  const { callClaude } = await import('../../src/lib/claude');
  const { callClaudeStreamFast } = await import('../../src/lib/claude-stream');
  const { contactGuideTurn } = await import('../../src/lib/contact-guide-turn');
  const { contactSubject } = await import('../../src/lib/contact-handoff-block');
  const { JUDGE_MAX_TOKENS } = await import('../../src/lib/guide-engine');
  const { CONTACT_GUIDE_MAX_TOKENS, INTERVIEW_GREETING } = await import('../../src/lib/interview-system-prompt');
  const { callsMade } = await import('./call-budget');

  const readAll = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let out = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      out += decoder.decode(value, { stream: true });
    }
    return out;
  };

  const outDir = process.env.OUT_DIR ?? '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/contact-live';
  fs.mkdirSync(outDir, { recursive: true });
  const only = process.argv[2];
  const tally: Record<string, number> = { model: 0, retry: 0, generator: 0, code: 0 };

  for (const p of (only ? only.split(',').flatMap((k) => PERSONAS.filter((x) => x.id.startsWith(k))) : PERSONAS)) {
    const messages: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'assistant', content: INTERVIEW_GREETING }];
    const log: { turn: number; person: string; guide: string | null; kind: string; source: string; calls: number; plan: string; failures: string[] }[] = [];
    console.log(`\n=== ${p.id} ===`);
    let payload: unknown = null;
    const startCalls = callsMade();
    for (let turn = 1; turn <= (p.maxTurns ?? 6); turn++) {
      const text = turn === 1 ? p.first : p.literal?.[turn] ?? (await persona(p.brief ?? 'Answer briefly.', messages));
      messages.push({ role: 'user', content: text });
      const before = callsMade();
      const t = await contactGuideTurn({
        messages,
        judge: (system, user) => callClaude(system, user, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'contact-guide-judge' }),
        complete: (system, turns) => readAll(callClaudeStreamFast(system, turns, CONTACT_GUIDE_MAX_TOKENS, undefined, 'contact-interview')),
      });
      const calls = callsMade() - before;
      const plan = t.plan?.kind === 'question' ? `${t.plan.piece}${t.plan.target ? '/' + t.plan.target : ''}` : t.plan?.kind ?? '';
      if (t.kind === 'question' && t.plan?.kind === 'question') tally[t.source] = (tally[t.source] ?? 0) + 1;
      const failed = t.failures.map((f) => `${f.soft ? 'SOFT ' : ''}${f.code}${f.wording ? `: "${f.wording}"` : ''}`);
      log.push({ turn, person: text, guide: t.kind === 'handoff' ? '[hand-off]' : t.reply, kind: t.kind, source: t.source, calls, plan, failures: failed });
      console.log(`  P: ${text}\n  G: ${t.kind === 'handoff' ? '[hand-off]' : t.reply ?? '[no new message]'}   [${t.kind}, ${t.source}, ${plan}, ${calls} calls, ${messages.filter((m) => m.role === 'user').reduce((n, m) => n + words(m.content), 0)} words]`);
      for (const f of failed) console.log(`      rejected: ${f}`);
      if (t.kind === 'none' || t.reply === null) continue;
      messages.push({ role: 'assistant', content: t.reply });
      if (t.payload) { payload = t.payload; console.log(`  PAYLOAD: ${JSON.stringify(t.payload)}`); break; }
    }
    const subject = payload ? contactSubject((payload as { issue: string }).issue) : null;
    fs.writeFileSync(path.join(outDir, `${p.id}.json`), JSON.stringify({ persona: { id: p.id, first: p.first, brief: p.brief ?? null, literal: p.literal ?? null }, messages, log, payload, subject, calls: callsMade() - startCalls }, null, 2));
    fs.writeFileSync(path.join(outDir, `${p.id}.md`), `# ${p.id}\n\nPR #56 re-run. Greeting (fixed): ${INTERVIEW_GREETING}\n\n${log.map((l) => `**P${l.turn}:** ${l.person}\n\n**G:** ${l.guide ?? '[no new message]'}  \n_${l.kind}, source ${l.source}, ${l.plan}, ${l.calls} calls_${l.failures.length ? `  \nrejected: ${l.failures.join(' | ')}` : ''}\n`).join('\n')}\n${payload ? '```json\n' + JSON.stringify(payload, null, 2) + '\n```\nSubject: ' + subject + '\n' : ''}`);
  }
  console.log(`\nQUESTION SOURCES: ${JSON.stringify(tally)}  CALLS MADE: ${callsMade()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
