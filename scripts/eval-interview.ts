/**
 * Does the guided interview actually behave the way its prompt says?
 *
 * INTERVIEW_SYSTEM_PROMPT asks for one question at a time, replies under 60
 * to 80 words, and "three or four exchanges before the summary". On
 * 2026-12-02 a real session ran seven exchanges before it drafted, which is
 * what prompted this (Jared: "the questions were a little too much when we
 * went back and forth"). Nothing measured that, so nothing noticed.
 *
 * This runs scripted people through the real prompt against the real model
 * and reports what happened. A persona model plays the constituent, so the
 * conversation is a conversation and not a fixed script.
 *
 * Usage:
 *   npx tsx scripts/eval-interview.ts            # every persona
 *   npx tsx scripts/eval-interview.ts loans      # one, by id substring
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local if not already set).
 * Read-only: it calls the model and writes nothing to the database.
 */

import * as fs from 'fs';
import { INTERVIEW_SYSTEM_PROMPT } from '../src/lib/interview-system-prompt';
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

async function complete(model: string, system: string, messages: Msg[], maxTokens = 800): Promise<string> {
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

const MAX_TURNS = 12;
const HANDOFF = /```json\s*([\s\S]*?)```|(\{[\s\S]*"ready"\s*:\s*true[\s\S]*\})/;

function words(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** A reply that asks two things at once. The prompt forbids it outright. */
function stackedQuestions(s: string): boolean {
  const body = s.replace(/```[\s\S]*?```/g, '');
  return (body.match(/\?/g) ?? []).length > 1;
}

async function runPersona(p: Persona) {
  const personaSystem = `${p.brief}

You are talking to a civic assistant that is helping you write to an elected official. Reply as this person would: short, natural, one or two sentences. Never break character, never mention being an AI, never write JSON. If the assistant proposes a summary and asks if it looks right, say yes.`;

  const convo: Msg[] = [{ role: 'user', content: p.opener }];
  let assistantTurns = 0;
  let handoff: Record<string, unknown> | null = null;
  const lengths: number[] = [];
  const stacked: number[] = [];

  while (assistantTurns < MAX_TURNS && !handoff) {
    const reply = await complete(INTERVIEW_MODEL, INTERVIEW_SYSTEM_PROMPT, convo);
    assistantTurns++;
    convo.push({ role: 'assistant', content: reply });

    const m = reply.match(HANDOFF);
    if (m) {
      try {
        handoff = JSON.parse((m[1] ?? m[2] ?? '').trim());
        break;
      } catch {
        /* not the handoff after all; keep going */
      }
    }

    lengths.push(words(reply));
    if (stackedQuestions(reply)) stacked.push(assistantTurns);

    const personaReply = await complete(
      PERSONA_MODEL,
      personaSystem,
      convo.map((m2) => ({ role: m2.role === 'user' ? 'assistant' : 'user', content: m2.content } as Msg)),
      300,
    );
    convo.push({ role: 'user', content: personaReply });
  }

  let routed: GovLevel[] | null = null;
  if (handoff) {
    routed = chooseRecipientLevels({
      issue: String(handoff.issue ?? ''),
      issueCategory: String(handoff.issueCategory ?? ''),
      ask: String(handoff.ask ?? ''),
      personalWhy: String(handoff.personalWhy ?? ''),
    });
  }

  // What the app will actually do. AddressStep takes the interview's own
  // `level` and only falls back to the rules when it is absent, so the model's
  // answer is the routing decision, not a hint toward it.
  const claimed = handoff ? String(handoff.level ?? '') : null;
  const effective: GovLevel[] | null = claimed
    ? claimed === 'both' ? ['federal', 'state'] : [claimed as GovLevel]
    : routed;
  return { persona: p, assistantTurns, handoff, routed, claimed, effective, lengths, stacked, convo };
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
      const overLong = r.lengths.filter((n) => n > 80).length;
      const levelOk =
        r.effective !== null && r.effective.length > 0 && r.effective.every((l) => p.expectLevel.includes(l));
      const rulesDisagree =
        r.routed !== null && r.effective !== null && JSON.stringify(r.routed) !== JSON.stringify(r.effective);

      const flags: string[] = [];
      // "Aim for three or four exchanges before the summary."
      if (r.assistantTurns > 5) flags.push(`${r.assistantTurns} exchanges`);
      if (!r.handoff) flags.push('never produced the handoff JSON');
      if (!levelOk) flags.push(`interview said ${JSON.stringify(r.effective)}, expected one of ${JSON.stringify(p.expectLevel)}`);
      if (rulesDisagree) flags.push(`interview says ${JSON.stringify(r.effective)} but the rules say ${JSON.stringify(r.routed)} (the interview wins)`);
      if (overLong > 0) flags.push(`${overLong} replies over 80 words (max ${maxWords})`);
      if (r.stacked.length > 0) flags.push(`stacked questions on turn ${r.stacked.join(', ')}`);

      if (flags.length) problems++;
      console.log(flags.length ? 'FLAGGED' : 'ok');
      rows.push(
        `  ${p.id.padEnd(10)} turns=${String(r.assistantTurns).padEnd(3)} interview=${String(r.claimed ?? '-').padEnd(9)} rules=${JSON.stringify(r.routed ?? null).padEnd(26)} ${flags.length ? 'FLAGS: ' + flags.join('; ') : 'ok'}`,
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
    `\n${chosen.length - problems}/${chosen.length} clean. Target from the prompt: one question at a time, under 80 words, three or four exchanges.`,
  );
  process.exitCode = problems > 0 ? 1 : 0;
})();
