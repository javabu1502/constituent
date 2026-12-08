/**
 * Round 20 (2026-12-08): is the finished story useful to the people it is for?
 * Reads stories already written in rounds 18 and 19 and asks an independent
 * model, as a state legislative staffer, what it could do with each one.
 * Writes a readable document of the finished stories.
 *
 *   npx tsx scripts/eval/r20-usefulness.ts out.md in1.json in2.json
 */
import { callClaude, extractJSON } from '../../src/lib/claude';
import * as fs from 'fs';

const STAFFER = `You are a staffer in a state legislator's office. An advocacy organization has sent you this constituent's story. You did not see the interview. Judge the story only as written.
Answer as the staffer:
- "repeat": in one sentence, what you would tell your boss about this person. Use only what the story says.
- "has": which of these the story clearly gives you: "who" (who the person is and where), "moment" (a specific thing that happened), "cost" (what it cost them, in money, time or work), "now" (where things stand today), "ask" (what they want done).
- "missing": the one thing you most wish it told you, as a short phrase, or null.
- "quote": the single sentence you would lift into a memo, copied exactly.
- "use": 1 to 5. 5 = I can use this in a hearing or a memo today. 3 = I understand the situation but it is thin. 1 = I cannot tell what happened or what they want.
Reply with only JSON: {"repeat":"...","has":["who","moment","cost","now","ask"],"missing":"...","quote":"...","use":n}`;

(async () => {
  const [outFile, ...inFiles] = process.argv.slice(2);
  const rows = inFiles.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as Array<{ key: string; language: string; withFacts: string; transcript: { role: string; content: string }[] }>);
  let md = `# Finished stories from today's tests\n\nThese are simulated people, written by the story writer that is live now (with the fact list). Each is followed by what a legislative staffer said it could do with the story.\n\n`;
  const scores: number[] = [];
  for (const r of rows) {
    if (!r.withFacts) continue;
    type Read = { repeat?: string; has?: string[]; missing?: string | null; quote?: string; use?: number };
    const v: Read | null = await callClaude(STAFFER, r.withFacts, 600, { model: 'claude-opus-4-7', feature: 'eval' }).then((t) => extractJSON(t) as Read | null).catch(() => null);
    const said = r.transcript.filter((m) => m.role === 'user').map((m) => m.content).join(' ').split(/\s+/).filter(Boolean).length;
    const words = r.withFacts.split(/\s+/).filter(Boolean).length;
    if (typeof v?.use === 'number') scores.push(v.use);
    md += `## ${r.key.replace(/^[A-Z]\d+\s+/, '')}\n\n_${r.language === 'es' ? 'Spanish' : 'English'} · the person typed ${said} words · the story is ${words} words_\n\n${r.withFacts.trim()}\n\n**Staffer's read (${v?.use ?? '?'} of 5):** ${v?.repeat ?? 'no verdict'}\n\n- Gives: ${(v?.has ?? []).join(', ') || 'unknown'}\n- Most wished for: ${v?.missing ?? 'nothing'}\n- Would quote: "${v?.quote ?? ''}"\n\n---\n\n`;
    console.log(`${r.key.padEnd(28)} ${words}w | use ${v?.use ?? '?'} | has ${(v?.has ?? []).join(',')} | missing: ${v?.missing ?? '-'}`);
  }
  md = md.replace('\n\n## ', `\n\n**Average usefulness: ${(scores.reduce((a, b) => a + b, 0) / Math.max(scores.length, 1)).toFixed(1)} of 5 across ${scores.length} stories.**\n\n## `);
  fs.writeFileSync(outFile, md);
  console.log(`\nwrote ${outFile}`);
})();
