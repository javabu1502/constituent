/**
 * Live check of the story interview guide. Calls the Anthropic API directly
 * (no database, no app routes) and reproduces /api/chat/story-interview turn
 * by turn: the server's budget reply, the per-turn prompt, the same model and
 * max_tokens, and the checked reply. Six storytellers play against it and each
 * transcript is saved as markdown.
 *
 *   npx tsx scripts/eval/story-interview-live.ts [outDir]
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local if not in the environment).
 * Storytellers after their scripted opening are played by the same model so
 * answers follow the questions; the persona text is the only script.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { buildStoryInterviewPrompt, storyGuideServerReply, storyGuideCheckedReply, storyGuideClosedTooEarly, STORY_RETRY_DIRECTIVE, STORY_GUIDE_MAX_QUESTIONS } from '../../src/lib/story-interview-prompt';
import { deDash } from '../../src/lib/claude';
import { storytellerCopy, tellerWordCount, storyMinWords } from '../../src/lib/copy/storyteller';

// Same as callClaudeStreamFast in src/lib/claude-stream.ts and the route.
const GUIDE_MODEL = 'claude-haiku-4-5-20251001';
const GUIDE_MAX_TOKENS = 300;

const OUT_DIR = process.argv[2] ?? '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/story-live';
const MAX_TURNS = STORY_GUIDE_MAX_QUESTIONS + 3;

function apiKey(): string {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  if (existsSync('.env.local')) {
    const m = readFileSync('.env.local', 'utf8').match(/^ANTHROPIC_API_KEY=(.*)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  throw new Error('ANTHROPIC_API_KEY not set');
}

type Msg = { role: 'user' | 'assistant'; content: string };

async function claude(system: string, messages: Msg[], maxTokens: number): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: GUIDE_MODEL, max_tokens: maxTokens, system, messages }),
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
    name: '6-declines-personal',
    language: 'en',
    first: 'I\'d rather not get into my own situation. Child care in this state is a mess though.',
    play: `You are on the topic but will not share any personal moment or details about your own family. If asked about your own experience, decline politely in a few words. If asked what you want legislators to understand or do, say: that child care is treated as a private problem when it is really infrastructure, and it should be funded like roads. Keep answers under 25 words.`,
  },
];

function greeting(language: 'en' | 'es'): string {
  const t = storytellerCopy(language);
  return `${t.greetingLead}\n\n${t.toStart} ${campaign.story_prompt}`;
}

const sourceTag = (s: 'model' | 'server') => (s === 'server' ? 'server' : 'model');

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
    else if (turn === 2 && p.second) said = p.second;
    else {
      const transcript = messages.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n\n');
      said = (await claude(p.play + '\n\nYou are playing a real person in a chat. Reply with only your next message, nothing else.', [{ role: 'user', content: `${transcript}\n\nWrite your next message.` }], 200)).trim();
    }
    messages.push({ role: 'user', content: said });
    const words = tellerWordCount(messages);
    lines.push(`**Storyteller (turn ${turn}):** ${said}`, '');

    // The route's logic.
    let reply: string;
    let source: 'model' | 'server';
    let raw: string | null = null;
    const fixed = storyGuideServerReply(camp, messages);
    if (fixed) {
      reply = fixed;
      source = 'server';
    } else {
      const userTurns = messages.filter((m) => m.role === 'user').length;
      const system = buildStoryInterviewPrompt(camp, userTurns, words, messages);
      raw = (await claude(system, messages, GUIDE_MAX_TOKENS)).trim();
      raw = deDash(raw);
      reply = raw;
      if (storyGuideClosedTooEarly(raw, messages)) {
        // Same retry the route makes.
        reply = storyGuideCheckedReply(deDash((await claude(system + STORY_RETRY_DIRECTIVE, messages, GUIDE_MAX_TOKENS)).trim()), messages);
      }
      source = 'model';
    }
    messages.push({ role: 'assistant', content: reply });

    const closing = /Turn this into my story|Convertir esto en mi historia/i.test(reply);
    const qMarks = (reply.match(/[?？¿]/g) ?? []).length;
    const asked = /[?？]/.test(reply);
    if (asked) questions++;
    const replyWords = reply.split(/\s+/).filter(Boolean).length;
    const enabled = words >= storyMinWords(messages);
    if (!closing && (reply.match(/[?？]/g) ?? []).length > 1) flags.push(`turn ${turn}: more than one question mark`);
    if (replyWords > 60 && !closing) flags.push(`turn ${turn}: ${replyWords} words`);
    if (/[—–]/.test(reply)) flags.push(`turn ${turn}: dash`);
    if (qMarks === 0 && !closing && source === 'model' && !/[?]/.test(reply)) flags.push(`turn ${turn}: no question and no close`);
    const overridden = raw !== null && raw !== reply ? ` (model said: "${raw}")` : '';
    lines.push(`**Guide (${sourceTag(source)}):** ${reply}${overridden}`, '', `_Teller words ${words}; button ${enabled ? 'enabled' : 'disabled'}; questions asked so far ${questions}${closing ? '; CLOSING' : ''}_`, '');
    if (closing) {
      closedAtWords = words;
      closedBy = source === 'server' ? 'server (budget spent)' : 'model';
      break;
    }
  }

  const finalWords = tellerWordCount(messages);
  lines.push('---', '', `Questions asked: ${questions}`, `Teller words at end: ${finalWords}`, `Closed: ${closedAtWords !== null ? `yes, at ${closedAtWords} words, by ${closedBy}` : closedBy}`, `Button enabled at end: ${finalWords >= storyMinWords(messages)}`, `Flags: ${flags.length ? flags.join('; ') : 'none'}`, '');
  return { md: lines.join('\n'), summary: `${p.name}: ${questions} questions, ${finalWords} teller words, closed=${closedAtWords !== null ? `${closedBy}` : 'no'}${flags.length ? `, FLAGS ${flags.join('; ')}` : ''}` };
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const results = await Promise.all(personas.map(run));
  personas.forEach((p, i) => writeFileSync(`${OUT_DIR}/${p.name}.md`, results[i].md));
  for (const r of results) console.log(r.summary);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
