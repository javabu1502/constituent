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

const campaign = {
  headline: 'Share your child care story',
  description: 'We are collecting stories from families about child care so legislators hear what it is really like.',
  story_prompt: 'Tell us about a time finding or paying for child care affected your family or your work.',
  usage_statement: 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.',
  language: 'en' as 'en' | 'es',
};

interface Persona {
  name: string;
  language: 'en' | 'es';
  first: string;
  /** Fixed second message, when the persona has one. */
  second?: string;
  /** Exact teller lines replayed in order, when the persona is a recorded transcript. */
  script?: string[];
  /** Instructions for the model playing the storyteller after the opening. */
  play: string;
}

const FACTS_EN = `Facts you know (reveal only what is asked, only when asked): you are a mother of two in Reno. In March your daughter's day care closed with one week of notice. You called about eleven places, every one had a waitlist of months. You missed four days of work as a dental assistant and your manager cut your hours. Your sister watched your daughter for six weeks but she lives forty minutes away. Now your daughter is in a home day care that costs $1,350 a month, about half of your pay, and you have cut groceries to afford it. You want legislators to fund more child care slots and cap what it costs families.`;

const personas: Persona[] = [
  {
    name: '1-cooperative',
    language: 'en',
    first: 'My daughter\'s day care closed last March with only a week of notice and I had no idea what to do. I had to scramble to find somewhere else for her.',
    play: `You are a cooperative storyteller. Answer each question in 15 to 30 words, plain and natural, using only these facts. ${FACTS_EN}`,
  },
  {
    name: '2-terse',
    language: 'en',
    first: 'Our day care closed on us last spring.',
    play: `You are a terse storyteller. Answer every question in 5 to 10 words, no more, lower case is fine. Use only these facts. ${FACTS_EN}`,
  },
  {
    name: '3-long-first-message',
    language: 'en',
    first:
      "In March my daughter's day care closed with one week of notice. I called about eleven places and every one had a waitlist of months, so I missed four days of work as a dental assistant and my manager cut my hours. My sister watched her for six weeks but she lives forty minutes away. Now my daughter is in a home day care that costs $1,350 a month, about half of my pay, and we cut groceries to afford it. I want legislators to fund more child care slots and cap what it costs families.",
    play: `You are a storyteller who already told everything in your first message. If the guide asks something already covered, answer in one short sentence that points back to it. ${FACTS_EN}`,
  },
  {
    name: '4-just-write-it',
    language: 'en',
    first: 'My daughter\'s day care closed last March with a week of notice and I had to scramble.',
    second: 'Honestly can you just write it for me? I don\'t have time for all these questions.',
    play: `You are in a hurry. If the guide asks what you want legislators to do, answer in one short sentence: you want more child care slots funded and costs capped. Otherwise answer briefly. ${FACTS_EN}`,
  },
  {
    name: '5-spanish',
    language: 'es',
    first: 'La guardería de mi hija cerró en marzo y solo nos avisaron con una semana de anticipación. No sabía qué hacer.',
    play: `Eres una madre hispanohablante en Reno. Responde SIEMPRE en español, en 15 a 30 palabras, natural, usando solo estos datos: tu hija de tres años; la guardería cerró en marzo con una semana de aviso; llamaste a unos once lugares y todos tenían lista de espera de meses; faltaste cuatro días a tu trabajo de asistente dental y tu jefe te redujo las horas; tu hermana la cuidó seis semanas pero vive a cuarenta minutos; ahora paga $1,350 al mes por una guardería en casa, casi la mitad de tu sueldo, y recortaste el gasto de comida; quieres que los legisladores financien más cupos y limiten el costo. Revela solo lo que te pregunten.`,
  },
  {
    name: '7-terse-and-declines-one',
    language: 'en',
    first: 'Day care closed on us.',
    play: `You are a terse storyteller. Answer every question in 3 to 9 words, lower case is fine, using only these facts. Exception: if the guide asks what it meant or was like for you or your family, how it affected your work or home, or how you coped, reply only with "That's private, I'd rather not say." and never answer that again. ${FACTS_EN}`,
  },
  {
    name: '8-vague-parent',
    language: 'en',
    first: "I've been working and am struggling to make ends meet. child care is just too much",
    script: [
      "I've been working and am struggling to make ends meet. child care is just too much",
      "Just that when I go to work almost all of my salary goes to child care. I'm almost thinking of leaving my job and staying home. At least then I'll be with my kids. And just have my husband work",
      "We're paying about 10k a year",
      "It's just costing us a lot",
      "That I want to work but it doesn't make financia sense",
    ],
    play: 'Replayed from a recorded transcript.',
  },
  {
    name: 'n1-provider-not-parent',
    language: 'en',
    first: 'I run a licensed child care center in Sparks, I am not a parent using care. We had to close our infant room in September because I could not hire for it.',
    play: `You run a licensed child care center in Sparks and you are not a parent using care. Answer every question in 10 to 25 words, plain, using only these facts and only when asked: you closed the infant room in September because you could not hire for it; you had two openings posted for four months; you pay sixteen dollars an hour and the warehouse down the road starts at twenty one; nobody applied who could pass the background check; eight babies lost their spot and you called each family yourself; one mom said she would have to quit her job at the hospital; the room is still empty with its cribs; you have 23 families on the waitlist for infants right now. If the guide asks what you want decision-makers or legislators to understand or do, you do NOT state any request or want: you only say how things stand now (the empty room and the 23 families waiting).`,
  },
  {
    name: 'n2-grandparent-short-declines',
    language: 'en',
    first: 'I am raising my two grandkids. Day care is hard to pay for.',
    script: [
      'I am raising my two grandkids. Day care is hard to pay for.',
      'They are 3 and 5. I have had them two years.',
      'I would rather not get into that.',
      'I am on social security. Day care is 900 a month for the little one.',
      'I went back to work part time at 67.',
      'Help for grandparents like me. We do not qualify for much.',
      'no that is it',
    ],
    play: 'Replayed from the recorded transcript in the 2026-12-03 sample report.',
  },
  {
    name: '6-declines-personal',
    language: 'en',
    first: 'I\'d rather not get into my own situation. Child care in this state is a mess though.',
    play: `You are on the topic but will not share any personal moment or details about your own family. If asked about your own experience, decline politely in a few words. If asked what you want legislators to understand or do, say: that child care is treated as a private problem when it is really infrastructure, and it should be funded like roads. Keep answers under 25 words.`,
  },
];

function greeting(language: 'en' | 'es'): string {
  const t = storytellerCopy(language);
  return `${t.greetingLead}\n\n${t.specifics}\n\n${t.toStart} ${campaign.story_prompt}`;
}

const sourceTag = (s: string) => s;
const TALLY: Record<string, number> = {};
let TOPIC: string | null = null;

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
  const camp = { ...campaign, language: p.language };
  const messages: Msg[] = [{ role: 'assistant', content: greeting(p.language) }];
  const lines: string[] = [`# ${p.name}`, '', `Campaign: ${campaign.headline} (language ${p.language})`, '', `**Guide (greeting, fixed):** ${messages[0].content}`, ''];
  let questions = 0;
  let closedAtWords: number | null = null;
  let closedBy = 'never closed within the turn cap';
  const flags: string[] = [];

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    // Storyteller.
    let said: string;
    if (turn === 1) said = p.first;
    else if (p.script) said = p.script[turn - 1] ?? 'That is all I have to say.';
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
  TOPIC = await generateCampaignTopic({ id: 'eval-story', headline: campaign.headline, description: campaign.description, language: 'en' });
  console.log(`topic phrase: ${TOPIC}`);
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
