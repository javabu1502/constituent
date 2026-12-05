/** Round 6: compose a saved story transcript again, as the compose route does, N times. usage: r6-recompose.ts <transcript.md> <n> <headline> <story_prompt> */
import './r7-budget';
import { readFileSync } from 'node:fs';
import { composeStory } from '../../src/lib/story-compose';
import { callClaude } from '../../src/lib/claude';
const [file, nArg, headline, prompt] = process.argv.slice(2);
type Msg = { role: 'user' | 'assistant'; content: string };
const md = readFileSync(file, 'utf8');
const msgs: Msg[] = [];
for (const m of md.matchAll(/^\*\*(Guide \([^)]*\)|Storyteller \(turn \d+\)):\*\* ([\s\S]*?)(?=\n\n(?:\*\*|_|---))/gm)) msgs.push({ role: m[1].startsWith('Guide') ? 'assistant' : 'user', content: m[2].trim() });
async function claude(system: string, messages: Msg[], maxTokens: number): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-6', max_tokens: maxTokens, system, messages }) });
  if (!res.ok) throw new Error(`Anthropic ${res.status}`);
  const j = (await res.json()) as { content: { type: string; text?: string }[] };
  return j.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}
(async () => {
  console.log(`transcript ${file.split('/').slice(-3).join('/')}: ${msgs.length} messages, ${msgs.filter((m) => m.role === 'user').length} teller turns`);
  for (let i = 0; i < Number(nArg); i++) {
    const r = await composeStory({ messages: msgs, allow: [headline], topic: [headline, prompt], language: 'en', complete: (blocks: never, user: string, max: number, feature: string) => callClaude(blocks, user, max, { feature }) } as never);
    if (r.ok) console.log(JSON.stringify({ side: process.env.WHICH, title: r.title, body: r.body, log: r.log.map((l: string) => l.slice(0, 200)) }));
    else console.log('not ok', JSON.stringify(r));
  }
})();
