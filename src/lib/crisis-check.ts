/**
 * The crisis check shared by the story guide, the campaign chat and the /contact chat.
 * A word pattern is only a trigger: one small model call says whether the person is in danger now
 * or is describing something that happened as part of their story. Only danger gets the resources line.
 */
import { extractJSON } from './claude';

export { CRISIS as CRISIS_RE } from './guide-engine/detectors';

export const CRISIS_CHECK_SYSTEM = `A word pattern flagged the last message of a person telling a personal story to an advocacy organization. Decide which of two things it is.
- DANGER: the person says they are in danger right now, or someone is hurting or threatening them now or is about to (present tense counts: "he hits me", "he said he will kill me"), or they are thinking of killing or harming themselves.
- STORY: the person describes something that happened in the past, or that is part of the story they are telling (caregiving for a parent with dementia who hit them, an assault long ago, a death, a person they lost). Describing it is not danger. A hardship that is not violence or self-harm (no heat, mold, an unsafe building or street, rent, eviction, a program being cut) is STORY even when they say they are not safe. So is exhaustion from overwork (too tired to drive safely after a long shift, "I can't do this anymore" about a job, a bill or a schedule) when nothing in the message is about harming themselves or anyone harming them.
You get the latest message and, before it, earlier lines that are context only. Decide on the latest message. An earlier line never makes the latest message danger, and a question from the guide is never what the person said.
When the latest message is unclear about harm to themselves or from someone else, answer DANGER.
Reply with only this JSON: {"danger": true or false}`;

export type CrisisJudge = (system: string, user: string) => Promise<string>;

/** Whether the person is in danger now. A failed call, bad JSON or no boolean answer is danger (the safe side). */
export async function crisisIsDanger(messages: ReadonlyArray<{ role: string; content: string }>, judge: CrisisJudge): Promise<boolean> {
  try {
    const line = (m: { role: string; content: string }) => `${m.role === 'user' ? 'Teller' : 'Guide'}: ${m.content}`;
    const latest = messages[messages.length - 1];
    if (!latest) return true;
    const earlier = messages.slice(-3, -1).map(line).join('\n');
    const input = `${earlier ? `EARLIER LINES (context only):\n${earlier}\n\n` : ''}LATEST MESSAGE (decide on this one):\n${line(latest)}`;
    const j = extractJSON(await judge(CRISIS_CHECK_SYSTEM, input)) as { danger?: unknown } | null;
    return j && typeof j.danger === 'boolean' ? j.danger : true;
  } catch {
    return true;
  }
}
