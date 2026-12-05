/**
 * Message-first envelope: wraps the constituent's APPROVED core (never
 * altered) with a greeting, an official-specific relevance line, the
 * intent-correct ask, and a signature. Shared by campaign participation and
 * the general contact flow.
 *
 * Variance model: at volume, identical frames read as a bot — a legislator
 * who gets a hundred of these will spot one fixed opener instantly. So the
 * opener and the ask are AI-written per SENDER (same call that drafts the
 * core, validated server-side), making every sender's email unique end to
 * end. Deterministic seeded pools remain for (a) fallback when the AI fields
 * are missing and (b) lines that carry facts the AI must not invent
 * (committee membership, floor votes). Pool choice is seeded by the sender so
 * one person's letters are consistent while the population varies.
 */
import { writerStandings, standingOpening } from './letter-fidelity';
import { inOtherChamber, companionFor } from './bill-chamber';
import { pooledSubject, withBillRef, federalSubjectProblem, noBillFederalSubject, GENERIC_FEDERAL_SUBJECT, type SubjectLang } from './subject-line';
import type { Official } from '@/lib/types';
import { lowerChamberName } from '@/lib/chambers';
import { salutationTitle } from '@/lib/utils';
import { formatOriginalWordsBlock, type SupportedLanguage } from '@/lib/language';

export interface OfficialMessage {
  subject: string;
  body: string;
}

/** Em/en dashes are the loudest AI tell; the core is scrubbed server-side,
 *  but AI-drafted openers/asks and future pool edits flow through here too.
 *  Local copy of claude.ts deDash — this module must stay client-safe. */
function stripDashes(text: string): string {
  return text
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/,(\s*[.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ');
}

/** Deterministic per-sender index — djb2 over the sender identity. */
function seededIndex(seed: string, poolSize: number): number {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h * 33) ^ seed.charCodeAt(i)) >>> 0;
  return h % poolSize;
}

const OPENERS_DEFAULT = [
  (t: string) => `I am writing to you as your constituent because your vote speaks for me on ${t}.`,
  (t: string) => `As one of your constituents, I want you to know where I stand on ${t}.`,
  (t: string) => `You represent me, and I wanted to reach you directly about ${t}.`,
  (t: string) => `I live in your district, and ${t} is the issue that moved me to write today.`,
  (t: string) => `I don't write to elected officials often, but ${t} matters enough to me that I am writing now.`,
  (t: string) => `As a constituent, I'm asking you to hear me out on ${t}.`,
  (t: string) => `Your vote is the one that speaks for my household on ${t}, so I wanted you to hear from me directly.`,
  (t: string) => `I'm reaching out as someone you represent, because ${t} affects my family directly.`,
];

// A planning commission or a council is not a legislature. The writer is a
// resident of a place, their standing comes from where they live rather than
// from a district, and the thing in front of the body is an application or an
// ordinance rather than an issue they are lobbying on.
const OPENERS_LOCAL = [
  (t: string, place: string) => `I am a resident of ${place}, and I am writing about ${t}.`,
  (t: string, place: string) => `I live in ${place}, and I want to be on the record about ${t}.`,
  (t: string, place: string) => `As someone who lives in ${place}, I am writing to you about ${t}.`,
  (t: string, place: string) => `I am writing about ${t}. My home is in ${place}.`,
  (t: string, place: string) => `My household is in ${place}, and ${t} affects us directly.`,
];

// With no bill to name, "I am writing about this issue" says nothing: the next
// paragraph already says what they want. The opening then only states where
// they live, which is their standing with a local body.
const OPENERS_LOCAL_PLAIN = [
  (place: string) => `I am a resident of ${place}.`,
  (place: string) => `I live in ${place}.`,
  (place: string) => `My home is in ${place}.`,
  (place: string) => `I am writing as a resident of ${place}.`,
];

const OPENERS_COMMITTEE = [
  (c: string, t: string) => `As a member of the ${c}, you are one of the few people deciding what happens to ${t}.`,
  (c: string, t: string) => `You sit on the ${c}, which means ${t} is in your hands before it reaches anyone else.`,
  (c: string, t: string) => `Because you serve on the ${c}, your voice carries more weight than most on ${t}.`,
  (c: string, t: string) => `${t} is coming before the ${c}, and as a member, you will help decide its fate.`,
  (c: string, t: string) => `Few people have a real say over ${t} right now. As a member of the ${c}, you do.`,
];

const OPENERS_FLOOR = [
  (t: string) => `${t} is coming to your chamber for a vote, and your vote is the one that speaks for me.`,
  (t: string) => `With ${t} headed to the floor, I wanted you to hear from a constituent before you vote.`,
  (t: string) => `You will soon vote on ${t}, and I hope what I share below is part of what you weigh.`,
  (t: string) => `Before ${t} reaches a floor vote, I want my voice counted among your constituents.`,
  (t: string) => `The floor vote on ${t} is your chance to speak for people like me, and I'm asking you to take it.`,
];

const CLOSERS_COSPONSOR = [
  (b: string) => `I respectfully ask you to cosponsor ${b}.`,
  (b: string) => `Please add your name as a cosponsor of ${b}.`,
  (b: string) => `I'm asking you to put your name on ${b} as a cosponsor.`,
  (b: string) => `Cosponsoring ${b} would tell constituents like me that you're listening.`,
  (b: string) => `Please consider becoming a cosponsor of ${b}. It would mean a great deal to me.`,
];

const CLOSERS_COMMITTEE = [
  (v: string) => `I respectfully ask you to vote ${v} when it comes before your committee.`,
  (v: string) => `When your committee takes this up, please vote ${v}.`,
  (v: string) => `Please vote ${v} in committee. That vote matters more than most people realize.`,
  (v: string) => `As this moves through your committee, I'm asking for your ${v} vote.`,
  (v: string) => `Your committee vote is the one I'm counting on. Please vote ${v}.`,
];

const CLOSERS_BILL_VOTE = [
  (v: string, b: string) => `I respectfully ask you to vote ${v} on ${b}.`,
  (v: string, b: string) => `When ${b} comes to a vote, please vote ${v}.`,
  (v: string, b: string) => `Please cast a ${v} vote on ${b}.`,
  (v: string, b: string) => `I'm asking you, as my representative, to vote ${v} on ${b}.`,
  (v: string, b: string) => `A ${v} vote on ${b} is what I'm asking of you.`,
];

const CLOSERS_DEFAULT_SUPPORT = [
  `I respectfully ask for your support on this.`,
  `Please stand with constituents like me on this.`,
  `I'm asking for your support, and I'll be watching for it.`,
  `Your support on this would matter to my family and to many of your constituents.`,
  `Please give this your support.`,
  `I hope I can count on your support here.`,
];

const CLOSERS_DEFAULT_OPPOSE = [
  `I respectfully ask for your opposition to this.`,
  `Please stand against this on behalf of constituents like me.`,
  `I'm asking you to oppose this, and I'll be watching for it.`,
  `Your opposition to this would matter to my family and to many of your constituents.`,
  `Please push back on this.`,
  `I hope I can count on you to oppose this.`,
];

const THANKS_OPENERS = [
  (t: string) => `Thank you for your support on ${t}. As your constituent, I wanted you to hear directly that it matters.`,
  (t: string) => `I saw where you stood on ${t}, and I wanted to say thank you. Constituents notice.`,
  (t: string) => `As someone you represent, thank you for standing up on ${t}.`,
  (t: string) => `Your support on ${t} did not go unnoticed in my household. Thank you.`,
];

const THANKS_CLOSERS = [
  `Thank you again for your leadership, and please keep championing this.`,
  `Please keep pushing. You have constituents behind you.`,
  `Thank you again. Please see this through to the finish.`,
  `Gratitude is rare in your inbox, I imagine. Please know this stand earned it.`,
];

// Openers for officials who do not VOTE on legislation — mayors, county
// executives, commissioners, governors. "Your vote speaks for me" to a mayor
// reads as a form letter that doesn't know who it's talking to.
const OPENERS_EXECUTIVE = [
  (t: string) => `As one of your constituents, I want you to know where I stand on ${t}.`,
  (t: string) => `You represent me, and I wanted to reach you directly about ${t}.`,
  (t: string) => `I'm reaching out as someone you serve, because ${t} affects my family directly.`,
  (t: string) => `I don't write to elected officials often, but ${t} matters enough to me that I am writing now.`,
  (t: string) => `As a resident you represent, I'm asking you to hear me out on ${t}.`,
];

// Direction-neutral closers: used when we don't know support vs oppose —
// defaulting an opposer to "I ask for your support" inverts their position.
const CLOSERS_NEUTRAL = [
  `I ask you to act on this, and to weigh what I've shared here when you do.`,
  `Please take this seriously and act on it. I will be following what you do.`,
  `I'm asking you to give this your attention and to act with constituents like me in mind.`,
  `Please treat this with the urgency it deserves.`,
  `I hope what I've shared here informs what you do next on this.`,
];

const EXECUTIVE_TITLE = /mayor|executive|commissioner|supervisor|governor|council|clerk|assessor|treasurer|attorney|sheriff|auditor|controller/i;
// Non-voting House delegations: delegates and the resident commissioner can
// cosponsor and speak, but cannot cast floor votes.
const NON_VOTING = new Set(['DC', 'PR', 'GU', 'VI', 'AS', 'MP']);

// Phrases that ask an official to back a bill, and phrases that ask them to stop it. {O} stands for the bill itself (its number, "it",
// "the bill"), so a phrase counts only when it is aimed at the bill: "pass AB 233" and "kill it" are a side, "stop stalling" and
// "aides stop quitting" are not. A phrase that is negated ("do not pass", "don't let it die") means the other side.
const CONN = '(?:\\s+(?:on|for|to|of|against|in))?,?\\s+';
const verbs = (v: string) => `(?:${v})(?:s|es)?${CONN}{O}`;
const SUPPORT_PHRASES = [
  verbs('vote yes|vote for|vote in favor of|say yes|support|pass|back|approve|advance|enact|sign on|sign|co-?sponsor|move forward|move|bring|take up|adopt'),
  'send {O} to the (?:floor|governor)',
  'get {O} (?:passed|approved|enacted|signed|to the floor|out of committee|a (?:vote|hearing))',
  'make {O} (?:law|happen)',
  'give {O} (?:your |a )?(?:yes|support)',
  '{O} (?:should|must|needs to) (?:pass|become law)',
  'keep {O} alive',
  'let {O} (?:pass|become law|move forward|advance)',
  'stop (?:delaying|stalling|blocking|killing|burying|ignoring|sitting on) {O}',
  'fund\\b[^.!?]{0,40}\\b(?:through|with|via) {O}',
  'stand (?:with|for)\\b[^.!?]{0,50}\\b(?:on|behind) {O}',
];
// Neutral requests ("act on AB 233") count for a support campaign only.
const SUPPORT_ONLY_PHRASES = [verbs('act on|vote on|hear|schedule|bring up|champion|prioritize|fight for')];
const OPPOSE_PHRASES = [
  verbs('vote no|vote against|vote down|oppose|reject|kill|block|stop|defeat|veto|against|say no|scrap|shelve|table|gut|water down|sink|withdraw'),
  'vote {O} down',
  'let {O} (?:die|fail|stall|expire|sit)',
  'keep {O} from (?:becoming law|passing|moving|advancing)',
  'send {O} back',
  '{O} (?:should|must|will)? ?(?:never|not) (?:become|be) (?:law|passed)',
  'give {O} (?:your |a )?no\\b',
  'make sure {O} (?:dies|fails)',
];
const NEGATION = /\b(?:do not|don'?t|dont|never|cannot|can'?t|won'?t|not)\b[^.!?\n,;]{0,18}$/i;

function billPattern(billRef: string | null): string {
  const bill = (billRef || '').replace(/[.\s]+/g, '');
  const ref = bill ? [...bill].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[.\\s]*') : '';
  return `(?:${ref ? ref + '|' : ''}it|them|the bill|this bill|the measure|this measure|the proposal|this proposal|this legislation|the legislation)`;
}

/** How many times the ask uses these phrases un-negated (`plain`) and negated (`negated`), each aimed at the bill. */
function countPhrases(ask: string, billRef: string | null, phrases: string[]): { plain: number; negated: number } {
  const obj = billPattern(billRef);
  let plain = 0;
  let negated = 0;
  for (const ph of phrases) {
    const re = new RegExp(`\\b${ph.split('{O}').join(obj)}(?![\\w-])`, 'gi');
    for (const m of ask.matchAll(re)) (NEGATION.test(ask.slice(0, m.index ?? 0)) ? negated++ : plain++);
  }
  return { plain, negated };
}

/** Own-side evidence and other-side evidence in the ask. A negated phrase of the other side ("do not let it die") counts as own side, and the reverse. */
function sideCounts(ask: string, billRef: string | null, side: 'support' | 'oppose'): { own: number; other: number } {
  const mine = side === 'support' ? [...SUPPORT_PHRASES, ...SUPPORT_ONLY_PHRASES] : OPPOSE_PHRASES;
  const theirs = side === 'support' ? OPPOSE_PHRASES : SUPPORT_PHRASES;
  const m = countPhrases(ask, billRef, mine);
  const t = countPhrases(ask, billRef, theirs);
  return { own: m.plain + t.negated, other: t.plain + m.negated };
}

/**
 * Validate an AI-written ask against a campaign's precise ask: it must name
 * the bill and match the direction. Anything off falls back to the pools.
 */
export function validateCampaignAsk(
  ask: string,
  billRef: string | null,
  verb: 'support' | 'oppose' | null,
  stageGoal: string | null | undefined,
  campaignAsk?: string | null
): boolean {
  return campaignAskProblem(ask, billRef, verb, stageGoal, campaignAsk) === 'ok';
}

/**
 * Which test an ask fails, in the order validateCampaignAsk applies them. 'wrong_side' is a true contradiction (a phrase for the other
 * side aimed at the bill); 'no_same_side' only means no phrase for the campaign's side was found.
 */
export function campaignAskProblem(
  ask: string,
  billRef: string | null,
  verb: 'support' | 'oppose' | null,
  stageGoal: string | null | undefined,
  campaignAsk?: string | null
): 'ok' | 'bad_length' | 'no_bill' | 'wrong_side' | 'no_same_side' {
  const a = (ask || '').trim();
  if (a.length < 10 || a.length > 300) return 'bad_length';
  if (billRef) {
    const norm = (s: string) => s.toLowerCase().replace(/[.\s]+/g, '');
    if (!norm(a).includes(norm(billRef))) return 'no_bill';
  }
  if (stageGoal === 'cosponsor') return /cosponsor/i.test(a) ? 'ok' : 'no_same_side';
  // The campaign's own ask sentence is always acceptable.
  const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (campaignAsk && flat(a) === flat(campaignAsk)) return 'ok';
  // The ask may be in the person's own words, so it needs no stock verb. It must name the bill (above), ask for the campaign's side with
  // a phrase aimed at the bill, and ask for nothing from the other side.
  if (verb === 'oppose' || verb === 'support') {
    const side = sideCounts(a, billRef, verb);
    if (side.other > 0) return 'wrong_side';
    return side.own > 0 ? 'ok' : 'no_same_side';
  }
  return 'ok';
}

/**
 * "I'm a constituent", stated outright, for state legislators.
 *
 * Federal mail goes through CWC, which carries the sender's name and address
 * in its own fields and verifies the address against the seat before it
 * delivers. State mail has none of that: it arrives as ordinary email, and
 * offices trade on constituency, so a letter that does not say it is read as
 * though it might be from anywhere.
 *
 * Deterministic on purpose. The core prompt bans "I am writing to you as
 * your constituent" as a stock phrase, because at volume one fixed opener is
 * the bot fingerprint a legislator spots instantly. Asking the model for the
 * claim would fight that rule and still leave it to chance. This line is
 * ours, it is always present, and it carries the district number, which is
 * the part an office can actually check.
 *
 * The official was matched to this sender by their own address, so the
 * official's district is the sender's district.
 */
export function constituentLine(
  official: Official,
  city: string,
  stateCode: string,
): string | null {
  // Local openers name the place in the first sentence, so a separate
  // standing line would say it twice.
  if (official.level === 'local') return null;
  if (official.level !== 'state') return null;
  const district = (official.district || '').trim();
  if (district) {
    const chamber =
      official.chamber === 'upper'
        ? 'Senate'
        : lowerChamberName(official.state || stateCode);
    const label = /^\d+$/.test(district) ? `District ${district}` : district;
    return `I am a constituent in ${chamber} ${label}.`;
  }
  return city ? `I am a constituent in ${city}, ${stateCode}.` : 'I am a constituent in your district.';
}

export function buildEnvelope(
  core: string,
  official: Official,
  opts: {
    intent?: 'persuade' | 'thank';
    committeeName: string | null;
    verb: 'support' | 'oppose' | null;
    billRef: string | null;
    stageGoal: string | null | undefined;
    headline: string;
    senderName: string;
    city: string;
    stateCode: string;
    zip: string;
    /** AI-drafted subject from the core pass — used only when no bill ref
     * gives us a precise ask to put in the subject line. */
    coreSubject?: string | null;
    /** The drafted subject when it passed the truth check against the person's own words (core-draft decides), else null. */
    personalSubject?: string | null;
    /** True when coreSubject is the model's own line (not one built in code). A model line that is not personalSubject is never sent to Congress. */
    coreSubjectDrafted?: boolean;
    /** Email, else name: picks the variant for state and local letters. Falls back to senderName. */
    senderKey?: string;
    /** Street address, only so a federal subject can be checked for it (the chambers carry it in its own field). */
    senderStreet?: string;
    /** Language of the subject pool for state and local letters. Default English. */
    subjectLanguage?: SubjectLang;
    /** The campaign's short topic phrase, used in a pool subject when the headline cannot be. */
    topicPhrase?: string | null;
    /** AI-drafted opening in the sender's voice (no official facts). Used
     * outside committee/floor contexts, where facts require the pools. */
    coreOpening?: string | null;
    /** AI-drafted closing ask in the sender's voice. Campaign asks are only
     * used when validateCampaignAsk passed upstream. */
    coreAsk?: string | null;
    /** false for messages delivered through CWC: the chambers carry the
     *  sender's name and address in separate fields and ask that neither
     *  appear in the text, so the draft ends with the ask. Default true. */
    signature?: boolean;
    /** The sender's own words in the language they wrote (Spanish today),
     *  appended after the ask so the official gets both the English letter
     *  and the original. Plain lines only: no closing, no name. */
    originalWords?: { language: SupportedLanguage; text: string } | null;
    /** Text that may name a companion bill (the campaign's description, ask and points). */
    campaignText?: string;
  }
): OfficialMessage {
  const lastName = official.lastName || official.name.split(' ').pop() || official.name;
  const sal = salutationTitle(official.title);
  const target = opts.billRef ?? 'this issue';
  const voteWord = opts.verb === 'oppose' ? 'no' : 'yes';
  const seed = `${opts.senderName}|${opts.zip}|${opts.headline}`;
  const pick = <T,>(pool: T[]): T => pool[seededIndex(seed, pool.length)];
  // Local legislators (council members, commissioners, trustees) get the
  // legislative phrasing; mayors/supervisors/executives get the executive one.
  const isExecutive = /mayor|supervisor|executive|governor/i.test(official.title || '') || (official.level !== 'local' && EXECUTIVE_TITLE.test(official.title || ''));
  const isNonVotingDelegate = official.level === 'federal' && NON_VOTING.has((official.state || '').toUpperCase());

  // A cosponsor ask goes only to members of the chamber the bill is in. To the other chamber the ask is to support the bill,
  // or its companion in that chamber when the campaign names one. The same core letter goes to everyone; only the ask is tailored.
  const cosponsorAsk = opts.stageGoal === 'cosponsor' || /co-?sponsor/i.test(opts.coreAsk ?? '');
  const otherChamber = !!opts.billRef && cosponsorAsk && opts.intent !== 'thank' && inOtherChamber(opts.billRef, official);
  const companion = otherChamber ? companionFor(opts.campaignText ?? '', opts.billRef, official) : null;
  const supportAsk = otherChamber ? `Please support ${opts.billRef}${companion ? `, or its companion ${companion}` : ''}.` : null;

  let subject: string;
  let opener: string;
  let closer: string;
  if (opts.intent === 'thank') {
    subject = opts.billRef ? `Thank you for standing with us on ${opts.billRef}` : 'Thank you for your leadership';
    opener = pick(THANKS_OPENERS)(target);
    closer = pick(THANKS_CLOSERS);
  } else {
    // Congress (CWC and web form) keeps the code-built subject exactly as it was; a model line that is not true to the person never goes there.
    const sender = { name: opts.senderName, street: opts.senderStreet };
    const legacyDrafted = opts.coreSubjectDrafted && !opts.personalSubject ? '' : opts.coreSubject?.trim();
    const legacy = opts.billRef
      ? otherChamber
        ? `Please support ${opts.billRef}`
        : opts.stageGoal === 'cosponsor'
        ? `Please cosponsor ${opts.billRef}`
        : `Please ${opts.verb === 'oppose' ? 'oppose' : 'support'} ${opts.billRef}`
      : // A kept line goes to Congress only inside the delivery rules (length, no name or street, no dashes); else the code-built one.
        (legacyDrafted && !federalSubjectProblem(stripDashes(legacyDrafted), sender) ? legacyDrafted : '') ||
        noBillFederalSubject(opts.headline, opts.city);
    if (official.level === 'federal') {
      subject = federalSubjectProblem(stripDashes(legacy), sender) ? GENERIC_FEDERAL_SUBJECT : legacy;
    } else {
      // State and local (email): their own true line, with the bill in front; otherwise a plain variant picked per sender.
      const personal = opts.personalSubject?.trim() ? (opts.billRef ? withBillRef(opts.personalSubject.trim(), opts.billRef) : opts.personalSubject.trim()) : null;
      subject =
        personal ??
        pooledSubject({
          senderKey: opts.senderKey?.trim() || opts.senderName,
          billRef: opts.billRef,
          verb: opts.billRef ? (otherChamber ? 'support' : opts.stageGoal === 'cosponsor' ? 'cosponsor' : opts.verb) : opts.verb,
          topic: opts.headline,
          topicPhrase: opts.topicPhrase,
          city: opts.city,
          language: opts.subjectLanguage,
          canVote: !isExecutive,
        });
    }

    // Openers: committee/floor lines carry real facts, so they come from the
    // seeded pools; everywhere else the sender's own AI-written opening wins.
    if (opts.committeeName) {
      opener = pick(OPENERS_COMMITTEE)(opts.committeeName, target);
    } else if ((opts.stageGoal === 'floor_house' || opts.stageGoal === 'floor_senate') && !isNonVotingDelegate) {
      opener = pick(OPENERS_FLOOR)(target);
    } else {
      if (official.level === 'local') {
        // Where they live is the whole of their standing here, so it goes in
        // the first sentence rather than in a signature block.
        // City and state read as a place. A ZIP+4 in a sentence reads as a form.
        const place =
          [opts.city, opts.stateCode].filter(Boolean).join(', ') ||
          (opts.zip ? `ZIP code ${opts.zip.slice(0, 5)}` : '') ||
          'this city';
        // Where they live and who they are, when both exist: the core opening already holds their standing, so the place joins it.
        const core = opts.coreOpening?.trim() ?? '';
        const standing = core ? writerStandings([core])[0] : null;
        opener = standing
          ? opts.city && core.toLowerCase().includes(opts.city.toLowerCase())
            ? core
            : standingOpening(standing, { city: place, topic: opts.billRef ?? null }).replace(/ and I am writing to you as your constituent\.$/, '.')
          : core && opts.city && core.toLowerCase().includes(opts.city.toLowerCase())
          ? core
          : opts.billRef ? pick(OPENERS_LOCAL)(target, place) : pick(OPENERS_LOCAL_PLAIN)(place);
      } else {
        opener = opts.coreOpening?.trim() || pick(isExecutive || isNonVotingDelegate ? OPENERS_EXECUTIVE : OPENERS_DEFAULT)(target);
      }
    }

    // Closers: committee asks stay pooled (they reference the committee);
    // otherwise the sender's validated AI ask wins, pools as fallback.
    if (opts.committeeName) {
      closer = pick(CLOSERS_COMMITTEE)(voteWord);
    } else if (supportAsk) {
      closer = supportAsk;
    } else if (opts.coreAsk?.trim()) {
      closer = opts.coreAsk.trim();
    } else if (opts.stageGoal === 'cosponsor' && opts.billRef) {
      closer = pick(CLOSERS_COSPONSOR)(opts.billRef);
    } else if (isNonVotingDelegate && opts.billRef) {
      // Delegates cannot cast floor votes — but they can cosponsor and speak.
      closer = pick(CLOSERS_COSPONSOR)(opts.billRef);
    } else if (opts.billRef && opts.verb) {
      closer = pick(CLOSERS_BILL_VOTE)(voteWord, opts.billRef);
    } else if (!opts.verb) {
      closer = pick(CLOSERS_NEUTRAL);
    } else {
      closer = pick(opts.verb === 'oppose' ? CLOSERS_DEFAULT_OPPOSE : CLOSERS_DEFAULT_SUPPORT);
    }
  }

  // The core is the constituent's approved text and is NEVER altered; the
  // frame (subject, opener, closer) is ours to scrub.
  const originalBlock = opts.originalWords?.text?.trim() ? `\n\n${formatOriginalWordsBlock(opts.originalWords)}` : '';
  // Sits between the greeting and the opener so it is the first thing read,
  // which is how an office triages. Absent for every non-state official, and
  // absent on CWC-bound drafts (signature === false): those chambers carry
  // the address in their own fields, ask that it not appear in the text, and
  // verify constituency against the seat before delivering, so the claim is
  // both redundant and against the rules there.
  // One constituent line only: when the opening already says the writer is a constituent, this line would say it a second time.
  const openerSaysConstituent = opts.intent !== 'thank' && /\b(?:I am|I'm)\s+(?:a|your|one of your)\s+constituent|\bas\s+(?:a|your|one of your)\s+constituents?\b|\bfrom a constituent\b/i.test(opener);
  const claim = opts.signature === false || openerSaysConstituent ? null : constituentLine(official, opts.city, opts.stateCode);
  const intro = claim ? `${claim}\n\n` : '';
  return {
    subject: stripDashes(subject),
    body:
      opts.signature === false
        ? `Dear ${sal} ${lastName},\n\n${intro}${stripDashes(opener)}\n\n${core}\n\n${stripDashes(closer)}${originalBlock}`
        : `Dear ${sal} ${lastName},\n\n${intro}${stripDashes(opener)}\n\n${core}\n\n${stripDashes(closer)}${originalBlock}\n\nSincerely,\n${opts.senderName}\n${opts.city}, ${opts.stateCode} ${opts.zip}`,
  };
}
