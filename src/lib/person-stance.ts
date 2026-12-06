/**
 * The person's stance toward a campaign's request, read from their own words in a small call of its own, before any letter exists.
 * The label has no direction ("with_campaign" / "against_campaign"), so it means the same on a campaign for a bill and one against it.
 * A failure or a timeout returns null and the caller falls back to what it did before this call existed.
 */
import { callClaude } from '@/lib/claude';
import { CLAIM_JUDGE_MODEL } from '@/lib/claim-judge';
import type { PersonStance } from '@/lib/claim-judge';

/** The four labels and how to tell them apart. The campaign chat judge reads the same text, so the two cannot drift. */
export const STANCE_LABELS = `- "with_campaign": they want what the campaign asks for, in any plain words, or they say the thing the campaign is about is right or wrong in the way the campaign says. Sarcasm that mocks the other side's view is on the side its speaker holds: on a campaign against a fee, "Great idea, charge people who can't come up with $6 fifty dollars instead" is with_campaign; on a campaign for a bill, "Oh sure, let's keep paying nothing and see how that works" is with_campaign. "It doesn't go far enough" from someone who wants what the campaign asks is with_campaign.
- "against_campaign": they want the opposite of what the campaign asks, or say they want no part of it, in any plain words: "count me out", "not for me", "no thanks", "leave me out of this", "conmigo no cuenten". On a campaign against a fee, "Raise the fee, I'm fine with it" and "the fifty dollars is fine by me" are against_campaign. On a campaign for a bill, "do not pass it" and "it would hurt my shop" are against_campaign.
- "mixed_or_unsure": they are unsure, have mixed feelings, or like one part and reject another ("I like the daycare part but not the tax").
- "none": they told a story or a worry and took no side. A line that never mentions the proposal or what it does ("I'm not a fan of new taxes", "I don't trust the state", "No me gustan los impuestos nuevos") is none.

The latest explicit request wins: on a campaign against a bill, "$50 is fair... Pass SB 92." is against_campaign. When in doubt between against_campaign and anything else, do not answer against_campaign.`;

export const PERSON_STANCE_SYSTEM = `You read where a person stands toward what a campaign asks of officials. You see a short description of the campaign that says plainly which phrases are WITH it and which are AGAINST it, then the person's own words. Nothing else. Use the description's direction, never your own guess about it.

Answer with one label:
${STANCE_LABELS}

Reply with only this JSON and nothing after it: {"stance":"with_campaign" or "against_campaign" or "mixed_or_unsure" or "none"}`;

/** The campaign's direction in plain words, with the phrases that fall on each side. */
export function campaignDirectionText(campaign: { direction?: string | null; bill_ref?: string | null; headline?: string | null }): string {
  const ref = campaign.bill_ref || 'the proposal';
  const about = campaign.headline ? ` The campaign is titled "${campaign.headline}".` : '';
  if (campaign.direction === 'oppose') {
    return `This campaign is AGAINST ${ref}. It asks officials to vote NO on ${ref}.${about} A person who says "vote no", "I oppose ${ref}", "stop this bill", "kill it", or that the thing the bill does is wrong, is WITH the campaign. A person who says "vote yes", "pass it", or that the thing the bill does is fine or good, is AGAINST the campaign.`;
  }
  return `This campaign is FOR ${ref}. It asks officials to vote YES on ${ref}.${about} A person who says "vote yes", "pass it", "I need this", "I support ${ref}", or that the thing the bill does is right, is WITH the campaign. A person who says "vote no", "do not pass it", "it would hurt me", "count me out", or that the thing the bill does is wrong, is AGAINST the campaign.`;
}

export function personStanceInput(campaign: { direction?: string | null; bill_ref?: string | null; headline?: string | null }, turns: string[]): string {
  return `${campaignDirectionText(campaign)}\n\nTHE PERSON'S OWN WORDS:\n${turns.map((t) => `- ${t}`).join('\n') || '(none)'}`;
}

/** The reply must be the JSON object and nothing else (code fences allowed): anything else is a failed call. */
function parseStrict(raw: string): unknown {
  const t = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(t); } catch { return null; }
}

export async function readStance(campaign: { direction?: string | null; bill_ref?: string | null; headline?: string | null }, turns: string[], opts: { timeoutMs?: number } = {}): Promise<PersonStance | null> {
  try {
    const raw = await callClaude(PERSON_STANCE_SYSTEM, personStanceInput(campaign, turns), 60, { model: CLAIM_JUDGE_MODEL, temperature: 0, signal: AbortSignal.timeout(opts.timeoutMs ?? 6000), feature: 'person-stance' });
    const j = parseStrict(raw) as { stance?: unknown } | null;
    const st = j && typeof j === 'object' ? j.stance : null;
    return st === 'with_campaign' || st === 'against_campaign' || st === 'mixed_or_unsure' || st === 'none' ? st : null;
  } catch {
    console.warn('[person-stance] call failed or timed out: falling back');
    return null;
  }
}
