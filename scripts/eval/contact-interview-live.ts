/**
 * Live check of the /contact guide, end to end, with no database.
 *
 * Runs the real /api/chat/interview route in this process against the real
 * model, with the usage quota replaced by a stub (the route reads nothing
 * else). Eight scripted people; a persona model plays them after the first
 * message. Transcripts and the final hand-off payloads are saved.
 *
 *   npx tsx scripts/eval/contact-interview-live.ts [persona-id-substring]
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local; values are never printed).
 */
import * as fs from 'fs';
import * as path from 'path';

for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';
delete process.env.TURNSTILE_SECRET_KEY;

function stub(mod: string, exports: Record<string, unknown>) {
  const file = require.resolve(mod);
  require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [], path: path.dirname(file) } as unknown as NodeJS.Module;
}
stub('../../src/lib/usage-quota', {
  resolveUsageIdentity: async () => ({ userId: null, tier: 'anon' }),
  enforceDailyQuota: async () => ({ allowed: true }),
});

interface Persona { id: string; first: string; brief: string; literal?: Record<number, string> }
const PERSONAS: Persona[] = [
  { id: '1-one-liner', first: 'rent is too high',
    brief: 'You are a renter in Reno. Answer in short plain answers of 5 to 15 words. Never volunteer more than asked.' },
  { id: '2-issue-and-ask', first: 'I want my senators to support capping insulin prices at 35 dollars a month.',
    brief: 'You are a person who cares about insulin prices but has no personal story you want to share. If asked about your own life, say you would rather not say. Otherwise answer in short plain sentences.' },
  { id: '3-long-everything', first: 'My rent went up 300 dollars in January and I work two jobs already. My kids share a room and I have started skipping my own meals so they can eat. I want my representatives to cap how much a landlord can raise rent in one year, because families like mine are one bad month from losing the apartment.',
    brief: 'You are the same renter. You have said everything. If asked anything more, answer in one short sentence.' },
  { id: '4-just-write', first: 'just write it', brief: 'Unused.', literal: { 2: 'just write it', 3: 'just write it' } },
  { id: '4b-just-write-then-topic', first: 'just write it', literal: { 2: 'my landlord keeps raising the rent' },
    brief: 'You are a renter in Reno. Answer in short plain answers of 5 to 15 words. Never volunteer more than asked.' },
  { id: '5-declines-personal', first: 'I want a law that requires landlords to fix mold in rentals.', literal: { 2: 'I’d rather not say.' },
    brief: 'You are a renter. You answer in short plain answers and decline personal questions.' },
  { id: '6-two-issues', first: 'I am worried about school funding and also the price of gas.',
    brief: 'You are a parent in Sparks. Answer in short plain answers of 8 to 15 words. You want officials to fund schools more and to do something about gas prices, but you are not sure what.' },
  { id: '7-spanish', first: 'Los alquileres están muy altos y no puedo pagarlos.',
    brief: 'Eres una persona en Las Vegas, Nevada. Respondes en español en respuestas cortas de 8 a 20 palabras. Quieres que los funcionarios limiten los aumentos de alquiler. No ofreces más de lo que te preguntan.' },
  { id: '8-casework-va', first: 'My VA disability claim has been stuck for 14 months and nobody will tell me anything.',
    brief: 'You are a veteran in Carson City. Answer in short plain answers of 8 to 20 words. You want help getting your claim decided. You never name a diagnosis.' },
];

const KEY = process.env.ANTHROPIC_API_KEY!;
async function persona(brief: string, transcript: { role: string; content: string }[]): Promise<string> {
  const convo = transcript.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6', max_tokens: 200,
      system: `${brief}\nYou are talking to a guide who helps you write to your elected officials. Reply with only your next message, in your own voice, no quotes, no stage directions.`,
      messages: [{ role: 'user', content: `${convo}\n\nYour next message:` }],
    }),
  });
  const d = await r.json();
  return (d.content ?? []).map((b: { text?: string }) => b.text ?? '').join('').trim();
}
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

async function main() {
  const { NextRequest } = await import('next/server');
  const chat = (await import('../../src/app/api/chat/interview/route')).POST;
  const { INTERVIEW_GREETING } = await import('../../src/lib/interview-system-prompt');
  const { tryParseInterviewResult } = await import('../../src/lib/interview-handoff');

  const outDir = process.env.OUT_DIR ?? '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/contact-live';
  fs.mkdirSync(outDir, { recursive: true });
  const only = process.argv[2];
  const hdr = { 'Content-Type': 'application/json', 'x-forwarded-for': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };

  for (const p of PERSONAS.filter((x) => !only || x.id.includes(only))) {
    const messages: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'assistant', content: INTERVIEW_GREETING }];
    console.log(`\n=== ${p.id} ===`);
    let payload: unknown = null;
    let questions = 0;
    for (let turn = 1; turn <= (p.id === '4-just-write' ? 7 : 6); turn++) {
      const text = turn === 1 ? p.first : p.literal?.[turn] ?? (p.id === '4-just-write' ? 'just write it' : await persona(p.brief, messages));
      messages.push({ role: 'user', content: text });
      const res = await chat(new NextRequest('http://localhost/api/chat/interview', { method: 'POST', headers: hdr, body: JSON.stringify({ messages }) }));
      if (res.status === 204) { console.log(`  P: ${text}\n  G: [no new message]`); continue; }
      const reply = (await res.text()).trim();
      if (!res.ok) { console.log(`  [${res.status}] ${reply}`); break; }
      messages.push({ role: 'assistant', content: reply });
      const total = messages.filter((m) => m.role === 'user').reduce((n, m) => n + words(m.content), 0);
      const parsed = tryParseInterviewResult(reply);
      console.log(`  P: ${text}\n  G: ${parsed ? '[hand-off]' : reply}   [${total} words so far]`);
      if (parsed) { payload = parsed; console.log(`  PAYLOAD: ${JSON.stringify(parsed)}`); break; }
      questions++;
    }
    fs.writeFileSync(path.join(outDir, `${p.id}.json`), JSON.stringify({ messages, questions, payload }, null, 2));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
