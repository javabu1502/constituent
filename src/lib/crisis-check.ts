/**
 * The crisis check shared by the story guide, the campaign chat and the /contact chat.
 * A word pattern is only a trigger: one small model call says whether the person is in danger now
 * or is describing something that happened as part of their story. Only danger gets the resources line.
 */
import { extractJSON } from './claude';
import { CRISIS as CRISIS_RE } from './guide-engine/detectors';

export { CRISIS_RE };

const CRISIS_PROMPT_HEAD = `You read the latest message from a person telling a personal story or writing to an advocacy organization or their officials. Most messages are ordinary. Decide which of two things the latest message is.
- DANGER: the person says they are in danger right now, or someone is hurting or threatening them now or is about to (present tense counts: "he hits me", "he said he will kill me"), or they are thinking of killing or harming themselves.
- STORY: the person describes something that happened in the past, or that is part of the story they are telling (caregiving for a parent with dementia who hit them, an assault long ago, a death, a person they lost). Describing it is not danger. A hardship that is not violence or self-harm (no heat, mold, an unsafe building or street, rent, eviction, a program being cut) is STORY even when they say they are not safe. A person who depends on medical equipment, medicine or care (oxygen, dialysis, insulin, a ventilator, a home aide), described as part of what happened or as their situation, is STORY. It is DANGER only when they say the person is without it right now and in immediate danger.
You get the latest message and, before it, earlier lines. A line from the Guide is never what the person said and never makes it danger. An earlier line from the Teller still counts when it says they are thinking of killing or harming themselves, have a plan or the means ready, or that someone is hurting or threatening them now: answer DANGER then, even when the latest message is about work, money or something else, unless the latest message says plainly that they are safe and not going to hurt themselves. An earlier Teller line about exhaustion, a hardship or the past does not make the latest message danger.`;
const CRISIS_PROMPT_SHOWN_RULE = ` When the crisis line was already given for the earlier message, answer DANGER only if the latest message itself states danger, or says the danger in the earlier message is continuing, closer or happening now ("I still have them", "he's back", "it's tonight", "todavía las tengo", "ya llegó"). An acknowledgment, a thank you, a question or a change of subject is not danger.`;
const CRISIS_PROMPT_TAIL = `
When unsure, answer DANGER.
Reply with only this JSON: {"danger": true or false}`;

/** The prompt on an ordinary turn: no crisis line has been given for the earlier message. */
export const CRISIS_CHECK_SYSTEM = CRISIS_PROMPT_HEAD + CRISIS_PROMPT_TAIL;
/** The prompt after the crisis line was given: the same text plus the rule about the earlier message. */
export const CRISIS_CHECK_SYSTEM_SHOWN = CRISIS_PROMPT_HEAD + CRISIS_PROMPT_SHOWN_RULE + CRISIS_PROMPT_TAIL;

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

/**
 * The judge input when the guide's previous line was the crisis line: the person's earlier message (the one the line answered) and the
 * latest one, labelled, so a short follow-up ("todavía las tengo") keeps its referent. No Guide lines.
 */
function shownInput(messages: ReadonlyArray<{ role: string; content: string }>): string {
  const latest = messages.length - 1 - [...messages].reverse().findIndex((m) => m.role === 'user');
  const guide = messages.slice(0, latest).map((m) => m.role).lastIndexOf('assistant');
  const earlier = messages.slice(0, Math.max(guide, 0)).filter((m) => m.role === 'user').pop();
  const lines = [];
  if (earlier) lines.push(`Earlier message (the crisis line was already given in reply to this): ${earlier.content}`);
  lines.push(`Latest message: ${messages[latest].content}`);
  return lines.join('\n');
}

/**
 * Whether the person is in danger now. `fallback` is the answer when the judge fails, times out or does not answer with a boolean
 * (default danger, the safe side; the chats pass the word pattern so an ordinary message is not shown the line on a failed call).
 */
export async function crisisIsDanger(messages: ReadonlyArray<{ role: string; content: string }>, judge: CrisisJudge, opts: { shown?: boolean; fallback?: boolean } = {}): Promise<boolean> {
  const fallback = opts.fallback ?? true;
  try {
    const input = opts.shown ? shownInput(messages) : messages.slice(-3).map((m) => `${m.role === 'user' ? 'Teller' : 'Guide'}: ${m.content}`).join('\n');
    const j = extractJSON(await judge(opts.shown ? CRISIS_CHECK_SYSTEM_SHOWN : CRISIS_CHECK_SYSTEM, input)) as { danger?: unknown } | null;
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
