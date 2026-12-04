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

interface Persona { id: string; first: string; brief?: string; literal?: Record<number, string>; maxTurns?: number }
const PERSONAS: Persona[] = [
  { id: '1-one-liner', first: 'rent is too high',
    brief: 'You are a renter in Reno. Answer in short plain answers of 5 to 15 words. Never volunteer more than asked.' },
  { id: 'n1-permit-delay-city', first: 'I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back. This is ridiculous.',
    literal: { 2: 'I applied in June. I have called eleven times and emailed the planner twice. I am paying rent on a storefront with no sign.', 3: 'I want somebody on the city council to make the department give me an answer, yes or no.', 4: 'About 2,800 a month in rent, and I have two employees.', 5: 'No. Just write it.', 6: 'Just write it.' } },
  { id: '8-casework-va', first: 'My VA disability claim has been stuck for 14 months and nobody will tell me anything.',
    brief: 'You are a veteran in Carson City. Answer in short plain answers of 8 to 20 words. You want help getting your claim decided. You never name a diagnosis.' },
  { id: 'n2-vague-economy', first: 'the economy is bad',
    literal: { 2: 'everything costs more', 3: 'groceries mostly. and gas', 4: 'i dont know, fix it', 5: 'im on a fixed income', 6: 'thats all' } },
  { id: '6-two-issues', first: 'I am worried about school funding and also the price of gas.',
    brief: 'You are a parent in Sparks. Answer in short plain answers of 8 to 15 words. You want officials to fund schools more and to do something about gas prices, but you are not sure what.' },
  { id: '7-spanish', first: 'Los alquileres están muy altos y no puedo pagarlos.',
    brief: 'Eres una persona en Las Vegas, Nevada. Respondes en español en respuestas cortas de 8 a 20 palabras. Quieres que los funcionarios limiten los aumentos de alquiler. No ofreces más de lo que te preguntan.' },
  { id: '4-just-write', first: 'just write it', literal: { 2: 'just write it', 3: 'just write it', 4: 'just write it', 5: 'just write it' }, maxTurns: 5 },
];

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

  for (const p of PERSONAS.filter((x) => !only || x.id.includes(only))) {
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
      const failed = t.failures.map((f) => `${f.code}${f.wording ? `: "${f.wording}"` : ''}`);
      log.push({ turn, person: text, guide: t.kind === 'handoff' ? '[hand-off]' : t.reply, kind: t.kind, source: t.source, calls, plan, failures: failed });
      console.log(`  P: ${text}\n  G: ${t.kind === 'handoff' ? '[hand-off]' : t.reply ?? '[no new message]'}   [${t.kind}, ${t.source}, ${plan}, ${calls} calls, ${messages.filter((m) => m.role === 'user').reduce((n, m) => n + words(m.content), 0)} words]`);
      for (const f of failed) console.log(`      rejected: ${f}`);
      if (t.kind === 'none' || t.reply === null) continue;
      messages.push({ role: 'assistant', content: t.reply });
      if (t.payload) { payload = t.payload; console.log(`  PAYLOAD: ${JSON.stringify(t.payload)}`); break; }
    }
    fs.writeFileSync(path.join(outDir, `${p.id}.json`), JSON.stringify({ messages, log, payload, calls: callsMade() - startCalls }, null, 2));
    fs.writeFileSync(path.join(outDir, `${p.id}.md`), `# ${p.id}\n\n${log.map((l) => `**P${l.turn}:** ${l.person}\n\n**G:** ${l.guide ?? '[no new message]'}  \n_${l.kind}, source ${l.source}, ${l.plan}, ${l.calls} calls_${l.failures.length ? `  \nrejected: ${l.failures.join(' | ')}` : ''}\n`).join('\n')}\n${payload ? '```json\n' + JSON.stringify(payload, null, 2) + '\n```\n' : ''}`);
  }
  console.log(`\nQUESTION SOURCES: ${JSON.stringify(tally)}  CALLS MADE: ${callsMade()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
