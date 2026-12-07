/**
 * The /contact guide's model side checks (needs flags and "already answered").
 * They move off the model when the contact guide moves onto the shared engine
 * (docs/guide-engine.md); the campaign guide no longer makes any.
 */
import { callClaude, extractJSON } from './claude';

const TIMEOUT_MS = 9000;

export type NeedsCaller = (system: string, user: string, signal: AbortSignal) => Promise<string>;

const callerFor = (feature: string): NeedsCaller => (system, user, signal) =>
  callClaude(system, user, 400, { temperature: 0, signal, feature });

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
   * They said how this affects them or people they know. True only when the check quoted a sentence
   * and that quote is found in their own words; a quote that is not theirs counts as no.
   */
  stake?: boolean;
  /** The sentence of theirs that shows the stake, as found in their words. */
  stakeQuote?: string;
  /** Whether the thing has already happened to them: 'yes', 'no' (a proposal, a plan, a fear) or 'unclear'. */
  happened?: 'yes' | 'no' | 'unclear';
  /** The reason names a specific: an amount, a length of time, a date, a place or an event. */
  specific: boolean;
  /** The distinct issues they named, in their words. */
  issues: string[];
  /** When there are two or more: could the same elected officials act on all of them? */
  sameOfficials: boolean;
  /** Concrete facts they already gave (amounts, durations, dates, places), short. */
  stated: string[];
  /** The reply to the ask question is a request (true), only a description of their situation (false), or not judged (undefined). */
  askIsRequest?: boolean;
  /** They have said, in any wording, that they have no personal reason or story to give. A position and an ask without one is a complete request. */
  declinedPersonal?: boolean;
  /** Their sentences addressed to the guide ("I already told you", "just write it"), each found word for word in their lines. Not letter material. */
  toGuide?: string[];
}

export const CONTACT_SYSTEM = `You check what a person has already said, in their own words, to a guide who helps them write to their elected officials. Answer three yes/no questions about the PERSON'S lines only. Never count what a guide asked.

- issue: did they name an issue? "rent is too high", "my landlord keeps raising the rent" and "school funding" count. A bare category word like "housing" or "healthcare" alone does not.
- ask: did they say, as a wish, what they want their officials to do, however generally, with a direction (support, oppose, pass, stop, fund, fix, protect, cap, lower)? A complaint or a need does NOT count, however clear the implied wish: "I am worried about Medicaid", "the schools need more money", "rent is too high", "my landlord keeps raising the rent" are all ask: false. "I want them to cap rent increases" and "a letter supporting the insulin bill" are ask: true.
- personal: did they speak about THEIR OWN life (I, my, we, our): their rent, their family, their job, something that happened to them? A general complaint ("rent is too high"), a statement about other people, or a wish for a law is not personal.

- affects: a stake is a sentence of theirs saying what this has COST, CHANGED or PREVENTED, in practical terms (their time, money, health, work, school or safety), for the writer or for a person they name: "my husband is too weak to drive to Reno", "we cannot get to church on weekends", "my kids walk there in the dark", "I had to skip rent". A sentence about what happened to THE THING ("my student loan payment tripled", "my nephew's complaint has sat for six months", "the clinic is closing", "we have no hot water", "the road is gravel"), what they did about it ("I called 9 times"), where they live, or an opinion ("that should not be legal") is the problem, NOT the stake. Answer yes only with a quote: copy ONE such sentence from their lines exactly as written. If the first message already says what it cost them, do not ask the stake: answer yes with that sentence, even when it comes with the issue and the ask in one message ("my three kids learned to swim there and it is the only public pool within 9 miles of us" is about what the loss takes from them). If no sentence of theirs says what it cost, changed or prevented for a person, answer no with an empty quote.
- happened: has the thing already happened to them or is it in effect now ("yes"), or is it a proposal, a plan or a fear that has not happened yet ("no")? "unclear" when their words do not say.
- ask_is_request: only when the input includes "Their reply to the question about what they want done". true when that reply says something they want their officials to do, however short or general ("fund more appointments", "que abran más citas", "stop it", "somebody has to do something about the trucks", "que hagan algo"). false when the reply only describes their situation, what happened to them or a complaint, with no request in it ("I waited 3 months and almost lost my job"). null when there is no such reply, and null when the reply says they do not know or leaves it to the guide ("idk", "whatever you think", "no sé", "you tell me"). Judge in the language of the reply.
- specific: does the reason hold a number they could be asked to repeat: an amount, a count, a length of time or a date? "my rent went up 20% this year" does. "it is hard", "in Las Vegas" and "a hotel" do not.
- issues: the distinct issues they named, each a short noun phrase of 2 to 5 words in THEIR OWN words and language (Spanish stays Spanish), such as "the high rents", "mold in rentals", "los alquileres altos". "rent is too high" is one issue. "school funding and the price of gas" is two.
- stated: the concrete facts they already gave, as short phrases ("stuck for 14 months", "rent up 20%"). An empty list if none.
- same_officials: when there are two or more issues, could the same elected officials act on all of them? Rent and eviction rules: yes. School funding and gas prices: no. Use true when there is only one issue.

- declined_personal: judge it by meaning. It is true when a line of theirs says there is nothing personal to add, that their position is all they want to say, or that it is only their opinion, in any wording and language, in the first message as well as in a reply, and also when the same line states a view. Examples: "that's just my position", "nothing personal, I just think it's wrong", "that is all I have to say", "it's just my opinion", "I don't have a personal story", "none of that", "I'd rather not make one up", "no tengo una historia personal", "es mi posición y ya", "es mi opinión y nada más", "no me afecta, es mi opinión", "eso es todo lo que tengo que decir". Example: "I support the proposed cap on short-term rentals in Reno. I want the city council to pass it. That's just my position." is declined_personal: true. A person who only states a position and an ask, with no such line, has NOT declined. A person who gave a personal reason has not declined.
- to_guide is a separate output from declined_personal. A line can be one, the other or both. "That's just my position." makes declined_personal true and is NOT to_guide, because it states a view and stays theirs for the letter.
- to_guide: ONLY a sentence about the conversation itself or an instruction to the guide: "I already told you my position", "just write it", "none of that", "stop asking", "I don't have a personal story" (it adds nothing to a letter), "ya le dije", "solo escríbalo". Copy each exactly as written, one sentence each. A sentence that states what they think or why, however brief, is THEIRS and is never listed: "that's just my position", "I just think it's wrong", "it's public land and it should stay public", "es mi opinión y nada más". A sentence that mixes both ("Nothing personal, I just think it's wrong.") is not listed. A sentence that states their position or their request is never listed. An empty list when there are none.

Reply with JSON only: {"issue": true|false, "ask": true|false, "personal": true|false, "affects": {"yes": true|false, "quote": string}, "happened": "yes"|"no"|"unclear", "specific": true|false, "issues": [string], "same_officials": true|false, "stated": [string], "ask_is_request": true|false|null, "declined_personal": true|false, "to_guide": [string]}`;

const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}$%]+/gu, ' ').trim();

/** The stake from the check's `affects` answer: yes only when its quote is found in their own words. */
export function affectsFrom(out: { affects?: unknown }, ownTurns: string[]): { stake: boolean; stakeQuote?: string } {
  const a = out.affects as { yes?: unknown; quote?: unknown } | undefined;
  if (!a || a.yes !== true || typeof a.quote !== 'string') return { stake: false };
  const q = squash(a.quote);
  if (q.length < 6) return { stake: false };
  const found = ownTurns.some((t) => squash(t).includes(q));
  return found ? { stake: true, stakeQuote: a.quote.trim() } : { stake: false };
}

/** The listed sentences that are found word for word in their own lines (a quote that is not theirs is dropped). */
export function toGuideFrom(out: { to_guide?: unknown }, ownTurns: string[]): string[] {
  if (!Array.isArray(out.to_guide)) return [];
  const all = ownTurns.map(squash);
  return out.to_guide.filter((x): x is string => typeof x === 'string' && squash(x).length >= 6 && all.some((t) => t.includes(squash(x)))).map((x) => x.trim()).slice(0, 8);
}

/** The three flags for /contact, or null when the check fails. */
export async function assessContactNeeds(ownTurns: string[], call: NeedsCaller = callerFor('contact-needs'), askReply?: string): Promise<ContactNeeds | null> {
  try {
    const user = `Their lines:\n${ownTurns.map((t) => `- ${t.slice(0, 1500)}`).join('\n')}${askReply ? `\n\nTheir reply to the question about what they want done: ${askReply.slice(0, 1500)}` : ''}`;
    const out = extractJSON(await call(CONTACT_SYSTEM, user, AbortSignal.timeout(TIMEOUT_MS))) as (Partial<ContactNeeds> & { same_officials?: unknown }) | null;
    if (!out || typeof out.issue !== 'boolean' || typeof out.ask !== 'boolean' || typeof out.personal !== 'boolean') return null;
    return {
      issue: out.issue,
      ask: out.ask,
      personal: out.personal,
      ...affectsFrom(out as { affects?: unknown; happened?: unknown }, ownTurns),
      happened: (['yes', 'no', 'unclear'] as const).find((h) => h === (out as { happened?: unknown }).happened) ?? 'unclear',
      specific: out.specific === true,
      issues: Array.isArray(out.issues) ? out.issues.filter((i): i is string => typeof i === 'string').slice(0, 4) : [],
      sameOfficials: out.same_officials !== false,
      askIsRequest: askReply && typeof (out as { ask_is_request?: unknown }).ask_is_request === 'boolean' ? (out as { ask_is_request: boolean }).ask_is_request : undefined,
      declinedPersonal: (out as { declined_personal?: unknown }).declined_personal === true,
      toGuide: toGuideFrom(out as { to_guide?: unknown }, ownTurns),
      stated: Array.isArray((out as { stated?: unknown }).stated) ? ((out as { stated: unknown[] }).stated.filter((x): x is string => typeof x === 'string').slice(0, 6)) : [],
    };
  } catch {
    return null;
  }
}
