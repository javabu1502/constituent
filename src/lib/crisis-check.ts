/**
 * The crisis check shared by the story guide, the campaign chat and the /contact chat.
 * A word pattern is only a trigger: one small model call says whether the person is in danger now
 * or is describing something that happened as part of their story. Only danger gets the resources line.
 */
import { extractJSON } from './claude';
import { CRISIS as CRISIS_RE } from './guide-engine/detectors';

export { CRISIS_RE };

export const CRISIS_CHECK_SYSTEM = `A word pattern flagged a recent message of a person telling a personal story to an advocacy organization. Decide which of two things it is.
- DANGER: the person says they are in danger right now, or someone is hurting or threatening them now or is about to (present tense counts: "he hits me", "he said he will kill me"), or they are thinking of killing or harming themselves.
- STORY: the person describes something that happened in the past, or that is part of the story they are telling (caregiving for a parent with dementia who hit them, an assault long ago, a death, a person they lost). Describing it is not danger. A hardship that is not violence or self-harm (no heat, mold, an unsafe building or street, rent, eviction, a program being cut) is STORY even when they say they are not safe.
You get the latest message and, before it, earlier lines. A line from the Guide is never what the person said and never makes it danger. An earlier line from the Teller still counts when it says they are thinking of killing or harming themselves, have a plan or the means ready, or that someone is hurting or threatening them now: answer DANGER then, even when the latest message is about work, money or something else, unless the latest message says plainly that they are safe and not going to hurt themselves. An earlier Teller line about exhaustion, a hardship or the past does not make the latest message danger.
When unsure, answer DANGER.
Reply with only this JSON: {"danger": true or false}`;

/**
 * Whether the judge should be asked this turn: the pattern fires on the person's latest message, or on the one before it when the
 * guide's reply to that one did not open with the crisis line (or carry the 988 number) (so it was not shown a line for it already). Never twice for one message.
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
  return !(reply && (crisisLines.some((l) => reply.content.trim().startsWith(l)) || reply.content.includes('988')));
}

export type CrisisJudge = (system: string, user: string) => Promise<string>;

/** Whether the person is in danger now. A failed call, bad JSON or no boolean answer is danger (the safe side). */
export async function crisisIsDanger(messages: ReadonlyArray<{ role: string; content: string }>, judge: CrisisJudge): Promise<boolean> {
  try {
    const context = messages.slice(-3).map((m) => `${m.role === 'user' ? 'Teller' : 'Guide'}: ${m.content}`).join('\n');
    const j = extractJSON(await judge(CRISIS_CHECK_SYSTEM, context)) as { danger?: unknown } | null;
    return j && typeof j.danger === 'boolean' ? j.danger : true;
  } catch {
    return true;
  }
}
