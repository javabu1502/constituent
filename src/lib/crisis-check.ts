/**
 * The crisis check shared by the story guide, the campaign chat and the /contact chat.
 * A word pattern is only a trigger: one small model call says whether the person is in danger now
 * or is describing something that happened as part of their story. Only danger gets the resources line.
 */
import { extractJSON } from './claude';

export { CRISIS as CRISIS_RE } from './guide-engine/detectors';

export const CRISIS_CHECK_SYSTEM = `A word pattern flagged the last message of a person telling a personal story to an advocacy organization. Decide which of two things it is.
- DANGER: the person says they are in danger right now, or someone is about to hurt them, or they are thinking of killing or harming themselves.
- STORY: the person describes something that happened in the past, or that is part of the story they are telling (caregiving for a parent with dementia who hit them, an assault long ago, a death, a person they lost). Describing it is not danger.
When unsure, answer DANGER.
Reply with only this JSON: {"danger": true or false}`;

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
