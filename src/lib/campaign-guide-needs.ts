/**
 * Has the person already said what a letter needs? One cheap YES/NO check on
 * their own words, instead of counting words alone: a long first message can
 * hold everything, and a short one can hold nothing.
 */
import { callClaude, extractJSON } from './claude';

export const GUIDE_NEEDS_MODEL = 'claude-haiku-4-5-20251001';
const TIMEOUT_MS = 4000;

export interface GuideNeeds {
  /** Something concrete from their own life, or a reason of their own. */
  experience: boolean;
  /** What the policy would change, or would have changed, for them or people they know. */
  change: boolean;
  /** What they want their officials to understand or do. */
  understand: boolean;
}

const SYSTEM = `You check what a person has already said, in their own words, about a policy. Answer three yes/no questions about the PERSON'S lines only. Never count what a guide asked.

- experience: did they give something concrete from their own life or town, or a reason of their own? A sentence like "I was a child that was hungry" counts.
- change: did they say what the policy would change, or would have changed, for them or people they know? "It would have meant I was not hungry in class" counts. Saying only that the problem is bad does not.
- understand: did they say what they want their officials to understand, know or do?

Reply with JSON only: {"experience": true|false, "change": true|false, "understand": true|false}`;

export type NeedsCaller = (system: string, user: string, signal: AbortSignal) => Promise<string>;

const defaultCaller: NeedsCaller = (system, user, signal) =>
  callClaude(system, user, 60, { temperature: 0, model: GUIDE_NEEDS_MODEL, signal, feature: 'campaign-guide-needs' });

/** The three flags, or null when the check fails (the caller falls back to word count). */
export async function assessGuideNeeds(
  subject: string,
  ownTurns: string[],
  call: NeedsCaller = defaultCaller,
): Promise<GuideNeeds | null> {
  try {
    const user = `Policy: ${subject}\n\nTheir lines:\n${ownTurns.map((t) => `- ${t.slice(0, 1500)}`).join('\n')}`;
    const out = extractJSON(await call(SYSTEM, user, AbortSignal.timeout(TIMEOUT_MS))) as Partial<GuideNeeds> | null;
    if (!out || typeof out.experience !== 'boolean' || typeof out.change !== 'boolean') return null;
    return { experience: out.experience, change: out.change, understand: out.understand === true };
  } catch {
    return null;
  }
}
