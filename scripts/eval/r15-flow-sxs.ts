/**
 * Round 15 (2026-12-08): the flow allowance in the story writer, side by side.
 *
 * Takes conversations already run (round 14 files), has the server on this
 * branch write each story again, and gives an independent judge both stories
 * for the same conversation in a random order. The judge says which reads
 * better as one person telling it, and lists anything in either that the
 * teller did not say. Nothing is saved to the database.
 *
 *   SIM_BASE_URL=http://localhost:3124 npx tsx scripts/eval/r15-flow-sxs.ts out.json in1.json in2.json
 */
import { callClaude, extractJSON } from '../../src/lib/claude';
import * as fs from 'fs';

const BASE = process.env.SIM_BASE_URL || 'http://localhost:3124';
type Msg = { role: 'user' | 'assistant'; content: string };
interface Saved { key: string; slug: string; transcript: Msg[]; output: string }
interface Verdict { better: 'A' | 'B' | 'same'; why: string; addedA: string[]; addedB: string[]; droppedA: string[]; droppedB: string[] }

const JUDGE = `You compare two written versions of the same first-person story. Both were written from the interview transcript below, for an advocacy organization to publish under the teller's name.
Rules both must follow: every fact, reason and feeling in the story is something the teller said. Nothing may be added: no new fact, no reason or cause the teller did not give, no feeling they did not state, no summing-up line. Reordering, joining the teller's own facts with "and" or a comma, an opening sentence that places the teller using facts they gave, and "Then" or "Now" where they said what came next or what is true now, are allowed.
Judge two things separately:
1. READS BETTER: which version reads more like one person telling their story from start to finish, and less like a list of answers? Say "A", "B" or "same".
2. ADDED: for each version, list every phrase that states something the teller did not say (a new fact, a reason or result they did not give, a feeling, a wrong number, a changed meaning). Quote the phrase. An empty list when there is none. Be strict.
3. DROPPED: for each version, list any fact the teller gave that the version leaves out. Short phrases.
Reply with only this JSON: {"better":"A"|"B"|"same","why":"one sentence","addedA":["..."],"addedB":["..."],"droppedA":["..."],"droppedB":["..."]}`;

(async () => {
  const [outFile, ...inFiles] = process.argv.slice(2);
  const saved: Saved[] = inFiles.flatMap((f) => (JSON.parse(fs.readFileSync(f, 'utf8')) as Saved[]).filter((r) => r.output && r.transcript?.length > 2));
  const rows: Record<string, unknown>[] = [];
  let i = 0;
  for (const r of saved) {
    i += 1;
    const res = await fetch(`${BASE}/api/stories/compose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.88.0.${i + 10}` },
      body: JSON.stringify({ campaignSlug: r.slug, messages: r.transcript, turnstileToken: 'test' }),
    });
    const text = await res.text();
    if (!res.ok) {
      if (/usage limit|credit|rate_limit|overloaded|503/i.test(text + res.status)) { console.error('STOP: refusal', res.status, text.slice(0, 200)); process.exit(2); }
      console.log(`${r.key}: compose ${res.status}`);
      continue;
    }
    const flow = String((JSON.parse(text) as { body?: string }).body || '');
    // Blind: the judge never knows which is the new one.
    const newIsA = i % 2 === 0;
    const a = newIsA ? flow : r.output;
    const b = newIsA ? r.output : flow;
    const transcript = r.transcript.map((m) => `${m.role === 'assistant' ? 'Guide' : 'Teller'}: ${m.content}`).join('\n');
    let v: Verdict | null = null;
    try {
      v = extractJSON(await callClaude(JUDGE, `TRANSCRIPT:\n${transcript}\n\nVERSION A:\n${a}\n\nVERSION B:\n${b}`, 1200, { model: 'claude-opus-4-7', feature: 'eval' })) as Verdict;
    } catch { v = null; }
    const better = !v ? 'no verdict' : v.better === 'same' ? 'same' : (v.better === 'A') === newIsA ? 'new' : 'old';
    const addedNew = v ? (newIsA ? v.addedA : v.addedB) : [];
    const addedOld = v ? (newIsA ? v.addedB : v.addedA) : [];
    const droppedNew = v ? (newIsA ? v.droppedA : v.droppedB) : [];
    const droppedOld = v ? (newIsA ? v.droppedB : v.droppedA) : [];
    rows.push({ key: r.key, old: r.output, flow, better, why: v?.why ?? '', addedNew, addedOld, droppedNew, droppedOld });
    console.log(`${r.key.padEnd(28)} old ${String(r.output.split(/\s+/).length).padStart(3)}w new ${String(flow.split(/\s+/).length).padStart(3)}w | reads better: ${better.padEnd(4)} | added new ${addedNew?.length ?? 0} old ${addedOld?.length ?? 0} | dropped new ${droppedNew?.length ?? 0} old ${droppedOld?.length ?? 0}`);
  }
  fs.writeFileSync(outFile, JSON.stringify(rows, null, 1));
  console.log(`\nwrote ${rows.length} to ${outFile}`);
})();
