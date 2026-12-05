/**
 * The person's stance toward a campaign's request, read from their own words in a small call of its own, before any letter exists.
 * The label has no direction ("with_campaign" / "against_campaign"), so it means the same on a campaign for a bill and one against it.
 * A failure or a timeout returns null and the caller falls back to what it did before this call existed.
 */
import { callClaude, extractJSON } from '@/lib/claude';
import { CLAIM_JUDGE_MODEL } from '@/lib/claim-judge';
import type { PersonStance } from '@/lib/claim-judge';

export const PERSON_STANCE_SYSTEM = `You read where a person stands toward what a campaign asks of officials. You see one line saying what the campaign asks, then the person's own words. Nothing else.

Answer with one label:
- "with_campaign": they want what the campaign asks for, in any plain words. On a campaign to PASS a bill: "I need this", "please pass it". On a campaign to REJECT a bill: "I am against this fee", "kill it".
- "against_campaign": they want the opposite of what the campaign asks, or say they want no part of it, in any plain words: "count me out", "not for me", "no thanks", "leave me out of this", "conmigo no cuenten". On a campaign to REJECT a fee, "Raise the fee, I'm fine with it" and "the fifty dollars is fine by me" are against_campaign. On a campaign to PASS a bill, "do not pass it" and "it would hurt my shop" are against_campaign.
- "mixed_or_unsure": they are unsure, have mixed feelings, or like one part and reject another ("I like the daycare part but not the tax").
- "none": they told a story or a worry and took no side, or gave only a first reaction or general distrust of government with nothing more.

Judge the latest side they took, so a person who changes their mind is read by the change. When in doubt between against_campaign and anything else, do not answer against_campaign.

Reply with only this JSON: {"stance":"with_campaign" or "against_campaign" or "mixed_or_unsure" or "none"}`;

export function personStanceInput(campaign: { direction?: string | null; bill_ref?: string | null; headline?: string | null }, turns: string[]): string {
  const ask = campaign.direction === 'oppose' ? 'REJECT' : 'PASS';
  const ref = campaign.bill_ref || 'the proposal';
  return `This campaign asks officials to ${ask} ${ref}${campaign.headline ? ` (${campaign.headline})` : ''}.\n\nTHE PERSON'S OWN WORDS:\n${turns.map((t) => `- ${t}`).join('\n') || '(none)'}`;
}

export async function readStance(campaign: { direction?: string | null; bill_ref?: string | null; headline?: string | null }, turns: string[], opts: { timeoutMs?: number } = {}): Promise<PersonStance | null> {
  try {
    const raw = await callClaude(PERSON_STANCE_SYSTEM, personStanceInput(campaign, turns), 60, { model: CLAIM_JUDGE_MODEL, temperature: 0, signal: AbortSignal.timeout(opts.timeoutMs ?? 6000), feature: 'person-stance' });
    const j = extractJSON(raw) as { stance?: unknown } | null;
    const st = j?.stance;
    return st === 'with_campaign' || st === 'against_campaign' || st === 'mixed_or_unsure' || st === 'none' ? st : null;
  } catch {
    console.warn('[person-stance] call failed or timed out: falling back');
    return null;
  }
}
