/**
 * Compose-only replay: recompose a story (draft and title) from a saved interview
 * transcript (the .md files the story runners write), with the live compose
 * model and no guide turns, database or app route.
 *
 *   EVAL_CALL_LOG=/path/calls.jsonl EVAL_CALL_CAP=45 \
 *     npx tsx scripts/eval/story-titles-replay.ts <outDir> <runs> <transcript.md> [more.md ...]
 *
 * Writes <outDir>/<name>-r<n>.json with the transcript's teller turns, the title and body.
 */
import './call-budget';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import { composeStory } from '../../src/lib/story-compose';
import { systemText } from '../../src/lib/system-blocks';

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}

type Msg = { role: 'user' | 'assistant'; content: string };

/** The interview in a saved transcript: every "**Guide (...):**" and "**Storyteller (...):**" block, in order. */
export function parseTranscript(md: string): { headline: string; topic: string; messages: Msg[] } {
  const head = md.match(/^Campaign: (.*?) \(language (\w+)\); topic phrase: (.*)$/m);
  const messages: Msg[] = [];
  const re = /^\*\*(Guide|Storyteller) \([^)]*\):\*\* ([\s\S]*?)(?=\n\n_|\n\n\*\*|\n\n---|$)/gm;
  for (const m of md.matchAll(re)) messages.push({ role: m[1] === 'Guide' ? 'assistant' : 'user', content: m[2].trim() });
  return { headline: head?.[1] ?? '', topic: head?.[3] ?? '', messages };
}

async function claude(system: string, userContent: string, maxTokens: number): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY not set');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-6', max_tokens: maxTokens, system, messages: [{ role: 'user', content: userContent }] }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { content: { type: string; text?: string }[] };
  return json.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

async function main() {
  const [outDir, runs, ...files] = process.argv.slice(2);
  if (!outDir || !runs || !files.length) throw new Error('usage: story-titles-replay.ts <outDir> <runs> <transcript.md>...');
  mkdirSync(outDir, { recursive: true });
  for (const f of files) {
    const name = basename(f, '.md');
    const { headline, topic, messages } = parseTranscript(readFileSync(f, 'utf8'));
    for (let r = 1; r <= Number(runs); r++) {
      const out = `${outDir}/${name}-r${r}.json`;
      if (existsSync(out)) continue;
      const result = await composeStory({
        messages,
        allow: [headline],
        topic: [headline, topic],
        language: 'en',
        complete: (blocks, userContent, maxTokens) => claude(systemText(blocks), userContent, maxTokens),
      });
      writeFileSync(out, JSON.stringify({ name, run: r, teller: messages.filter((m) => m.role === 'user').map((m) => m.content), declined: undefined, result }, null, 2));
      console.log(name, r, result.ok ? result.title : `no draft: ${result.reason}`);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
