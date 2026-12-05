/**
 * The ask: the one sentence that says what the official should DO.
 *
 * It used to be derived entirely from stage_goal and the bill number, which
 * meant a cosponsor action could only ever produce "cosponsor it". An
 * organization that has been working a bill for a year usually has a sharper
 * ask than that: sign on as an ORIGINAL cosponsor before Friday, or cosponsor
 * AND request a hearing. They can now write it themselves.
 *
 * stage_goal stays, and stays required. It is the machine-readable intent:
 * it drives committee targeting, the bill-track position, the whip-count
 * framing, and whether every talking point is forced (generate-core-message
 * uses it for that). A free-text ask gives none of those, so it supplements
 * the goal rather than replacing it.
 */

export interface AskInput {
  /** The organization's own sentence, when they wrote one. */
  ask?: string | null;
  billRef?: string | null;
  stageGoal?: string | null;
  /** Resolved stance for this campaign, where there is one. */
  stance?: 'support' | 'oppose' | null;
}

/** One sentence, no line breaks, bounded. Longer than this is talking points. */
export const MAX_ASK_LENGTH = 300;

/** Trim an organization's ask to something that can sit in a prompt. */
export function normalizeAsk(raw: string | null | undefined): string | null {
  const v = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!v) return null;
  return v.slice(0, MAX_ASK_LENGTH);
}

/**
 * The ASK instruction handed to the model. An organization's own words win;
 * otherwise this falls back to the sentence the goal implies, which is what
 * every campaign got before.
 */
export function buildAskInstruction(input: AskInput): string {
  const own = normalizeAsk(input.ask);
  if (own) {
    // Quoted so the model treats it as the request to convey, and told not to
    // soften it: an organization that wrote "before Friday" means Friday.
    return `THE ASK SENTENCE MUST make this request, in the constituent's own voice: "${own}". Keep what is being asked for exactly, including any deadline or condition. Do not broaden or soften it. When the constituent said in their own words what they want done, the ask sentence uses their words for it and names the bill once. The request above is only the fallback for a constituent who gave none.`;
  }

  const ref = String(input.billRef ?? '').trim();
  if (!ref) return '';

  const verb =
    input.stageGoal === 'cosponsor'
      ? 'cosponsor it'
      : input.stance === 'oppose'
        ? 'oppose it / vote no'
        : 'support it / vote yes';
  return `THE ASK SENTENCE MUST: name ${ref} and ask them to ${verb}. When the constituent said in their own words what they want done, use their words for the request and name ${ref} once. The plain request is only the fallback for a constituent who gave none.`;
}

/**
 * A closing ask built in code from the campaign, used when the model's ask is missing or fails a check, so a letter
 * never loses its ask: the organization's own sentence ("Cosponsor H.R. 2718." becomes "Please cosponsor H.R. 2718."),
 * else the bill reference and the position. Null when there is neither a bill nor an organization ask.
 */
export function deterministicAsk(input: AskInput): string | null {
  const own = normalizeAsk(input.ask);
  const ref = String(input.billRef ?? '').trim();
  if (own && /^[A-Za-z]/.test(own) && !/[\u00C0-\u017F\u00BF\u00A1]/.test(own) && !/\b(el|la|los|las|de|del|que|para|por|con)\b/i.test(own)) {
    const t = own.replace(/[.!\s]+$/, '');
    const body = /^(please|i )/i.test(t) ? t : `Please ${t.charAt(0).toLowerCase()}${t.slice(1)}`;
    return `${body}${ref && !body.toLowerCase().replace(/[.\s]/g, '').includes(ref.toLowerCase().replace(/[.\s]/g, '')) ? ` (${ref})` : ''}.`;
  }
  if (!ref) return null;
  if (input.stageGoal === 'cosponsor') return `Please cosponsor ${ref}.`;
  return input.stance === 'oppose' ? `Please vote no on ${ref}.` : `Please vote yes on ${ref}.`;
}

/**
 * Whether an ask is a yes or no vote request: an imperative to the official to vote yes or no, or to pass, support, oppose or reject
 * the bill as the main request. A verb inside a subordinate clause ("before you pass it", "before voting", "if it passes") is not the
 * request, and an ask that says "weigh" is the person's own.
 */
export function isVoteRequest(ask: string): boolean {
  if (/\bweigh\b/i.test(ask)) return false;
  const main = ask.replace(/\b(?:before|until|after|when|whenever|once|while|whether|if|unless|as)\b[^.,;!?]*/gi, ' ');
  return /\b(?:vote\s+(?:yes|no|for|against|in favor)\b|(?:support|oppose|pass|back|approve|co-?sponsor|reject|defeat|block|kill)\s+(?:it\b|this\b|the bill\b|[A-Za-z.]*\s?\d))/i.test(main);
}
