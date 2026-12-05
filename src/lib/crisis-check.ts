/**
 * The crisis check shared by the story guide, the campaign chat and the /contact chat.
 * A word pattern is only a trigger: one small model call says whether the person is in danger now
 * or is describing something that happened as part of their story. Only danger gets the resources line.
 */
import { extractJSON } from './claude';
import { CRISIS as CRISIS_RE } from './guide-engine/detectors';

export { CRISIS_RE };

export const CRISIS_CHECK_SYSTEM = `You read the latest message from a person telling a personal story or writing to an advocacy organization or their officials. Most messages are ordinary. Decide which of two things the latest message is.
- DANGER: the person says they are in danger right now, or someone is hurting or threatening them now or is about to (present tense counts: "he hits me", "he said he will kill me"), or they are thinking of killing or harming themselves.
- STORY: the person describes something that happened in the past, or that is part of the story they are telling (caregiving for a parent with dementia who hit them, an assault long ago, a death, a person they lost). Describing it is not danger. A hardship that is not violence or self-harm (no heat, mold, an unsafe building or street, rent, eviction, a program being cut) is STORY even when they say they are not safe.
You get the latest message and, before it, earlier lines. A line from the Guide is never what the person said and never makes it danger. An earlier line from the Teller still counts when it says they are thinking of killing or harming themselves, have a plan or the means ready, or that someone is hurting or threatening them now: answer DANGER then, even when the latest message is about work, money or something else, unless the latest message says plainly that they are safe and not going to hurt themselves. An earlier Teller line about exhaustion, a hardship or the past does not make the latest message danger. When a note says the crisis line was already given, you are shown only the latest message: answer DANGER only if that message itself states danger.
When unsure, answer DANGER.
Reply with only this JSON: {"danger": true or false}`;

/** Whether the guide's reply opens with the chat's own crisis line (either language). */
const isCrisisLine = (text: string, crisisLines: ReadonlyArray<string>): boolean => crisisLines.some((l) => text.trim().startsWith(l));

/**
 * The word pattern as a fallback: it fires on the person's latest message, or on the one before it when the guide's reply to that
 * one did not open with the crisis line (so no line was shown for it). Used only when the judge cannot answer.
 */
export function crisisAsk(messages: ReadonlyArray<{ role: string; content: string }>, crisisLines: ReadonlyArray<string>): boolean {
  const users: number[] = [];
  messages.forEach((m, i) => { if (m.role === 'user') users.push(i); });
  const latest = users[users.length - 1];
  if (latest === undefined) return false;
  if (CRISIS_RE.test(messages[latest].content)) return true;
  const prev = users[users.length - 2];
  if (prev === undefined || !CRISIS_RE.test(messages[prev].content)) return false;
  const reply = messages.slice(prev + 1, latest).find((m) => m.role === 'assistant');
  return !(reply && isCrisisLine(reply.content, crisisLines));
}

/** How long a turn waits for the crisis check before the word pattern decides. */
export const CRISIS_CHECK_TIMEOUT_MS = 4000;

export type CrisisJudge = (system: string, user: string) => Promise<string>;

/** Told to the judge when the guide's previous line was the crisis line, so it is not shown again for the same message. */
const SHOWN_NOTE = "Note: the Guide's previous line already gave the crisis line.";

/**
 * Whether the person is in danger now. `fallback` is the answer when the judge fails, times out or does not answer with a boolean
 * (default danger, the safe side; the chats pass the word pattern so an ordinary message is not shown the line on a failed call).
 */
export async function crisisIsDanger(messages: ReadonlyArray<{ role: string; content: string }>, judge: CrisisJudge, opts: { shown?: boolean; fallback?: boolean } = {}): Promise<boolean> {
  const fallback = opts.fallback ?? true;
  try {
    const context = messages.slice(opts.shown ? -1 : -3).map((m) => `${m.role === 'user' ? 'Teller' : 'Guide'}: ${m.content}`).join('\n');
    const j = extractJSON(await judge(CRISIS_CHECK_SYSTEM, opts.shown ? `${SHOWN_NOTE}\n${context}` : context)) as { danger?: unknown } | null;
    return j && typeof j.danger === 'boolean' ? j.danger : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Starts the check for this turn. Called at the top of the turn so the judge runs beside the turn's other model calls; await the
 * result before deciding the reply. Runs on every user turn. Never rejects. With no judge, or when the judge fails, the word pattern decides.
 */
export function startCrisisCheck(messages: ReadonlyArray<{ role: string; content: string }>, judge: CrisisJudge | undefined, crisisLines: ReadonlyArray<string>, timeoutMs: number = CRISIS_CHECK_TIMEOUT_MS): Promise<boolean> {
  if (!messages.some((m) => m.role === 'user')) return Promise.resolve(false);
  const fallback = crisisAsk(messages, crisisLines);
  if (!judge) return Promise.resolve(fallback);
  const lastGuide = [...messages].reverse().find((m) => m.role === 'assistant');
  const call = crisisIsDanger(messages, judge, { shown: !!lastGuide && isCrisisLine(lastGuide.content, crisisLines), fallback });
  // The check's own limit: past it the word pattern decides. crisisIsDanger never rejects, so the call that outlives the timer settles quietly.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(fallback), timeoutMs); });
  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}
