/**
 * The /contact guide's model side checks (needs flags and "already answered").
 * They move off the model when the contact guide moves onto the shared engine
 * (docs/guide-engine.md); the campaign guide no longer makes any.
 */
import { callClaude, extractJSON } from './claude';

const TIMEOUT_MS = 4000;
export const GUIDE_NEEDS_MODEL = 'claude-haiku-4-5-20251001';

export type NeedsCaller = (system: string, user: string, signal: AbortSignal) => Promise<string>;

const callerFor = (feature: string): NeedsCaller => (system, user, signal) =>
  callClaude(system, user, 250, { temperature: 0, model: GUIDE_NEEDS_MODEL, signal, feature });

const ANSWERED_SYSTEM = `You check a guide's candidate question against what the person has already written. Answer one question: does anything the person wrote already answer the candidate question? "How long have you been waiting?" is answered by "stuck for 14 months". "What do you want officials to do?" is answered by "I want them to cap rent". If the candidate asks two things, answer true when ANY part is already answered. Judge only the PERSON'S lines. Be strict: the answer must actually be in their words. A complaint or a description of a problem does not answer "what do you want officials to do" or "how has it affected you"; a fact only answers a question for that fact.

Reply with JSON only: {"already_answered": true|false}`;

/** True when the person's own words already answer the candidate question. Any failure is false. */
export async function questionAlreadyAnswered(question: string, ownTurns: string[], call: NeedsCaller = callerFor('contact-already-answered')): Promise<boolean> {
  try {
    const user = `Candidate question: ${question}\n\nThe person's lines:\n${ownTurns.map((t) => `- ${t.slice(0, 1500)}`).join('\n')}`;
    const out = extractJSON(await call(ANSWERED_SYSTEM, user, AbortSignal.timeout(TIMEOUT_MS))) as { already_answered?: unknown } | null;
    return out?.already_answered === true;
  } catch {
    return false;
  }
}

/** What the /contact guide needs before it hands off. */
export interface ContactNeeds {
  /** The issue, specific enough to route: what about it, not just "housing". */
  issue: boolean;
  /** What they want their officials to do. */
  ask: boolean;
  /** Their own reason or experience, with something concrete. */
  personal: boolean;
  /**
   * They said what this has cost, changed or put at risk for them or their people (money, time,
   * health, safety, a missed event, a daily hardship). A description of the problem or of what they
   * did about it is not a stake. Missing means the older check: it falls back to `personal`.
   */
  stake?: boolean;
  /** The reason names a specific: an amount, a length of time, a date, a place or an event. */
  specific: boolean;
  /** The distinct issues they named, in their words. */
  issues: string[];
  /** When there are two or more: could the same elected officials act on all of them? */
  sameOfficials: boolean;
  /** Concrete facts they already gave (amounts, durations, dates, places), short. */
  stated: string[];
}

const CONTACT_SYSTEM = `You check what a person has already said, in their own words, to a guide who helps them write to their elected officials. Answer three yes/no questions about the PERSON'S lines only. Never count what a guide asked.

- issue: did they name an issue? "rent is too high", "my landlord keeps raising the rent" and "school funding" count. A bare category word like "housing" or "healthcare" alone does not.
- ask: did they say, as a wish, what they want their officials to do, however generally, with a direction (support, oppose, pass, stop, fund, fix, protect, cap, lower)? A complaint or a need does NOT count, however clear the implied wish: "I am worried about Medicaid", "the schools need more money", "rent is too high", "my landlord keeps raising the rent" are all ask: false. "I want them to cap rent increases" and "a letter supporting the insulin bill" are ask: true.
- personal: did they speak about THEIR OWN life (I, my, we, our): their rent, their family, their job, something that happened to them? A general complaint ("rent is too high"), a statement about other people, or a wish for a law is not personal.

- stake: did they say what this has COST, CHANGED or PUT AT RISK for them or the people they care about: money lost, time lost, health, safety, a missed event, a daily hardship, a worry about what comes next? Describing the problem ("the DMV has no appointments"), what they did about it ("I called 9 times", "I mailed it in August") or a fact about them ("I'm 71", "my son is type 1") is NOT a stake unless they also say what it costs or changes for them. A fee they paid, forms they filed and calls they made are effort, not a stake. Where they live ("behind our houses"), anger, opposing something, or a belief about an official is NOT a stake either. "I am 71 and my license expires in January" is a stake; "I called the agency 9 times" is not.
- specific: does the reason hold a number they could be asked to repeat: an amount, a count, a length of time or a date? "my rent went up 20% this year" does. "it is hard", "in Las Vegas" and "a hotel" do not.
- issues: the distinct issues they named, each a short noun phrase of 2 to 5 words in THEIR OWN words and language (Spanish stays Spanish), such as "the high rents", "mold in rentals", "los alquileres altos". "rent is too high" is one issue. "school funding and the price of gas" is two.
- stated: the concrete facts they already gave, as short phrases ("stuck for 14 months", "rent up 20%"). An empty list if none.
- same_officials: when there are two or more issues, could the same elected officials act on all of them? Rent and eviction rules: yes. School funding and gas prices: no. Use true when there is only one issue.

Reply with JSON only: {"issue": true|false, "ask": true|false, "personal": true|false, "stake": true|false, "specific": true|false, "issues": [string], "same_officials": true|false, "stated": [string]}`;

/** The three flags for /contact, or null when the check fails. */
export async function assessContactNeeds(ownTurns: string[], call: NeedsCaller = callerFor('contact-needs')): Promise<ContactNeeds | null> {
  try {
    const user = `Their lines:\n${ownTurns.map((t) => `- ${t.slice(0, 1500)}`).join('\n')}`;
    const out = extractJSON(await call(CONTACT_SYSTEM, user, AbortSignal.timeout(TIMEOUT_MS))) as (Partial<ContactNeeds> & { same_officials?: unknown }) | null;
    if (!out || typeof out.issue !== 'boolean' || typeof out.ask !== 'boolean' || typeof out.personal !== 'boolean') return null;
    return {
      issue: out.issue,
      ask: out.ask,
      personal: out.personal,
      stake: typeof (out as { stake?: unknown }).stake === 'boolean' ? (out as { stake: boolean }).stake : out.personal,
      specific: out.specific === true,
      issues: Array.isArray(out.issues) ? out.issues.filter((i): i is string => typeof i === 'string').slice(0, 4) : [],
      sameOfficials: out.same_officials !== false,
      stated: Array.isArray((out as { stated?: unknown }).stated) ? ((out as { stated: unknown[] }).stated.filter((x): x is string => typeof x === 'string').slice(0, 6)) : [],
    };
  } catch {
    return null;
  }
}
