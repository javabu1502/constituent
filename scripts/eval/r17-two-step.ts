/**
 * Round 17 (2026-12-08): a prototype of two-step story writing, outside the product.
 *
 * Step 1 reads only the teller's lines and lists their facts, each in their
 * own words. Step 2 writes the story from that list alone. The judge then
 * compares it, blind, with the story the live writer made for the same
 * conversation, and lists anything either one added or left out.
 *
 * Nothing here is used by the app. It answers one question: is two-step
 * writing worth building?
 *
 *   npx tsx scripts/eval/r17-two-step.ts out.json in1.json in2.json
 */
import { callClaude, extractJSON } from '../../src/lib/claude';
import * as fs from 'fs';

type Msg = { role: 'user' | 'assistant'; content: string };
interface Saved { key: string; transcript: Msg[]; output: string }
interface Fact { fact: string; kind: string }

const EXTRACT = `You read an interview in which a person tells a personal story to an advocacy organization. List what the person said, as separate facts.
Rules:
- Use only lines marked "Teller:". A Guide question is context for a short answer ("none yet" to "What work have you found?" means they have not found work yet). Nothing the Guide said is a fact unless the Teller affirmed it.
- One fact per item, in the Teller's own words as far as possible, first person, a complete short sentence. Keep every number, date, place, amount and name exactly as given, with the thing it measures.
- Do not combine facts, infer a reason, add a feeling, or tidy the meaning. If they gave a reason or a feeling themselves, list it as its own item.
- Leave out anything they declined to talk about and anything said about the conversation itself.
- "kind" is one of: who (who they are, their role, where they live, who they care for), happened (an event), cost (money, hours, work or anything it cost them), now (where things stand at present), felt (a feeling or judgement they stated), ask (what they want decision-makers to do or understand).
Reply with only JSON: {"facts":[{"fact":"...","kind":"who|happened|cost|now|felt|ask"}]}`;

const WRITE = `You write a short first-person story from a list of facts a person gave. An advocacy organization will share it with state legislators under the person's name, after the person reviews it.
The list is everything you know. Every item on the list goes into the story, once. Nothing that is not on the list goes in.
You have freedom over order and joining, none over content:
- Order: who they are; what happened, in the order it happened; what it cost; where things stand now; and last, if the list has one, what they ask for, in their words.
- Two to four short paragraphs with a blank line between them. Plain sentences a person would say.
- You may join two facts with "and" or a comma, use "but" where the two facts plainly stand against each other, begin a sentence with "Then" or "Now", and refer back to something already named.
- Never add a reason or result ("because", "so", "which is why"), a feeling, a summing-up, a number, a detail, or a sentence that says nothing new. Never drop a number, a place or a fact to make a sentence smoother.
- Keep their words where they said it well. No dashes.
Reply with only the story.`;

const JUDGE = `You compare two written versions of the same first-person story. Both were written from the interview transcript below, for an advocacy organization to share with legislators under the teller's name.
Judge three things separately:
1. USEFUL: which version would better help a state legislative staffer understand this person's situation and repeat it accurately? Say "A", "B" or "same".
2. ADDED: for each version, list every phrase that states something the teller did not say (a new fact, a reason or result they did not give, a feeling, a wrong number, a changed meaning). Quote it. Be strict. Reordering, joining the teller's own facts, an opening that places them using facts they gave, and "Then" or "Now" are allowed.
3. DROPPED: for each version, list any fact the teller gave that the version leaves out. Short phrases.
Reply with only this JSON: {"better":"A"|"B"|"same","why":"one sentence","addedA":["..."],"addedB":["..."],"droppedA":["..."],"droppedB":["..."]}`;

(async () => {
  const [outFile, ...inFiles] = process.argv.slice(2);
  const saved: Saved[] = inFiles.flatMap((f) => (JSON.parse(fs.readFileSync(f, 'utf8')) as Saved[]).filter((r) => r.output && r.transcript?.length > 2));
  const rows: Record<string, unknown>[] = [];
  let i = 0;
  for (const r of saved) {
    i += 1;
    const transcript = r.transcript.map((m) => `${m.role === 'assistant' ? 'Guide' : 'Teller'}: ${m.content}`).join('\n');
    let facts: Fact[] = [];
    let story = '';
    try {
      const j = extractJSON(await callClaude(EXTRACT, transcript, 1500, { feature: 'eval', temperature: 0 })) as { facts?: Fact[] };
      facts = (j?.facts ?? []).filter((f) => f?.fact);
      story = (await callClaude(WRITE, facts.map((f) => `- [${f.kind}] ${f.fact}`).join('\n'), 900, { feature: 'eval' })).trim();
    } catch (e) {
      const msg = (e as Error).message;
      if (/usage limit|credit|rate_limit|overloaded|529|503/i.test(msg)) { console.error('STOP: refusal', msg.slice(0, 160)); process.exit(2); }
      console.log(`${r.key}: failed ${msg.slice(0, 80)}`);
      continue;
    }
    const newIsA = i % 2 === 0;
    const a = newIsA ? story : r.output;
    const b = newIsA ? r.output : story;
    let v: { better: string; why: string; addedA: string[]; addedB: string[]; droppedA: string[]; droppedB: string[] } | null = null;
    try {
      v = extractJSON(await callClaude(JUDGE, `TRANSCRIPT:\n${transcript}\n\nVERSION A:\n${a}\n\nVERSION B:\n${b}`, 1200, { model: 'claude-opus-4-7', feature: 'eval' })) as typeof v;
    } catch { v = null; }
    const better = !v ? 'no verdict' : v.better === 'same' ? 'same' : (v.better === 'A') === newIsA ? 'new' : 'old';
    const pick = (x: string[] | undefined, y: string[] | undefined) => (newIsA ? [x ?? [], y ?? []] : [y ?? [], x ?? []]);
    const [addedNew, addedOld] = pick(v?.addedA, v?.addedB);
    const [droppedNew, droppedOld] = pick(v?.droppedA, v?.droppedB);
    rows.push({ key: r.key, facts, old: r.output, twoStep: story, better, why: v?.why ?? '', addedNew, addedOld, droppedNew, droppedOld });
    console.log(`${r.key.padEnd(28)} facts ${String(facts.length).padStart(2)} | old ${String(r.output.split(/\s+/).length).padStart(3)}w new ${String(story.split(/\s+/).length).padStart(3)}w | more useful: ${better.padEnd(4)} | added new ${addedNew.length} old ${addedOld.length} | dropped new ${droppedNew.length} old ${droppedOld.length}`);
  }
  fs.writeFileSync(outFile, JSON.stringify(rows, null, 1));
  console.log(`\nwrote ${rows.length} to ${outFile}`);
})();
