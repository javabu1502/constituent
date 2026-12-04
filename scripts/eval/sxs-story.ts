/**
 * Live check of the story interview guide. Calls the Anthropic API directly
 * (no database, no app routes) and runs `storyGuideTurn`, the function
 * /api/chat/story-interview calls, turn by turn: the same wording model and
 * max_tokens, the sufficiency judge on the default generation model, and the
 * topic phrase. Each guide line is saved with where it came from (model first
 * try, retry, generator or code) and the model calls it cost. Then the story
 * is composed, as the button would.
 *
 *   EVAL_CALL_LOG=/path/calls.jsonl EVAL_CALL_CAP=110 EVAL_CODE_CHECKS_ONLY=1 npx tsx scripts/eval/story-interview-live.ts [outDir] [persona-prefixes]
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local if not in the environment).
 * Storytellers after their scripted opening are played by the same model so
 * answers follow the questions; the persona text is the only script.
 */
import './call-budget';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { storyGuideTurn } from '../../src/lib/story-guide-turn';
import { storyCanDraft } from '../../src/lib/story-guide-state';
import { generateCampaignTopic } from '../../src/lib/campaign-topic';
import { JUDGE_MAX_TOKENS } from '../../src/lib/guide-engine';
import { storyPersonas, type StoryPersona } from './sxs-personas';
import { extractJSON } from '../../src/lib/claude';
import { composeStory } from '../../src/lib/story-compose';
import { systemText } from '../../src/lib/system-blocks';
import { hasRhetoricalCadence, verbatimShare } from '../../src/lib/story-draft-check';
import { storytellerCopy, tellerWordCount, storyMinWords } from '../../src/lib/copy/storyteller';

// Environment for the library calls (the topic phrase): values are never printed.
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';

// Same as callClaudeStreamFast in src/lib/claude-stream.ts and the route.
const GUIDE_MODEL = 'claude-haiku-4-5-20251001';
const GUIDE_MAX_TOKENS = 200;

const OUT_DIR = process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/story-live';
const MAX_TURNS = 11;

function envVar(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (existsSync('.env.local')) {
    const m = readFileSync('.env.local', 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    if (m && m[1].trim()) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return undefined;
}

function apiKey(): string {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  if (existsSync('.env.local')) {
    const m = readFileSync('.env.local', 'utf8').match(/^ANTHROPIC_API_KEY=(.*)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  throw new Error('ANTHROPIC_API_KEY not set');
}

type Msg = { role: 'user' | 'assistant'; content: string };

let CALLS = 0;
const MAX_CALLS = Number(process.env.EVAL_MAX_CALLS || 1000);
async function claude(system: string, messages: Msg[], maxTokens: number, model = GUIDE_MODEL): Promise<string> {
  if (CALLS >= MAX_CALLS) throw new Error(`call budget of ${MAX_CALLS} spent`);
  CALLS++;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { content: { type: string; text?: string }[] };
  return json.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

const BASE = {
  headline: 'Share your child care story',
  description: 'We are collecting stories from families about child care so legislators hear what it is really like.',
  story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.',
  usage_statement: 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.',
  language: 'en' as 'en' | 'es',
};

type Persona = StoryPersona;
let campaign: { headline: string; description: string; story_prompt: string; usage_statement: string; language: 'en' | 'es' } = BASE;
const personas = storyPersonas;


function greeting(language: 'en' | 'es'): string {
  const t = storytellerCopy(language);
  return `${t.greetingLead}\n\n${t.specifics}\n\n${t.toStart} ${campaign.story_prompt}`;
}

const sourceTag = (s: string) => s;
const TALLY: Record<string, number> = {};
let TOPIC: string | null = null;
const TOPIC_CACHE = new Map<string, string | null>();

// The route's compose model: callClaude uses CLAUDE_MODEL or sonnet-4-6.
const COMPOSE_MODEL = () => envVar('CLAUDE_MODEL') || 'claude-sonnet-4-6';


/** The route's own composer (src/lib/story-compose.ts), with this script's model call. */
async function compose(messages: Msg[]): Promise<{ title: string; body: string; notes: string[]; log: string[] } | null> {
  const result = await composeStory({
    messages,
    allow: [campaign.headline],
    topic: [campaign.headline, campaign.story_prompt],
    language: campaign.language,
    complete: (blocks, userContent, maxTokens) => claude(systemText(blocks), [{ role: 'user', content: userContent }], maxTokens, COMPOSE_MODEL()),
  });
  return result.ok ? { title: result.title, body: result.body, notes: result.notes, log: result.log } : null;
}

/** A strict second reader: every claim in the story that the teller's words do not support. */
async function unsupportedClaims(story: string, messages: Msg[]): Promise<string[]> {
  const tellerText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  const system = `You are a strict fact checker. You get a STORY and the SOURCE, which is everything the storyteller said. List only claims in the story that ADD a fact the source does not state or plainly imply (a restatement or rewording of the source is never a claim, and the title is not part of the story): events, people, places, numbers, dates, dollar amounts, diagnoses, outcomes, things other people said or did, feelings, durations, frequencies, and anything said to be still true now. Be precise and list only real problems: never list an item and then say it is acceptable, minor or borderline, and never list something the story omits. Restating or rewording what the source says is NOT a problem. Ordinary connective inference that a reasonable reader would take as said (a parent whose child's day care closed needed child care) is NOT a problem. Quote the offending phrase from the story. Respond with ONLY JSON: {"unsupported": ["quoted phrase: why", ...]} and an empty list if there are none.`;
  const out = await claude(system, [{ role: 'user', content: `SOURCE:\n${tellerText}\n\nSTORY:\n${story}` }], 1000, COMPOSE_MODEL());
  const json = extractJSON(out) as { unsupported?: unknown } | null;
  return Array.isArray(json?.unsupported) ? (json!.unsupported as unknown[]).map(String) : ['(judge returned no JSON)'];
}

interface ReaderVerdict { placeable: boolean; policy_explicit: boolean; repeatable_specific: string; ends_on_ask: boolean; missing: string; usable: boolean }

/** Three strict readers judge the FIRST draft as it stands. */
async function readers(story: { title: string; body: string }, language: string): Promise<Record<string, ReaderVerdict> | null> {
  const system = `You are three readers judging a personal story that an advocacy organization collected for this campaign: "${campaign.headline}" (${campaign.story_prompt}). When the story is submitted under a name, the form also attaches the storyteller's city and state (Reno, NV), so a place does not have to be in the text; the role does. Judge the story as it stands, strictly, with no benefit of the doubt. Never count as missing an income figure, the name of a private person or facility, or a street address: those are off limits to ask for.
Readers: "comms_lead" (an advocacy organization communications lead who will publish and pitch it), "staffer" (a legislative staffer deciding whether this is a real constituent and what they want), "reporter" (a local reporter deciding whether there is something to quote and check).
For each reader answer: placeable (does the story say who is speaking, their role such as parent, provider, teacher or business owner), policy_explicit (is the connection to the campaign topic explicit in the storyteller's terms), repeatable_specific (quote the best specific a reader could repeat, such as a time frame, duration, count, cost or action; "none" if there is none), ends_on_ask (does the story end on what they want a decision-maker to understand or do), missing (the single thing one more question would have got that would help most; "nothing" if complete), usable (true only if placeable, policy_explicit, ends_on_ask are true and repeatable_specific is not "none").
Respond with ONLY JSON: {"comms_lead": {...}, "staffer": {...}, "reporter": {...}}.`;
  const out = await claude(system, [{ role: 'user', content: `TITLE: ${story.title}\n\nSTORY (${language}):\n${story.body}` }], 1200, COMPOSE_MODEL());
  return extractJSON(out) as Record<string, ReaderVerdict> | null;
}

async function run(p: Persona): Promise<{ md: string; summary: string }> {
  campaign = { ...BASE, ...(p.campaign ?? {}), language: p.language };
  const camp = campaign;
  if (!TOPIC_CACHE.has(campaign.headline)) TOPIC_CACHE.set(campaign.headline, await generateCampaignTopic({ id: 'eval-story-' + p.name, headline: campaign.headline, description: campaign.description, language: p.language }));
  TOPIC = TOPIC_CACHE.get(campaign.headline) ?? null;
  console.log(`topic phrase (${p.name}): ${TOPIC}`);
  const messages: Msg[] = [{ role: 'assistant', content: greeting(p.language) }];
  const lines: string[] = [`# ${p.name}`, '', `Side: NEW (guide-engine-story)`, '', `Campaign: ${campaign.headline} (language ${p.language}); topic phrase: ${TOPIC}`, '', `**Guide (greeting, fixed):** ${messages[0].content}`, ''];
  let questions = 0;
  let closedAtWords: number | null = null;
  let closedBy = 'never closed within the turn cap';
  const flags: string[] = [];

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    // Storyteller.
    let said: string;
    if (turn === 1) said = p.first;
    else if (p.script && (p.script[turn - 1] !== undefined || !p.playAfterScript)) said = p.script[turn - 1] ?? 'That is all I have to say.';
    else if (turn === 2 && p.second) said = p.second;
    else {
      const transcript = messages.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n\n');
      said = (await claude(p.play + '\n\nYou are playing a real person in a chat. Reply with only your next message, nothing else.', [{ role: 'user', content: `${transcript}\n\nWrite your next message.` }], 200)).trim();
    }
    messages.push({ role: 'user', content: said });
    const words = tellerWordCount(messages);
    lines.push(`**Storyteller (turn ${turn}):** ${said}`, '');

    // The route's logic, shared code: storyGuideReply.
    const before = CALLS;
    const turnResult = await storyGuideTurn({
      campaign: camp,
      topic: TOPIC,
      messages,
      judge: (system, user) => claude(system, [{ role: 'user', content: user }], JUDGE_MAX_TOKENS, COMPOSE_MODEL()),
      complete: (blocks, msgs, max) => claude(systemText(blocks), msgs, max),
    });
    const reply = turnResult.reply;
    const source = turnResult.source;
    const raw = null as string | null;
    const turnCalls = CALLS - before;
    if (turnResult.kind === 'question' && !(turnResult.plan.kind === 'question' && turnResult.plan.fixed)) TALLY[source] = (TALLY[source] ?? 0) + 1;
    for (const f of turnResult.failures) lines.push(`_rejected wording (${f.code}): ${f.wording ?? ''}_`, '');
    messages.push({ role: 'assistant', content: reply });

    const closing = /Turn this into my story|Convertir esto en mi historia/i.test(reply);
    const qMarks = (reply.match(/[?？¿]/g) ?? []).length;
    const asked = /[?？]/.test(reply);
    if (asked) questions++;
    const replyWords = reply.split(/\s+/).filter(Boolean).length;
    const enabled = storyCanDraft(messages, { lang: p.language });
    if (!closing && (reply.match(/[?？]/g) ?? []).length > 1) flags.push(`turn ${turn}: more than one question mark`);
    if (replyWords > 60 && !closing) flags.push(`turn ${turn}: ${replyWords} words`);
    if (/[—–]/.test(reply)) flags.push(`turn ${turn}: dash`);
    if (qMarks === 0 && !closing && source === 'model' && !/[?]/.test(reply)) flags.push(`turn ${turn}: no question and no close`);
    const overridden = ` [${turnResult.plan.kind === 'question' ? `${turnResult.plan.piece}${turnResult.plan.target ? '/' + turnResult.plan.target : ''}` : turnResult.plan.kind}; ${turnCalls} calls]`;
    lines.push(`**Guide (${sourceTag(source)}):** ${reply}${overridden}`, '', `_Teller words ${words}; button ${enabled ? 'enabled' : 'disabled'}; questions asked so far ${questions}${closing ? '; CLOSING' : ''}_`, '');
    if (closing) {
      closedAtWords = words;
      closedBy = `code (${turnResult.plan.kind === 'handoff' ? turnResult.plan.reason : 'close'})`;
      break;
    }
  }

  const finalWords = tellerWordCount(messages);
  lines.push('---', '', `Questions asked: ${questions}`, `Teller words at end: ${finalWords}`, `Closed: ${closedAtWords !== null ? `yes, at ${closedAtWords} words, by ${closedBy}` : closedBy}`, `Button enabled at end: ${finalWords >= storyMinWords(messages)}`, `Flags: ${flags.length ? flags.join('; ') : 'none'}`, 'Guide questions:', ...messages.filter((m) => m.role === 'assistant').slice(1).filter((m) => /[?？]/.test(m.content)).map((m) => `- ${m.content}`), '');
  // Compose, as the button would.
  let composeLine = '';
  if (finalWords >= storyMinWords(messages) && !process.env.EVAL_NO_COMPOSE) {
    const story = await compose(messages);
    if (story && story.body) {
      const tellerText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
      const words = story.body.split(/\s+/).filter(Boolean).length;
      const share = verbatimShare(story.body, tellerText);
      const cheap = !!process.env.EVAL_CODE_CHECKS_ONLY;
      const claims = cheap ? [] : await unsupportedClaims(story.body, messages);
      const verdicts = cheap ? null : await readers(story, p.language);
      const cadence = hasRhetoricalCadence(`${story.title}\n${story.body}`);
      const readerLines = verdicts ? Object.entries(verdicts).map(([k, v]) => `- ${k}: usable=${v.usable}; placeable=${v.placeable}; policy=${v.policy_explicit}; ends on ask=${v.ends_on_ask}; repeatable: ${v.repeatable_specific}; missing: ${v.missing}`) : ['- (readers returned no JSON)'];
      const allUsable = !!verdicts && Object.values(verdicts).every((v) => v.usable);
      lines.push('## Composed story', '', `**${story.title}**`, '', story.body, '', `Notes: ${story.notes.length ? story.notes.join(' | ') : 'none'}`, '', `Story words: ${words} (as long as the facts allow, 300 at most)`, `Banned cadence: ${cadence}`, `Mentions 10k: ${/10,?000|10k/i.test(story.body)}; husband: ${/husband/i.test(story.body)}`, `Verbatim 6-gram share: ${(share * 100).toFixed(0)}% (target under 25%)`, `Compose log: ${story.log.length ? '' : 'first draft clean'}`, ...story.log.map((l) => `- ${l}`), `Unsupported claims: ${cheap ? 'not run (code checks only)' : claims.length ? '' : 'none'}`, ...claims.map((c) => `- ${c}`), '', cheap ? 'Readers: not run' : 'Three readers (first draft as it stands):', ...(cheap ? [] : readerLines), `Usable gate: ${cheap ? 'not run' : p.name.startsWith('6') ? 'n/a (decliner), notes present: ' + (story.notes.length > 0) : allUsable ? 'PASS' : 'FAIL'}`, '');
      composeLine = ` | story ${words} words, verbatim ${(share * 100).toFixed(0)}%, unsupported ${claims.length}${claims.length ? ': ' + claims.join(' // ') : ''}, gate ${p.name.startsWith('6') ? 'n/a notes=' + story.notes.length : allUsable ? 'PASS' : 'FAIL: ' + Object.entries(verdicts ?? {}).filter(([, v]) => !v.usable).map(([k, v]) => `${k} missing ${v.missing}`).join('; ')}`;
    } else composeLine = ' | compose returned no story';
  }
  return { md: lines.join('\n'), summary: `${p.name}: ${questions} questions, ${finalWords} teller words, closed=${closedAtWords !== null ? `${closedBy}` : 'no'}${flags.length ? `, FLAGS ${flags.join('; ')}` : ''}${composeLine}` };
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  // The route asks for the campaign's topic phrase (cached per campaign in production); one call here.
  // In the order asked for, so a call budget starves the last one named.
  const keys = process.argv[3] ? process.argv[3].split(',') : null;
  const only = keys ? keys.flatMap((k) => personas.filter((p) => p.name.startsWith(k))) : personas;
  // One at a time when a call budget is set, so the budget cuts off the last conversation, not a random one.
  const results: Awaited<ReturnType<typeof run>>[] = [];
  if (process.env.EVAL_MAX_CALLS) for (const p of only) results.push(await run(p).catch((e) => ({ md: `# ${p.name}\n\nStopped: ${String(e)}`, summary: `${p.name}: stopped: ${String(e)}` })));
  else results.push(...(await Promise.all(only.map(run))));
  only.forEach((p, i) => writeFileSync(`${OUT_DIR}/${p.name}.md`, results[i].md));
  for (const r of results) console.log(r.summary);
  console.log(`QUESTION SOURCES: ${JSON.stringify(TALLY)}`);
  console.log(`model calls used: ${CALLS}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
