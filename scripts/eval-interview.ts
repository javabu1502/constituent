/**
 * Does the guided interview actually behave the way its prompt says?
 *
 * The interview asks one question at a time, in replies under 60 words, and
 * at most two follow-up questions after the person's first message. Then it
 * hands off, with no prose summary. On 2026-12-02 a real session ran seven
 * exchanges before it drafted, which is what prompted this (Jared: "the
 * questions were a little too much when we went back and forth"). Nothing
 * measured that, so nothing noticed.
 *
 * This runs scripted people through production's own pieces against the real
 * model: the greeting the page shows, the server's turn plan (prompt and
 * forced hand-off), and the parser the page uses. A persona model plays the
 * constituent, so the conversation is a conversation and not a fixed script.
 *
 * Usage:
 *   npx tsx scripts/eval-interview.ts            # every persona
 *   npx tsx scripts/eval-interview.ts loans      # one, by id substring
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local if not already set).
 * Read-only: it calls the model and writes nothing to the database.
 */

import * as fs from 'fs';
import { INTERVIEW_GREETING, INTERVIEW_MAX_FOLLOW_UPS, planInterviewReply } from '../src/lib/interview-system-prompt';
import { tryParseInterviewResult, interviewDisplayText, type InterviewResult } from '../src/lib/interview-handoff';
import { chooseRecipientLevels, type GovLevel } from '../src/lib/issue-jurisdiction';

function apiKey(): string {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  const m = fs.readFileSync('.env.local', 'utf8').match(/^ANTHROPIC_API_KEY=["']?([^"'\n]+)/m);
  if (!m?.[1]) throw new Error('ANTHROPIC_API_KEY not set and not in .env.local');
  return m[1].trim();
}

// The interview runs on the fast model (src/lib/claude-stream.ts).
const INTERVIEW_MODEL = 'claude-haiku-4-5-20251001';
// The persona is played by a stronger model so it stays in character.
const PERSONA_MODEL = 'claude-sonnet-5';

type Msg = { role: 'user' | 'assistant'; content: string };

async function complete(model: string, system: string, messages: Msg[], maxTokens = 800, prefill?: string): Promise<string> {
  // Same as callClaudeStreamFast: the prefill is the start of the model's own
  // turn, and the reply the caller sees begins with it.
  if (prefill) {
    const rest = await complete(model, system, [...messages, { role: 'assistant', content: prefill.trimEnd() }], maxTokens);
    return prefill.trimEnd() + rest;
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey(),
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
  });
  if (!res.ok) throw new Error(`${model} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = (await res.json()) as { content: Array<{ type: string; text?: string }> };
  return json.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

interface Persona {
  id: string;
  /** What the person opens with. */
  opener: string;
  /** Who they are, for the persona model. */
  brief: string;
  /** The level the finished ask should route to. */
  expectLevel: GovLevel[];
}

const PERSONAS: Persona[] = [
  {
    id: 'loans',
    opener: 'I want to do something about student loans',
    brief:
      'You are a working professional in Reno, Nevada with a good income who still works side jobs because of student loan payments. You want full forgiveness for all borrowers. You are willing to share that you cannot afford a second car, but you are a little impatient and give short answers.',
    expectLevel: ['federal'],
  },
  {
    id: 'potholes',
    opener: 'the roads in my neighborhood are falling apart',
    brief:
      'You live in Reno and the street you live on has deep potholes that have damaged your car. You want the city to repave it. You answer briefly and concretely.',
    expectLevel: ['local'],
  },
  {
    id: 'medicaid',
    opener: 'I am worried about Medicaid cuts',
    brief:
      'You care for an adult child with a disability who relies on Medicaid in Nevada. You want the cuts stopped. You are willing to share a little but you do not want to go into medical detail.',
    expectLevel: ['federal', 'state'],
  },
  {
    id: 'vague',
    opener: 'everything is just too expensive right now',
    brief:
      'You are frustrated about cost of living generally and have not decided on a specific issue. If pressed for one concrete thing, you land on rent going up every year. You give vague answers at first.',
    expectLevel: ['federal', 'state', 'local'],
  },
];

const MAX_TURNS = 8;

function words(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** A reply that asks two things at once. The prompt forbids it outright. */
function stackedQuestions(s: string): boolean {
  return (interviewDisplayText(s).match(/[?？]/g) ?? []).length > 1;
}

async function runPersona(p: Persona) {
  const personaSystem = `${p.brief}

You are talking to a civic assistant that is helping you write to an elected official. Reply as this person would: short, natural, one or two sentences. Never break character, never mention being an AI, never write JSON. If the assistant asks whether a summary looks right, say yes.`;

  // Production's conversation: the page's greeting first, then the person.
  const convo: Msg[] = [
    { role: 'assistant', content: INTERVIEW_GREETING },
    { role: 'user', content: p.opener },
  ];
  let assistantTurns = 0;
  let questions = 0;
  let handoff: InterviewResult | null = null;
  let proseWithHandoff = false;
  const lengths: number[] = [];
  const stacked: number[] = [];

  while (assistantTurns < MAX_TURNS && !handoff) {
    // What the route does: count the person's turns, build the prompt for
    // this reply, and force the hand-off once the questions are spent.
    const plan = planInterviewReply(convo);
    const reply = await complete(INTERVIEW_MODEL, plan.systemPrompt, convo, 600, plan.prefill);
    assistantTurns++;
    convo.push({ role: 'assistant', content: reply });

    // Only what the production parser accepts counts as a hand-off.
    handoff = tryParseInterviewResult(reply);
    const visible = interviewDisplayText(reply);
    if (handoff) {
      // The hand-off reply is not a question. Anything visible beside it is
      // the prose summary the prompt forbids.
      if (visible) proseWithHandoff = true;
      break;
    }

    questions++;
    lengths.push(words(visible));
    if (stackedQuestions(reply)) stacked.push(assistantTurns);

    const personaReply = await complete(
      PERSONA_MODEL,
      personaSystem,
      // The persona sees what the page shows, with roles swapped.
      convo.slice(1).map((m2) => ({ role: m2.role === 'user' ? 'assistant' : 'user', content: m2.role === 'assistant' ? interviewDisplayText(m2.content) || '(no reply)' : m2.content } as Msg)),
      300,
    );
    convo.push({ role: 'user', content: personaReply });
  }

  let routed: GovLevel[] | null = null;
  if (handoff) {
    routed = chooseRecipientLevels({
      issue: handoff.issue,
      issueCategory: handoff.issueCategory,
      ask: handoff.ask,
      personalWhy: handoff.personalWhy,
    });
  }

  // The platform routes from the ask through the rules. The interview no
  // longer names a level, so the rules' answer is the routing decision.
  return { persona: p, assistantTurns, questions, handoff, routed, proseWithHandoff, lengths, stacked, convo };
}

(async () => {
  const filter = process.argv[2];
  const chosen = filter ? PERSONAS.filter((p) => p.id.includes(filter)) : PERSONAS;
  if (chosen.length === 0) throw new Error(`no persona matching "${filter}"`);

  console.log(`interview eval — ${INTERVIEW_MODEL}, persona ${PERSONA_MODEL}\n`);
  const rows: string[] = [];
  let problems = 0;

  for (const p of chosen) {
    process.stdout.write(`  ${p.id} ... `);
    try {
      const r = await runPersona(p);
      const maxWords = r.lengths.length ? Math.max(...r.lengths) : 0;
      const overLong = r.lengths.filter((n) => n > 60).length;
      const levelOk =
        r.routed !== null && r.routed.length > 0 && r.routed.every((l) => p.expectLevel.includes(l));

      const flags: string[] = [];
      if (r.questions > INTERVIEW_MAX_FOLLOW_UPS) flags.push(`${r.questions} questions (limit ${INTERVIEW_MAX_FOLLOW_UPS})`);
      if (!r.handoff) flags.push('never produced a hand-off the page can read');
      if (r.proseWithHandoff) flags.push('prose alongside the hand-off (the card is the only confirmation)');
      if (r.handoff && !levelOk) flags.push(`rules route to ${JSON.stringify(r.routed)}, expected within ${JSON.stringify(p.expectLevel)}`);
      if (overLong > 0) flags.push(`${overLong} replies over 60 words (max ${maxWords})`);
      if (r.stacked.length > 0) flags.push(`stacked questions on turn ${r.stacked.join(', ')}`);

      if (flags.length) problems++;
      console.log(flags.length ? 'FLAGGED' : 'ok');
      rows.push(
        `  ${p.id.padEnd(10)} questions=${String(r.questions).padEnd(3)} rules=${JSON.stringify(r.routed ?? null).padEnd(26)} ${flags.length ? 'FLAGS: ' + flags.join('; ') : 'ok'}`,
      );
    } catch (e) {
      problems++;
      console.log('ERROR');
      rows.push(`  ${p.id.padEnd(10)} ERROR ${(e as Error).message}`);
    }
  }

  console.log('\nresults');
  for (const r of rows) console.log(r);
  console.log(
    `\n${chosen.length - problems}/${chosen.length} clean. Target: one question at a time, under 60 words, at most ${INTERVIEW_MAX_FOLLOW_UPS} questions, hand-off with no prose.`,
  );
  process.exitCode = problems > 0 ? 1 : 0;
})();
