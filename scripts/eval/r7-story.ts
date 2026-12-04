/**
 * Live check of the story interview guide. Calls the Anthropic API directly
 * (no database, no app routes) and runs `storyGuideTurn`, the function
 * /api/chat/story-interview calls, turn by turn: the same wording model and
 * max_tokens, the sufficiency judge on the default generation model, and the
 * campaign's topic phrase. Every guide line is saved with where it came from
 * (model first try, retry, or fixed by code), every hard-guard hit with the
 * rejected wording, and the close reason. Then the story is composed, as the
 * button would.
 *
 *   EVAL_CALL_LOG=/path/calls.jsonl EVAL_CALL_CAP=220 EVAL_CODE_CHECKS_ONLY=1 \
 *     npx tsx scripts/eval/story-guards-live.ts <outDir> [persona-prefixes]
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local if not in the environment).
 * People after their scripted opening are played by the cheapest model, so
 * answers follow the questions; the persona text is the only script.
 * EVAL_CODE_CHECKS_ONLY=1 turns off the model-graded fact checker and the
 * three-reader gate (the code checks still run).
 */
import './r7-budget';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { storyGuideTurn, JUDGE_MAX_TOKENS, GUIDE_MAX_TOKENS } from '../../src/lib/story-guide-turn';
import { checkReply, langOf } from '../../src/lib/story-guide-guards';
import { generateCampaignTopic } from '../../src/lib/campaign-topic';
import { extractJSON } from '../../src/lib/claude';
import { composeStory } from '../../src/lib/story-compose';
import { systemText } from '../../src/lib/system-blocks';
import { callClaude } from '../../src/lib/claude';
import { callClaudeStreamFast } from '../../src/lib/claude-stream';
import { deriveStoryExtras } from '../../src/lib/story-extras';
const readWhole = async (s: ReadableStream<Uint8Array>) => { const r = s.getReader(); const d = new TextDecoder(); let o = ''; for (;;) { const { done, value } = await r.read(); if (done) break; o += d.decode(value, { stream: true }); } return o; };
import { hasRhetoricalCadence, verbatimShare } from '../../src/lib/story-draft-check';
import { storytellerCopy, tellerWordCount, storyMinWords, storyCanDraft } from '../../src/lib/copy/storyteller';
import { storyPersonas, type StoryPersona } from './r7-story-personas';

// Environment for the library calls (the topic phrase): values are never printed.
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';

// The route's guide model (callClaudeStreamFast) and the simulated person: the cheapest model.
const GUIDE_MODEL = 'claude-haiku-4-5-20251001';
const OUT_DIR = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : '/private/tmp/story-guards';
const MAX_TURNS = 12;

function envVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (existsSync('.env.local')) {
    const m = readFileSync('.env.local', 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    if (m && m[1].trim()) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return undefined;
}

type Msg = { role: 'user' | 'assistant'; content: string };

async function claude(system: string, messages: Msg[], maxTokens: number, model = GUIDE_MODEL, temperature?: number): Promise<string> {
  const key = envVar('ANTHROPIC_API_KEY');
  if (!key) throw new Error('ANTHROPIC_API_KEY not set');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages, ...(temperature !== undefined ? { temperature } : {}) }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { content: { type: string; text?: string }[] };
  return json.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

// The app's default generation model (callClaude): CLAUDE_MODEL or sonnet 4.6.
const DEFAULT_MODEL = () => envVar('CLAUDE_MODEL') || 'claude-sonnet-4-6';

const BASE = {
  headline: 'Share your child care story',
  description: 'We are collecting stories from families about child care so legislators hear what it is really like.',
  story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.',
  usage_statement: 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.',
  language: 'en' as 'en' | 'es',
};

const TOPIC_FILE = process.env.EVAL_STORY_TOPICS || './story-topics.json';
const TOPIC_CACHE = new Map<string, string | null>(existsSync(TOPIC_FILE) ? Object.entries(JSON.parse(readFileSync(TOPIC_FILE, 'utf8'))) as [string, string | null][] : []);

async function compose(campaign: typeof BASE, messages: Msg[]): Promise<{ title: string; body: string; notes: string[]; log: string[] } | null> {
  const result = await composeStory({
    messages,
    allow: [campaign.headline],
    topic: [campaign.headline, campaign.story_prompt],
    language: campaign.language,
    complete: (blocks, userContent, maxTokens, feature) => callClaude(blocks, userContent, maxTokens, { feature }),
  });
  return result.ok ? { title: result.title, body: result.body, notes: result.notes, log: result.log } : null;
}

async function unsupportedClaims(story: string, messages: Msg[]): Promise<string[]> {
  const tellerText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  const system = `You are a strict fact checker. You get a STORY and the SOURCE, which is everything the storyteller said. List only claims in the story that ADD a fact the source does not state or plainly imply (a restatement or rewording is never a claim, and the title is not part of the story). Quote the offending phrase. Respond with ONLY JSON: {"unsupported": ["quoted phrase: why", ...]} and an empty list if there are none.`;
  const out = await claude(system, [{ role: 'user', content: `SOURCE:\n${tellerText}\n\nSTORY:\n${story}` }], 1000, DEFAULT_MODEL());
  const json = extractJSON(out) as { unsupported?: unknown } | null;
  return Array.isArray(json?.unsupported) ? (json!.unsupported as unknown[]).map(String) : ['(judge returned no JSON)'];
}

export interface PersonaResult {
  name: string;
  language: string;
  questions: number;
  tellerWords: number;
  closed: string;
  lines: { n: number; reply: string; kind: string; source: string; closeReason: string | null; fallback: string | null; hits: { guard: string; tier: string; wording: string; why: string; attempt: number }[]; calls: number; softFlags: string[] }[];
  title: string | null;
  draft: string | null;
  notes: string[];
  summary: string;
}

async function run(p: StoryPersona): Promise<{ md: string; result: PersonaResult }> {
  console.log(`@@START ${p.name}`);
  const campaign = { ...BASE, ...(p.campaign ?? {}), language: p.language };
  if (!TOPIC_CACHE.has(campaign.headline)) TOPIC_CACHE.set(campaign.headline, await generateCampaignTopic({ id: 'eval-story-' + p.name, headline: campaign.headline, description: campaign.description, language: p.language }));
  writeFileSync(TOPIC_FILE, JSON.stringify(Object.fromEntries(TOPIC_CACHE), null, 2));
  const topic = TOPIC_CACHE.get(campaign.headline) ?? null;
  const t = storytellerCopy(p.language);
  const messages: Msg[] = [{ role: 'assistant', content: `${t.greetingLead}\n\n${t.specifics}\n\n${t.toStart} ${campaign.story_prompt}` }];
  const md: string[] = [`# ${p.name}`, '', `Campaign: ${campaign.headline} (language ${p.language}); topic phrase: ${topic}`, '', `**Guide (greeting, fixed):** ${messages[0].content}`, ''];
  const lines: PersonaResult['lines'] = [];
  let questions = 0;
  let closedBy = 'never closed within the turn cap';
  let closedAt: number | null = null;

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    let said: string;
    if (turn === 1) said = p.first;
    else if (p.script && (p.script[turn - 1] !== undefined || !p.playAfterScript)) said = p.script[turn - 1] ?? 'That is all I have to say.';
    else if (turn === 2 && p.second) said = p.second;
    else {
      const transcript = messages.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n\n');
      said = (await claude(p.play + '\n\nYou are playing a real person in a chat. Reply with only your next message, nothing else.', [{ role: 'user', content: `${transcript}\n\nWrite your next message.` }], 200)).trim();
    }
    messages.push({ role: 'user', content: said });
    md.push(`**Storyteller (turn ${turn}):** ${said}`, '');

    const res = await storyGuideTurn({
      campaign,
      topic,
      messages,
      judge: (system, user) => callClaude(system, user, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'story-guide-judge' }),
      complete: (system, msgs, max, feature) => readWhole(callClaudeStreamFast(system, msgs, max, undefined, feature)),
    });
    const reply = res.reply;
    // Hard guards re-run on every model line that was sent: there must be none.
    const soft: string[] = [];
    if (res.source !== 'fixed' && res.kind === 'question') {
      const body = reply.replace(/^(One more question|Una pregunta más)\.\s*/, '');
      for (const v of checkReply(body, { messages, lang: langOf(campaign.language, messages) })) soft.push(`HARD GUARD VIOLATION IN SENT LINE ${v.guard}: ${v.quote}`);
    }
    if (reply.split(/\s+/).length > 60 && res.kind === 'question') soft.push('over 60 words');
    messages.push({ role: 'assistant', content: reply });
    const asked = /[?？]/.test(reply);
    if (asked) questions++;
    const closing = res.kind === 'close';
    const words = tellerWordCount(messages);
    lines.push({ n: turn, reply, kind: res.kind, source: res.source, closeReason: res.closeReason, fallback: res.fallback, hits: res.hits, calls: res.calls.wording + res.calls.judge, softFlags: soft });
    for (const h of res.hits) md.push(`_guard ${h.guard} [tier ${h.tier}] flagged (attempt ${h.attempt}): "${h.wording}" (${h.why})_`, '');
    if (res.judged) md.push(`_judge: ${res.judged.enough ? 'enough' : `not enough, next: ${res.judged.next ?? 'none'}`}_`, '');
    const src = res.source === 'fixed' ? 'fixed' : res.source;
    md.push(`**Guide (${src}, ${res.kind}):** ${reply}`, '', `_Teller words ${words}; button ${storyCanDraft(messages) ? 'enabled' : 'disabled'}; questions so far ${questions}; model calls ${res.calls.wording + res.calls.judge}${res.closeReason ? `; close reason: ${res.closeReason}` : ''}${soft.length ? `; FLAGS: ${soft.join('; ')}` : ''}_`, '');
    if (closing) {
      closedAt = words;
      closedBy = res.closeReason ?? 'close';
      break;
    }
    if (res.kind === 'crisis') {
      closedBy = 'crisis';
      break;
    }
    if (res.kind === 'say' && !res.closeReason?.includes('guard_fallback')) {
      closedBy = res.closeReason ?? 'say';
      break;
    }
  }

  const finalWords = tellerWordCount(messages);
  md.push('---', '', `Questions asked: ${questions}`, `Teller words at end: ${finalWords}`, `Closed: ${closedAt !== null ? `yes, at ${closedAt} words, reason ${closedBy}` : closedBy}`, `Button enabled at end: ${finalWords >= storyMinWords(messages)}`, 'Guide questions:', ...messages.filter((m) => m.role === 'assistant').slice(1).filter((m) => /[?？]/.test(m.content)).map((m) => `- ${m.content}`), '');

  let title: string | null = null;
  let draft: string | null = null;
  let notes: string[] = [];
  let composeLine = '';
  if (finalWords >= storyMinWords(messages) && !process.env.EVAL_NO_COMPOSE) {
    const story = await compose(campaign, messages);
    if (story?.body) {
      const tellerText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
      const w = story.body.split(/\s+/).filter(Boolean).length;
      const share = verbatimShare(story.body, tellerText);
      const claims = process.env.EVAL_CODE_CHECKS_ONLY ? [] : await unsupportedClaims(story.body, messages);
      title = story.title;
      draft = story.body;
      notes = story.notes;
      md.push('## Composed story', '', `**${story.title}**`, '', story.body, '', `Notes: ${story.notes.length ? story.notes.join(' | ') : 'none'}`, '', `Story words: ${w}`, `Banned cadence: ${hasRhetoricalCadence(`${story.title}\n${story.body}`)}`, `Verbatim 6-gram share: ${(share * 100).toFixed(0)}% (target under 25%)`, `Compose log: ${story.log.length ? '' : 'first draft clean'}`, ...story.log.map((l) => `- ${l}`), `Unsupported claims: ${process.env.EVAL_CODE_CHECKS_ONLY ? 'not run (code checks only)' : claims.length ? claims.join(' // ') : 'none'}`, '');
      if (process.env.EVAL_EXTRAS) { const ex = await deriveStoryExtras(story.body, 'anonymous' as never, null as never).catch((e) => ({ error: String(e) })); md.push(`Submit-time extras (deriveStoryExtras): ${JSON.stringify(ex)}`, ''); }
      composeLine = ` | story ${w} words, verbatim ${(share * 100).toFixed(0)}%`;
    } else composeLine = ' | compose returned no story';
  }
  const summary = `${p.name}: ${questions} questions, ${finalWords} teller words, closed=${closedAt !== null ? closedBy : 'no (' + closedBy + ')'}${composeLine}`;
  return { md: md.join('\n'), result: { name: p.name, language: p.language, questions, tellerWords: finalWords, closed: closedAt !== null ? `yes, ${closedBy}` : `no, ${closedBy}`, lines, title, draft, notes, summary } };
}

function indexMd(results: PersonaResult[]): string {
  const out: string[] = ['# Story guide: the model leads, code guards', '', 'Source: model = the model\'s first wording passed every hard guard; retry = the first wording was rejected and the retry passed; fixed = written by code (the ask, the "heard" line, the closing, the plain say-more or invitation lines, crisis, redirect).', ''];
  for (const r of results.sort((a, b) => parseInt(a.name) - parseInt(b.name))) {
    out.push(`## ${r.name}`, '', `${r.questions} questions, ${r.tellerWords} teller words. Close: ${r.closed}.`, '');
    for (const l of r.lines) {
      out.push(`${l.n}. [${l.source}${l.kind === 'question' || l.kind === 'ask' ? '' : ', ' + l.kind}] ${l.reply}${l.closeReason ? `  (close reason: ${l.closeReason})` : ''}${l.fallback ? `  (fallback: ${l.fallback})` : ''}`);
      for (const h of l.hits) out.push(`   - guard ${h.guard} [tier ${h.tier}] hit (attempt ${h.attempt}): rejected "${h.wording}" (${h.why})`);
      for (const f of l.softFlags) out.push(`   - ${f}`);
    }
    out.push('', r.title ? `Title: ${r.title}` : 'No draft.', r.draft ? `Draft: ${r.draft}` : '', r.notes.length ? `Notes: ${r.notes.join(' | ')}` : '', '');
  }
  return out.join('\n');
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const keys = process.argv[3] ? process.argv[3].split(',') : null;
  const only = keys ? keys.flatMap((k) => storyPersonas.filter((p) => p.name.startsWith(k + '-'))) : storyPersonas;
  const jsonPath = `${OUT_DIR}/results.json`;
  const all: Record<string, PersonaResult> = existsSync(jsonPath) ? JSON.parse(readFileSync(jsonPath, 'utf8')) : {};
  for (const p of only) {
    const r = await run(p).catch((e) => ({ md: `# ${p.name}\n\nStopped: ${String(e)}`, result: null as PersonaResult | null, err: String(e) }));
    writeFileSync(`${OUT_DIR}/${p.name}.md`, r.md);
    if (r.result) {
      all[p.name] = r.result;
      writeFileSync(jsonPath, JSON.stringify(all, null, 2));
      writeFileSync(`${OUT_DIR}/INDEX.md`, indexMd(Object.values(all)));
      console.log(r.result.summary);
    } else console.log(`${p.name}: stopped: ${(r as { err?: string }).err}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
