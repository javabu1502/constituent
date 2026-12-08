/**
 * Letter mode of the fidelity checks. Elaboration is allowed: a letter may
 * connect and explain what the supporter said, what the organization's points
 * say, and what the bill is about as its title, the campaign description or
 * the points state it. It may not carry invented specifics: numbers, dates,
 * quotes, relatives or jobs the supporter did not give, claims about what the
 * bill does beyond the material, or claims about the official.
 *
 * These run after generation as a backstop to the prompt. A sentence that
 * fails is dropped; the retry loop in core-draft.ts names it first.
 */
import { classifyAnswer } from './answer-kind';
import { carriesPersonFact, detectAiCadence, detectGlue, detectUnsourcedStats, licensedNumbers, sharesVerbatimRun } from './message-quality';
import { splitSentences, talkingPointCoverage, appendMissingPoints } from './talking-points';
import { splitSentencesRaw, mapSentences } from './sentences';

const FILLER = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'has', 'are', 'was', 'were', 'will', 'would', 'should', 'could',
  'they', 'them', 'their', 'there', 'which', 'when', 'what', 'who', 'into', 'about', 'because', 'been', 'but', 'not', 'our',
  'your', 'you', 'its', 'also', 'more', 'most', 'much', 'such', 'than', 'then', 'very', 'just', 'can', 'may', 'all', 'any',
]);

/** Content stems (first five letters) of a text, filler removed. */
export function contentStems(text: string): string[] {
  return [
    ...new Set(
      (text.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? [])
        .map((w) => w.replace(/'s$/, ''))
        .filter((w) => !FILLER.has(w))
        .map((w) => w.slice(0, 5)),
    ),
  ];
}

/** The fraction of a sentence's content stems found in the source text. */
function supportOf(sentence: string, source: string, ignore: string[] = []): number {
  const stems = contentStems(sentence).filter((s) => !ignore.includes(s));
  if (stems.length === 0) return 1;
  const have = new Set(contentStems(source));
  return stems.filter((s) => have.has(s)).length / stems.length;
}

/** The official title of a bill often ends in a drafting number ("(BDR 43-156)"). Never shown to a model or a reader. */
export function cleanBillTitle(title: string | null | undefined): string | null {
  const t = (title || '').replace(/\(?\s*BDR\s*[\d-]+\s*\)?/gi, '').replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim();
  return t || null;
}

/**
 * The title as a guard against pasting official text, or null when the title is the bill's own name.
 * "Child Care for Working Families Act" is what people call the bill, so a letter may say it; a long title
 * ("AN ACT relating to child care; revising...", "To amend title 42...") is official text a person never writes.
 */
export function officialTitleGuard(title: string | null | undefined): string | null {
  const t = cleanBillTitle(title);
  if (!t) return null;
  const isName = /\bAct(?:\s+of\s+(?:19|20)\d{2})?$/i.test(t) && !/^(?:an act|a bill|to\s|relating|revis|making|concerning)/i.test(t) && t.split(/\s+/).length <= 14;
  return isName ? null : t;
}

/** Supporter turns that are answers. Declines ("skip", "I'd rather not say") and "just write it" are not their words. */
export function answerTurns<T extends { role: string; content: string }>(interview: T[]): T[] {
  return interview.filter((m) => m.role !== 'user' || classifyAnswer(m.content) === 'answer');
}

const RELATIVES =
  /\b(father|mother|dad|mom|brother|sister|husband|wife|son|daughter|kids|children|child|grandmother|grandfather|grandson|granddaughter|uncle|aunt|cousin|boss|neighbors?|partner)\b/gi;
const LIFE_VERBS =
  /\b(served|worked|works|teach|teaches|taught|drove|drive|drives|diagnosed|retired|laid off|evicted|grew up|raised|graduated|struggled|fired|enlisted|deployed)\b/gi;
const DATE = /\b(?:(?:January|February|March|April|June|July|August|September|October|November|December|May)\s+(?:\d{1,2}(?:,\s*)?)?(?:19|20)\d{2}|(?:19|20)\d{2})\b/g;
const OFFICIAL_CLAIM = /\byou(?:'ve| have)?\s+(?:voted|always|promised|said|supported|opposed|sponsored|ignored|failed)\b|\byour\s+(?:record|vote|votes|position|history)\b/i;
const QUOTE = /["“]([^"”]{8,})["”]/;

const stemOf = (w: string) => w.toLowerCase().slice(0, 4);

export interface LetterContext {
  /** Everything the supporter said (their own turns and story box). */
  supporter: string;
  /** The organization's material: headline, description, clean title, topic, points. */
  material: string;
  /** The bill's short number(s), e.g. "AB1", "SB 12". */
  billRef?: string | null;
  /** The bill's official title, never to be pasted. */
  billTitle?: string | null;
  /** No campaign and no stated goal: the letter may not invent a remedy. */
  noGoal?: boolean;
  /** The organization's material is in another language than the letter: claims about the bill cannot be compared by words, so they stand. */
  foreignMaterial?: boolean;
  /** The organization's talking points, one per entry (round 2: carried points are checked sentence by sentence). */
  points?: string[];
}

// ---- round 2: a cause or a general fact nobody stated (B7), an organization point written as their own experience (B6), and a block of points (B1)

export const CAUSAL_WHY = 'cause or general fact nobody stated';
export const ADDRESSED_WHY = 'says their concern is addressed, which they did not say';
export const PERSONAL_WHY = 'organization point written as their own experience';

const CAUSAL_MARKER = /\b(?:is what (?:drove|caused|led to|forced|made)|(?:drove|caused|led to|forced|resulted in) the|that(?:'s| is) why|this is why|which is why|is why|exists? because|because|which means|is the reason(?: why| that)?|the reason (?:why|that|is))\b/i;
/**
 * ", which is a road I can feel myself on", ", and that is why I am afraid": a trailing clause on a sentence that carries an organization
 * point and makes a claim about the writer (I, me, my, we, our) that their own words do not support. The point stays, the clause goes.
 */
const SELF_TAIL = /,\s+(?:which|that|and that|and this|and it)\b[^.!?]*(?:\b(?:I|we)\s+(?:am|are|can|could|have|had|feel|felt|live|lived|know|see|saw|face|faced|struggle|lost|went|take|took|need|worry|fear|send|ship|do|did)\b|\bmy\s+(?:own|family|health|life|home|mother|father|kids?|children|community|neighbou?rs?|town|friends?|wife|husband|body|age)\b|\bmyself\b|\bour\s+(?:family|community|town|home|health)\b)/i;
function selfTailProblem(s: string, ctx: LetterContext): { cutAt: number } | null {
  const m = SELF_TAIL.exec(s);
  if (!m || !ctx.points?.length) return null;
  if (talkingPointCoverage(s.slice(0, m.index), ctx.points).covered.length === 0) return null;
  const tail = s.slice(m.index + 1);
  if (ASK_CLAUSE.test(tail.replace(/^\s*(?:which|that|and that|and this|and it)\s+(?:is\s+)?(?:why\s+)?/i, ''))) return null;
  const st = stems4(tail);
  if (st.length === 0 || coverage(st, new Set(stems4(ctx.supporter))) >= 0.5) return null;
  // A clause that picks up a word only the person used is their own sentence joined to the point: the weave, not an invented claim.
  const personal = personalStems(ctx.supporter, ctx.material);
  if (st.some((x) => personal.has(x))) return null;
  // Four words in a row that are theirs ("it is not just about the high schoolers"): their own sentence, joined to the point.
  if (sharesVerbatimRun(ctx.supporter, tail, 4)) return null;
  return { cutAt: m.index };
}

/** "..., so that concern is addressed": a verdict on their worry that they never gave. */
const ADDRESSED = /\b(?:(?:that|this|the|your|my|their)\s+)?(?:concerns?|worr(?:y|ies)|doubts?|fears?)\s+(?:is|are|would be|will be|gets?)\s+(?:already\s+|fully\s+|now\s+)?(?:addressed|answered|resolved|met|handled|covered|taken care of)\b/i;
function addressedProblem(s: string, ctx: LetterContext): { cutAt: number } | null {
  const m = ADDRESSED.exec(s);
  if (!m || ADDRESSED.test(ctx.supporter)) return null;
  const comma = s.lastIndexOf(',', m.index);
  return { cutAt: comma >= 0 ? comma : m.index };
}
/** A clause that only states what the writer wants or asks is not a claim about the world. */
const ASK_CLAUSE = /^\W*(?:(?:i|we)\s+(?:am|are|\'m|\'re)?\s*(?:ask\w*|want\w*|urge|hope|support|write|writ\w+|believe|am writing)\b|please\b)/i;
const stems4 = (t: string): string[] => [...new Set((t.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []).map((w) => w.replace(/'s$/, '')).filter((w) => !FILLER.has(w) && !['they', 'them', 'their', 'thos', 'these', 'those', 'what', 'were', 'does', 'did'].includes(w)).map((w) => w.slice(0, 4)))];
const coverage = (side: string[], unit: Set<string>): number => (side.length ? side.filter((x) => unit.has(x)).length / side.length : 1);

/**
 * The specifics a clause may not bring in: a number, a date, a named person, place or organization, a quotation, or a statistic
 * or study that appears nowhere in what the person said, the organization's points, the campaign description, the bill title and
 * summary, or the bill reference. Connecting and explanatory filler holds none of these, and a clause with none of them is never cut
 * as "a cause nobody stated". Empty when the clause is clean.
 */
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const ALWAYS_NAMED_OK = new Set(['i', 'congress', 'senate', 'house', 'legislature', 'assembly', 'senator', 'senators', 'representative', 'representatives', 'american', 'americans', 'united', 'states', 'state', 'federal', 'bill', 'act', 'council', 'board', 'mayor', 'governor', 'president', 'constitution']);
const BIG_NUMBER_WORDS = /\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?)\b/gi;
const STUDY_CLAIM = /\b(?:research|studies|a study|experts?|data|evidence|surveys?|polls?|reports?)\s+(?:shows?|has shown|have shown|finds?|found|suggests?|proves?|indicates?)\b|\baccording to\b/i;
export function inventedSpecifics(text: string, ctx: LetterContext): string[] {
  const source = `${ctx.supporter} ${ctx.material} ${(ctx.points ?? []).join(' ')} ${ctx.billRef ?? ''} ${ctx.billTitle ?? ''}`;
  const srcLower = source.toLowerCase();
  const out: string[] = [];
  const licensed = licensedNumbers(source);
  for (const m of text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
    const v = parseFloat(m.replace(/,/g, ''));
    if (Number.isFinite(v) && !licensed.has(v)) out.push(m);
  }
  for (const m of detectUnsourcedStats(text, source)) if (!out.includes(m)) out.push(m);
  for (const m of text.match(BIG_NUMBER_WORDS) ?? []) if (!srcLower.includes(m.toLowerCase().replace(/s$/, ''))) out.push(m);
  for (const m of text.match(new RegExp(`\\b(?:${MONTHS})\\b(?=\\s+\\d)`, 'g')) ?? []) if (!srcLower.includes(m.toLowerCase())) out.push(m);
  const quote = QUOTE.exec(text);
  if (quote && !srcLower.includes(quote[1].toLowerCase().replace(/[.,]$/, ''))) out.push(`"${quote[1]}"`);
  const study = STUDY_CLAIM.exec(text);
  if (study && !srcLower.includes(study[0].toLowerCase())) out.push(study[0]);
  // Named people, places and organizations: a capitalised word in the middle of a sentence, or a short acronym, that nothing licenses.
  const words = text.match(/[A-Za-z][A-Za-z'.-]*/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[.'-]+$/, '');
    const acronym = /^[A-Z]{2,}$/.test(w);
    const capital = /^[A-Z][a-z]{2,}$/.test(w) && i > 0 && !new RegExp(`[.!?]\\s+${w}\\b`).test(text);
    if (!acronym && !capital) continue;
    const lower = w.toLowerCase();
    if (ALWAYS_NAMED_OK.has(lower) || new RegExp(`\\b${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(srcLower)) continue;
    out.push(w);
  }
  return [...new Set(out)];
}

/** The units a causal claim may rest on: everything they said as one, and each sentence or point of the organization's material. */
function supportUnits(ctx: LetterContext): Set<string>[] {
  const units = [ctx.supporter, ...splitSentencesRaw(ctx.material, { loose: true, newlines: true }), ...(ctx.points ?? [])].filter((u) => u.trim());
  return units.map((u) => new Set(stems4(u)));
}

/**
 * A clause is supported when, taken as a whole, one of these holds it: any one organization point, the campaign description or
 * bill summary, everything the person said (all their turns joined), or all of those together. The check never asks for one
 * sentence to hold both halves of a claim, so the second half of an organization point ("..., so veterans do not have to prove the
 * cause themselves") stands when a letter words it its own way.
 */
function clauseSupported(clause: string, ctx: LetterContext): boolean {
  const st = stems4(clause);
  if (st.length === 0) return true;
  const units = [...(ctx.points ?? []), ctx.material, ctx.supporter, ...splitSentencesRaw(ctx.material, { loose: true, newlines: true })];
  if (units.some((u) => u.trim() && coverage(st, new Set(stems4(u))) >= 0.5)) return true;
  return coverage(st, new Set(stems4(`${ctx.supporter} ${ctx.material} ${(ctx.points ?? []).join(' ')}`))) >= 0.6;
}

/**
 * The second half of an organization point: the sentence before the clause makes one of the points, and the clause shares a content
 * word with that same point ("..., so the cost would not fall on parents" after the point "paid by the state fund, not by raising
 * what parents pay"). A letter words the end of a point its own way, and that is never a cause nobody stated.
 */
function continuesPoint(s: string, cutAt: number, clauseText: string, ctx: LetterContext): boolean {
  if (!ctx.points?.length) return false;
  const head = new Set(stems4(s.slice(0, cutAt)));
  const clause = stems4(clauseText);
  return ctx.points.some((pt) => {
    const ps = stems4(pt);
    // The sentence before the clause is, in substance, this point (three content words in common), and the clause brings a word of the point that the sentence before it did not.
    return ps.filter((x) => head.has(x)).length >= 3 && clause.some((x) => ps.includes(x) && !head.has(x));
  });
}

/** A sentence that joins two clauses with a cause ("is why", "because", "which means"), where neither the person nor the organization said it. When unsure the sentence stands. */
function causalProblem(s: string, ctx: LetterContext): { cutAt: number } | null {
  const m = CAUSAL_MARKER.exec(s);
  if (!m) return null;
  const after = s.slice(m.index + m[0].length);
  if (ASK_CLAUSE.test(after) || REFLECTION.test(after)) return null;
  const before = stems4(s.slice(0, m.index));
  const rest = stems4(after);
  if (before.length < 2 || rest.length < 1) return null;
  // "..., which matters because my company has 22 people": a cause that is a first-person fact of theirs, held in their own words, is theirs.
  if (/^\s*(?:my|our|i|we)\b/i.test(after) && coverage(rest, new Set(stems4(ctx.supporter))) >= 0.6) return null;
  // Cut at the comma that opens the unsupported clause (", and that shortfall is why ..."), else at the marker itself.
  const comma = s.lastIndexOf(',', m.index);
  const cutAt = comma >= 0 ? comma : m.index;
  const ok = supportUnits(ctx).some((u) => coverage(before, u) >= 0.6 && coverage(rest, u) >= 0.6) || clauseSupported(s.slice(cutAt), ctx) || continuesPoint(s, cutAt, after, ctx);
  // Round 5: connecting and explanatory filler stays. The clause is cut only when it brings a specific nobody gave.
  return ok || inventedSpecifics(s.slice(cutAt), ctx).length === 0 ? null : { cutAt };
}

/** "..., and the harm to their lives keeps going", "..., so the money does not have to come from somewhere else": a trailing clause with next to nothing behind it. */
function trailingProblem(s: string, ctx: LetterContext): { cutAt: number } | null {
  const m = /,\s+(?:and|so|which is|which are)\s+/i.exec(s);
  if (!m) return null;
  const tail = s.slice(m.index + m[0].length);
  if (ASK_CLAUSE.test(tail) || /\bwhy\s+(?:i|we)\s+(?:am\s+|are\s+)?(?:ask|want|urge|support|writ|hope)/i.test(tail)) return null;
  const st = stems4(tail);
  if (st.length < 3 || REFLECTION.test(tail)) return null;
  const all = new Set(stems4(`${ctx.supporter} ${ctx.material} ${(ctx.points ?? []).join(' ')}`));
  return coverage(st, all) < 0.34 && !clauseSupported(tail, ctx) && !continuesPoint(s, m.index, tail, ctx) && inventedSpecifics(tail, ctx).length > 0 ? { cutAt: m.index } : null;
}

/** "Part-time rentals like mine add income for homeowners": a general claim drawn from their own case. */
function likeMineProblem(s: string, ctx: LetterContext): boolean {
  return /\b[a-z]+s\s+like\s+(?:mine|ours|us)\b/i.test(s) && coverage(stems4(s), new Set(stems4(`${ctx.supporter} ${ctx.material}`))) < 0.7 && inventedSpecifics(s, ctx).length > 0;
}

/** Content stems only the supporter used (not the organization's material): what makes a sentence theirs. */
export function personalStems(supporter: string, material: string): Set<string> {
  const org = new Set(stems4(material));
  return new Set(stems4(supporter).filter((x) => !org.has(x) && x.length >= 4));
}
const hasPersonal = (sentence: string, ctx: LetterContext, personal: Set<string>): boolean =>
  stems4(sentence).some((x) => personal.has(x)) || (sentence.match(/\d[\d,.]*/g) ?? []).some((n) => new RegExp(`(?<![\\d,.])${n.replace(/[.,]+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d])`).test(ctx.supporter));

const EXPERIENCE =
  /\b(?:i|we)\s+(?:have\s+|often\s+|also\s+|always\s+)?(?:see|saw|seen|watch\w*|know|work\w*|treat\w*|deal\w*|hear\w*|experienc\w*|witness\w*|live|lived)\b|\bin my (?:work|job|experience|practice|years|career|unit|hospital|town|county)\b|\b(?:keeps?|leaves?|puts?|costs?|hurts?|forces?|makes?)\s+(?:me|us)\b|\b\w+s\s+like\s+(?:mine|ours)\b|\bour\s+(?:hospital|unit|clinic|school|district|county|employer)\b/i;

/** The talking point a sentence carries, when it carries exactly the words of one. */
export function pointCarried(sentence: string, points: string[]): string | null {
  const { covered } = talkingPointCoverage(sentence, points);
  return covered.length === 1 ? covered[0] : null;
}

function personalPointProblem(s: string, ctx: LetterContext): boolean {
  if (!ctx.points?.length || !EXPERIENCE.test(s) || !pointCarried(s, ctx.points)) return false;
  return !hasPersonal(s, ctx, personalStems(ctx.supporter, ctx.material));
}

/**
 * Three or more consecutive sentences that are each a talking point with nothing from the person in them: the points were
 * appended as a block instead of worked into what they said. Only when the person gave content of their own.
 */
export function pointBlockRun(body: string, ctx: LetterContext): string[] | null {
  if (!ctx.points?.length || ctx.supporter.trim().split(/\s+/).length < 8) return null;
  let run: string[] = [];
  for (const f of classifySentences(body, ctx)) {
    run = f.pointy ? [...run, f.sent] : [];
    if (run.length >= 3) return run;
  }
  return null;
}

/** Each sentence of a body, with its paragraph and whether it is a point of the organization with nothing of the person's in it. */
export function classifySentences(body: string, ctx: LetterContext): { sent: string; para: number; pointy: boolean }[] {
  const personal = personalStems(ctx.supporter, ctx.material);
  return body.split(/\n\s*\n/).flatMap((para, i) => splitSentences(para).map((sent) => ({ sent, para: i, pointy: !!ctx.points?.length && talkingPointCoverage(sent, ctx.points).covered.length > 0 && !hasPersonal(sent, ctx, personal) })));
}

/** The sentence cut back to the part that stands (before the unsupported clause), or null when too little is left. */
function cutBack(s: string, cutAt: number): string | null {
  const head = s.slice(0, cutAt).replace(/[,;\s]+$/, '');
  return head.split(/\s+/).length >= 5 ? `${head}.` : null;
}

/** Why a sentence may not stand, or null. */
export function letterSentenceProblem(sentence: string, ctx: LetterContext): string | null {
  const s = sentence.trim();
  const said = `${ctx.supporter} ${ctx.material}`;
  // A study nobody cited: the organization's points are the only licence for "research shows".
  const study = /\b(?:research|studies|a study|experts?|data|evidence)\s+(?:shows?|has shown|have shown|finds?|suggests?|proves?)\b/i.exec(s);
  if (study && !new RegExp(study[0].replace(/\s+/g, '\\s+'), 'i').test(said)) return 'invented study';
  if (addressedProblem(s, ctx)) return ADDRESSED_WHY;
  if (selfTailProblem(s, ctx)) return CAUSAL_WHY;
  if (causalProblem(s, ctx) || trailingProblem(s, ctx) || likeMineProblem(s, ctx)) return CAUSAL_WHY;
  if (personalPointProblem(s, ctx)) return PERSONAL_WHY;
  if (/\bBDR\b/.test(s)) return 'official drafting number';
  if (ctx.billTitle && titleRun(s, ctx.billTitle)) return 'official title pasted';
  if (OFFICIAL_CLAIM.test(s)) return 'claim about the official';
  const q = s.match(QUOTE);
  if (q && !said.toLowerCase().includes(q[1].toLowerCase().replace(/[.,]$/, ''))) return 'invented quote';
  if (detectUnsourcedStats(s, said).length > 0) return 'invented figure';
  const dates = s.match(DATE) ?? [];
  const saidNumbers = licensedNumbers(said);
  if (dates.some((d) => !said.includes(d) && !saidNumbers.has(parseInt(d.match(/(?:19|20)\d{2}/)![0], 10)))) return 'invented date';
  // First-person facts: a relative, a job or an event the supporter never named.
  if (/\b(my|I|we|our)\b/i.test(s)) {
    const sup = ctx.supporter.toLowerCase();
    // A relative word names someone in the writer's life only when it is theirs ("my son", "our kids"). The word as the campaign's own
    // subject ("the sales tax on children's diapers", "children raised by relatives") says nothing about the writer.
    const material = ctx.material.toLowerCase();
    const relatives = [...s.matchAll(RELATIVES)]
      .filter((m) => {
        const before = s.slice(Math.max(0, m.index! - 14), m.index!).toLowerCase();
        const mine = /\b(?:my|our|his|her)\s+(?:\w+\s+)?$/.test(before) || /\bi\s+(?:have|had|raised|lost)\s+(?:\w+\s+)?$/.test(before);
        const genitive = /^['\u2019]s?\b/.test(s.slice(m.index! + m[0].length, m.index! + m[0].length + 2));
        // The organization's material is in another language: an English relative word cannot be found in it, so only "my son" and the like count.
        return mine || (!ctx.foreignMaterial && !(genitive || material.includes(m[0].toLowerCase())));
      })
      .map((m) => m[0]);
    const anchors = [...relatives, ...(s.match(LIFE_VERBS) ?? [])];
    if (anchors.some((a) => !sup.includes(stemOf(a)))) return 'personal detail the supporter did not give';
  }
  // What the bill does: the sentence's own words must come from the material.
  const ref = (ctx.billRef || '').replace(/\s+/g, '\\s?');
  const subject = new RegExp(`\\b(?:${ref ? `${ref}|` : ''}the bill|this bill|the legislation|this legislation)\\s+(?:\\w+\\s+){0,2}(?:would|will|addresses|revises|requires|funds?|creates|raises|bans|makes|provides|ensures|establishes|prohibits|allows)\\b`, 'i');
  if (!ctx.foreignMaterial && subject.test(s)) {
    const refStems = contentStems(ctx.billRef || '');
    if (supportOf(s, said, ['bill', 'legis', ...refStems]) < 0.5) return 'claim about the bill beyond the material';
  }
  if (ctx.noGoal && /\b(I want you to|I urge you|I ask you|please|you should|must pass)\b/i.test(s) && supportOf(s, said) < 0.5) {
    return 'remedy nobody asked for';
  }
  return null;
}

function titleRun(sentence: string, title: string, minWords = 6): string | null {
  const t = title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const sent = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i + minWords <= t.length; i++) {
    const run = t.slice(i, i + minWords).join(' ');
    if (sent.join(' ').includes(run)) return run;
  }
  return null;
}

/**
 * A problem the code repairs by cutting back to the clause that stands, on a sentence that carries an organization point: the
 * point stays and only the unsupported clause goes. These are never a reason to ask the model for another draft, which is what
 * sent a good paraphrase back and got the point pasted word for word.
 */
export function cutBackKeepsPoint(sentence: string, why: string, ctx: LetterContext): boolean {
  if (why !== CAUSAL_WHY && why !== ADDRESSED_WHY) return false;
  if (!ctx.points?.length || talkingPointCoverage(sentence, ctx.points).covered.length === 0) return false;
  const s = sentence.trim();
  const cut = addressedProblem(s, ctx) ?? selfTailProblem(s, ctx) ?? causalProblem(s, ctx) ?? trailingProblem(s, ctx);
  const kept = cut ? cutBack(s, cut.cutAt) : null;
  return !!kept && !letterSentenceProblem(kept, ctx);
}

/** Sentences of `body` that fail letter mode, for naming in a retry. */
export function letterProblems(body: string, ctx: LetterContext): { sentence: string; why: string }[] {
  const out: { sentence: string; why: string }[] = [];
  for (const para of body.split(/\n\s*\n/)) {
    for (const sentence of splitSentences(para)) {
      const why = letterSentenceProblem(sentence, ctx);
      if (why) out.push({ sentence, why });
    }
  }
  return out;
}

export interface LetterCut {
  sentence: string;
  why: string;
  /** What stands in its place: the clause that remained, or null when the sentence went. */
  kept: string | null;
  /** hard: an invented specific or fabrication. soft: a judgment about a claim on the writer (self-claim tail, "concern addressed", a point written as experience). */
  kind: 'hard' | 'soft';
  /** The sentence carries a point or the person's facts and could not be cut cleanly, so it was left as the model wrote it. */
  left?: boolean;
}

/** Whether a sentence carries an organization point or anything of the person's own (their words, their numbers). */
export function carriesPointOrPerson(sentence: string, ctx: LetterContext): boolean {
  if (ctx.points?.length && talkingPointCoverage(sentence, ctx.points).covered.length > 0) return true;
  // The person's facts: a number of theirs, two words only they used, or the one word of a very short sentence. A single shared word is a coincidence.
  const personal = personalStems(ctx.supporter, ctx.material);
  const stems = stems4(sentence);
  const hits = stems.filter((x) => personal.has(x)).length;
  return hits >= 2 || (hits >= 1 && stems.length <= 3) || ((sentence.match(/\d[\d,.]*/g) ?? []).length > 0 && hasPersonal(sentence, ctx, new Set()));
}

/**
 * A sentence the checks may not remove: it carries a point or the person's facts. For an invented specific (a figure, a date, a quote,
 * a study, a relative or job nobody gave) the sentence must be clearly theirs (carries a number of theirs),
 * since a sentence that only touches their words and brings a made-up figure is the fabrication itself.
 */
function protectedFromDrop(s: string, ctx: LetterContext, invented: boolean): boolean {
  if (!invented) return carriesPointOrPerson(s, ctx);
  return carriesPersonFact(s, ctx.supporter, [ctx.material, ...(ctx.points ?? [])].join(' '), Infinity, false);
}

const wc = (t: string): number => (t.trim() ? t.trim().split(/\s+/).length : 0);

/**
 * A sentence cut back to the longest head that stands on its own, ending at a clause boundary (", which ...", ", and ...", ", so ..."):
 * the point or the person's words in the head stay and the clause that fails goes. Null when no head of five words or more is clean.
 */
export function trimToClean(sentence: string, ctx: LetterContext): string | null {
  const s = sentence.trim();
  const cuts = [...s.matchAll(/,\s+(?:which|that|and|so|but|because|since|while|where)\b|;\s+/gi)].map((m) => m.index!).reverse();
  for (const at of cuts) {
    const head = cutBack(s, at);
    if (head && !letterSentenceProblem(head, ctx)) return head;
  }
  return null;
}

/** Drop the marked sentences and nothing else. A sentence after a dropped one that begins "That ..." goes too only when it holds nothing of the person's and no point. */
function dropMarked(text: string, marked: Set<string>, ctx: LetterContext): string {
  const leans = /^(?:that|this|it|those|these|such|they|he|she)\b/i;
  const paras = text.split(/\n\s*\n/).map((para) => {
    const kept: string[] = [];
    let dropped = false;
    for (const sentence of splitSentences(para.trim())) {
      if (marked.has(sentence.trim()) || (dropped && leans.test(sentence) && !carriesPointOrPerson(sentence, ctx))) { dropped = true; continue; }
      dropped = false;
      kept.push(sentence);
    }
    return kept.join(' ');
  }).filter(Boolean);
  return paras.join('\n\n').trim();
}

/**
 * Fix the failing sentences, and say what was done to each. A clause that brings an invented specific is cut back to the part that
 * stands; a sentence that carries a point or the person's facts is never removed for a connecting clause (when it cannot be cut
 * cleanly it is left as the model wrote it). Self-claim tails, "concern addressed" and a point written as experience are the soft
 * repairs: with `hardOnly` they are left alone. Every other problem drops the sentence.
 */
export function stripLetterProblemsDetailed(body: string, ctx: LetterContext, opts: { hardOnly?: boolean } = {}): { body: string; cuts: LetterCut[] } {
  const toDrop = new Set<string>();
  const cuts: LetterCut[] = [];
  const fixed = body.split(/\n\s*\n/).map((para) => {
    const out: string[] = [];
    for (const sentence of splitSentences(para)) {
      const why = letterSentenceProblem(sentence, ctx);
      if (!why) { out.push(sentence); continue; }
      const s = sentence.trim();
      if (why === CAUSAL_WHY || why === ADDRESSED_WHY) {
        const addressed = why === ADDRESSED_WHY ? addressedProblem(s, ctx) : null;
        const self = addressed ? null : selfTailProblem(s, ctx);
        const soft = !!addressed || !!self;
        if (soft && opts.hardOnly) { out.push(sentence); continue; }
        const cut = addressed ?? self ?? causalProblem(s, ctx) ?? trailingProblem(s, ctx);
        const kept = cut ? cutBack(s, cut.cutAt) : null;
        if (kept && !letterSentenceProblem(kept, ctx)) { out.push(kept); cuts.push({ sentence: s, why, kept, kind: soft ? 'soft' : 'hard' }); continue; }
        if (carriesPointOrPerson(s, ctx)) { out.push(sentence); cuts.push({ sentence: s, why, kept: s, kind: soft ? 'soft' : 'hard', left: true }); continue; }
        cuts.push({ sentence: s, why, kept: null, kind: soft ? 'soft' : 'hard' });
        continue;
      }
      if (why === PERSONAL_WHY) {
        if (opts.hardOnly) { out.push(sentence); continue; }
        const point = ctx.points ? pointCarried(sentence, ctx.points) : null;
        // A sentence with any of the person's own facts is never removed for a connecting claim: it is left as the model wrote it.
        if (!point && protectedFromDrop(s, ctx, true)) { out.push(sentence); cuts.push({ sentence: s, why, kept: s, kind: 'soft', left: true }); continue; }
        if (point) { const t = point.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, ''); const rewritten = `${t.charAt(0).toUpperCase()}${t.slice(1)}.`; out.push(rewritten); cuts.push({ sentence: s, why, kept: rewritten, kind: 'soft' }); }
        else cuts.push({ sentence: s, why, kept: null, kind: 'soft' });
        continue;
      }
      // A sentence that carries a point or the writer's facts is cut back to the clause that stands rather than dropped whole.
      const trimmed = carriesPointOrPerson(s, ctx) ? trimToClean(s, ctx) : null;
      if (trimmed) { out.push(trimmed); cuts.push({ sentence: s, why, kept: trimmed, kind: 'hard' }); continue; }
      // Every problem that reaches here is an invented specific (a figure, a date, a quote, a study, a claim about the bill or the official, a relative or job
      // nobody gave). Such a sentence goes unless it carries a figure of theirs; the official's drafting number or title always goes.
      if (why !== 'official drafting number' && why !== 'official title pasted' && protectedFromDrop(s, ctx, true)) { out.push(sentence); cuts.push({ sentence: s, why, kept: s, kind: 'hard', left: true }); continue; }
      toDrop.add(s);
      cuts.push({ sentence: s, why, kept: null, kind: 'hard' });
      out.push(sentence);
    }
    return out.join(' ');
  }).join('\n\n');
  return { body: toDrop.size ? dropMarked(fixed, toDrop, ctx) : fixed, cuts };
}

export function stripLetterProblems(body: string, ctx: LetterContext, opts: { hardOnly?: boolean } = {}): string {
  return stripLetterProblemsDetailed(body, ctx, opts).body;
}

const CADENCE_NOT_BUT = /\bnot\b[^.!?]*\bbut\b|\bnot (?:a |an |just |simply |only )?[^.,;:]{1,40}, not\b/i;

/**
 * Machine-writing shapes left after the retry. Only the sentence that holds the shape goes, never its neighbour; a shape that
 * spans two sentences ("X is not Y. It is Z.") removes the second. A sentence that carries a point or the person's facts is left
 * as the model wrote it (the retry already named it once), and a "not X but Y" is left unless it is the closing sentence of the
 * body. Without a context every flagged sentence goes.
 */
export function stripCadenceDetailed(body: string, ctx?: LetterContext): { body: string; removed: string[]; left: string[] } {
  const removed: string[] = [];
  const left: string[] = [];
  let text = body;
  for (let round = 0; round < 3 && detectAiCadence(text).length > 0; round++) {
    let changed = false;
    const paras = text.split(/\n\s*\n/).map((p) => splitSentencesRaw(p, { loose: true }));
    const next = paras.map((ss, pi) => {
      const keep = ss.map(() => true);
      const protectedSentence = (x: string) => !!ctx && carriesPointOrPerson(x, ctx);
      for (let i = 0; i < ss.length; i++) {
        const flagged = detectAiCadence(ss[i]).length > 0;
        const pair = !flagged && i > 0 && keep[i - 1] && detectAiCadence(ss[i - 1]).length === 0 && detectAiCadence(`${ss[i - 1]} ${ss[i]}`).length > 0;
        if (!flagged && !pair) continue;
        const closing = pi === paras.length - 1 && i === ss.length - 1;
        if (CADENCE_NOT_BUT.test(flagged ? ss[i] : `${ss[i - 1]} ${ss[i]}`) && !closing) { if (!left.includes(ss[i])) left.push(ss[i]); continue; }
        if (protectedSentence(ss[i])) { if (!left.includes(ss[i])) left.push(ss[i]); continue; }
        keep[i] = false;
        removed.push(ss[i]);
        // A shape that spans two sentences ("This is not X. It is Y.") is those two sentences; the first goes with it only when it holds nothing of the writer's or a point's.
        if (pair && !protectedSentence(ss[i - 1])) { keep[i - 1] = false; removed.push(ss[i - 1]); }
        changed = true;
      }
      return ss.filter((_, i) => keep[i]).join(' ');
    });
    text = next.filter(Boolean).join('\n\n');
    if (!changed) break;
  }
  return { body: text, removed, left };
}

/** Drop sentences that read as machine writing, when a retry did not fix them: only the flagged sentence, never its neighbour. */
export function stripCadence(body: string, ctx?: LetterContext): string {
  return stripCadenceDetailed(body, ctx).body;
}

/** The sentences of a body that hold a machine-writing shape, for naming in the retry. */
export function cadenceSentences(body: string): string[] {
  const out: string[] = [];
  for (const para of body.split(/\n\s*\n/)) {
    const ss = splitSentencesRaw(para, { loose: true });
    ss.forEach((x, i) => {
      if (detectAiCadence(x).length > 0 || detectGlue(x).length > 0) out.push(x.trim());
      else if (i > 0 && detectAiCadence(`${ss[i - 1]} ${x}`).length > 0) out.push(`${ss[i - 1].trim()} ${x.trim()}`);
    });
  }
  return [...new Set(out)];
}

/**
 * The floor against collapse: the checks together removed more than a quarter of the draft's words, left fewer than two sentences,
 * or left under 60 words from a draft over 90. When true the caller discards every removal but the invented specifics.
 */
export function collapsedByChecks(draft: string, final: string): boolean {
  const before = wc(draft);
  const after = wc(final);
  if (before === 0) return false;
  const sentences = final.split(/\n\s*\n/).reduce((n, p) => n + splitSentences(p).length, 0);
  return after < before * 0.75 || sentences < 2 || (before > 90 && after < 60);
}

/** One model sentence made safe to put back: an unsupported identity clause or a specific-bearing clause is cut off; null when too little would stand. */
export function repairForRestore(sentence: string, ctx: LetterContext, _userText?: string): string | null {
  void _userText;
  let s = sentence.trim();
  for (let i = 0; i < 4; i++) {
    // An identity claim is never cut out of the model's sentence (it was asked away once): only the specifics are repaired.
    const why = letterSentenceProblem(s, ctx);
    if (!why) return s;
    if (why === CAUSAL_WHY || why === ADDRESSED_WHY) {
      const cut = addressedProblem(s, ctx) ?? selfTailProblem(s, ctx) ?? causalProblem(s, ctx) ?? trailingProblem(s, ctx);
      const kept = cut ? cutBack(s, cut.cutAt) : null;
      if (!kept) return null;
      s = kept;
      continue;
    }
    const trimmed = trimToClean(s, ctx);
    if (!trimmed) return null;
    s = trimmed;
  }
  return null;
}

/**
 * Points the checks took out of the letter: for each point the word check no longer finds in `final` but does find in the model's own
 * draft, the model's sentence for it goes back (made safe by `repairForRestore`), after the nearest sentence before it that survived.
 * Returns the new body and what was restored. A point that cannot be restored is left to the caller.
 */
export function restoreLostPoints(final: string, draft: string, points: string[], ctx: LetterContext, userText: string): { body: string; restored: { point: string; sentence: string }[] } {
  const lost = talkingPointCoverage(final, points).missing.filter((pt) => talkingPointCoverage(draft, [pt]).covered.length > 0);
  if (lost.length === 0) return { body: final, restored: [] };
  const orig = draft.split(/\n\s*\n/).flatMap((para) => splitSentences(para).map((x) => x.trim()));
  let paras = final.split(/\n\s*\n/).map((para) => splitSentences(para).map((x) => x.trim()));
  const restored: { point: string; sentence: string }[] = [];
  for (const pt of lost) {
    const idx = orig.findIndex((x) => talkingPointCoverage(x, [pt]).covered.length > 0);
    if (idx < 0) continue;
    const fixedSentence = repairForRestore(orig[idx], ctx, userText);
    if (!fixedSentence) continue;
    const has = (x: string) => paras.some((p) => p.includes(x));
    let placed = false;
    for (let j = idx - 1; j >= 0 && !placed; j--) {
      if (!has(orig[j])) continue;
      const pi = paras.findIndex((p) => p.includes(orig[j]));
      paras[pi].splice(paras[pi].indexOf(orig[j]) + 1, 0, fixedSentence);
      placed = true;
    }
    for (let j = idx + 1; j < orig.length && !placed; j++) {
      if (!has(orig[j])) continue;
      const pi = paras.findIndex((p) => p.includes(orig[j]));
      paras[pi].splice(paras[pi].indexOf(orig[j]), 0, fixedSentence);
      placed = true;
    }
    if (!placed) { if (paras.length === 0) paras = [[]]; paras[paras.length - 1].push(fixedSentence); }
    restored.push({ point: pt, sentence: fixedSentence });
  }
  return { body: paras.filter((p) => p.length).map((p) => p.join(' ')).join('\n\n'), restored };
}

/**
 * The last invariant: a letter never goes out with nothing of the person's in it when they gave something. When the model's first draft
 * had sentences that carry the person's own facts (a number of theirs, a name, two of their words) and the final body has none, those
 * sentences go back as the model wrote them, after the opening sentence of the body. Otherwise the body is returned unchanged.
 */
export function restorePersonSentences(final: string, firstDraft: string, supporter: string, ctx: LetterContext): { body: string; restored: string[] } {
  const sentencesOf = (t: string) => t.split(/\n\s*\n/).flatMap((para) => splitSentences(para).map((x) => x.trim())).filter(Boolean);
  const org = [ctx.material, ...(ctx.points ?? [])].join(' ');
  if (!supporter.trim() || sentencesOf(final).some((x) => carriesPersonFact(x, supporter, org))) return { body: final, restored: [] };
  const safe = (x: string) => !['invented figure', 'personal detail the supporter did not give', 'official drafting number', 'official title pasted'].includes(letterSentenceProblem(x, ctx) ?? '');
  const back = sentencesOf(firstDraft).filter((x) => carriesPersonFact(x, supporter, org) && safe(x));
  if (back.length === 0) return { body: final, restored: [] };
  const paras = final.split(/\n\s*\n/).map((p) => splitSentences(p).map((x) => x.trim()));
  if (paras.length === 0 || paras[0].length === 0) return { body: back.join(' '), restored: back };
  paras[0].splice(1, 0, ...back);
  return { body: paras.filter((p) => p.length).map((p) => p.join(' ')).join('\n\n'), restored: back };
}

const FIGURE = /\$\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:%|percent|miles?|hours?|minutes?|days?|weeks?|months?|years?|años?|meses|semanas?|d[ií]as?|horas?|minutos?|millas?|d[óo]lares)\b/gi;
const figureValue = (f: string): number => parseFloat(f.replace(/[^\d.]/g, ''));

/**
 * Sentences of the supporter's that hold a figure (a dollar amount, a duration, a percent) the letter does not have, compared by
 * value: "9 years" and "nine years" are one figure, so are "$140" and "one forty". Nothing is ever added to the letter from this;
 * the caller asks the model to include the fact once and otherwise leaves the letter alone.
 */
export function missingSupporterFigures(letter: string, supporterTurns: string[]): string[] {
  const have = licensedNumbers(letter);
  const out: string[] = [];
  for (const turn of supporterTurns) {
    for (const sentence of splitSentencesRaw(turn, { loose: true, newlines: true })) {
      const figures = sentence.match(FIGURE) ?? [];
      if (figures.length === 0) continue;
      if (figures.every((f) => have.has(figureValue(f)))) continue;
      if (!out.includes(sentence)) out.push(sentence);
    }
  }
  return out;
}

// ---- who the writer is (L3): a stated role, job, tenure or relation is a specific that must appear

const NUM_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const DURATION = `(?:\\d+|(?:${NUM_WORDS})(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)\\s+(?:years?|decades?)`;
const ROLE_WORDS = 'teacher|nurse|veteran|owner|driver|caregiver|farmer|mechanic|retired|student|parent|cook|clerk|officer|firefighter|janitor|cashier|manager|small business|volunteer|emt|paramedic|director|machinist|renter|tenant|homeowner|landlord|counselor|librarian|principal|coach|dispatcher|electrician|plumber|carpenter|waiter|waitress|server|barista|aide|technician|engineer|accountant|lawyer|doctor|therapist|pharmacist|contractor|laborer|farmworker|rancher|grower|retiree|senior|pastor|social worker|bus driver|truck driver';
const ROLE_NOUN = new RegExp(`\\b(?:${ROLE_WORDS})\\b`, 'i');
const RELATIVE_WORDS = 'dad|father|mom|mother|husband|wife|son|daughter|brother|sister|grandfather|grandmother|grandpa|grandma|partner|uncle|aunt';
const STANDING = new RegExp(`\\b(?:i|we)\\s+(?:was|am|have been|worked|taught|served|teach|work|ran|run|own|owned|retired|spent|raised)\\b[^.!?]*?(${DURATION}|\\b(?:${ROLE_WORDS})\\b)`, 'i');
// "I'm a nurse", "I have been a volunteer EMT going on 9 years", "I was a teacher": a role noun or a tenure after the verb.
const BE_ROLE = /\b(?:i(?:'m|\s+am|\s+was)|i(?:\s+have|'ve)\s+been)\s+(?:a|an|the)\s+[^.,;!?]{2,70}/i;
// "I teach high school English", "I run a childcare center", "I drive a propane truck", "I work as a cook", "I volunteer with the crew".
const DO_ROLE = /\bi\s+(?:teach|coach|manage|direct|operate|own\s+(?:a|an|my|the)|run\s+(?:a|an|my|the|our)|drive\s+(?:a|an|the|my)\s+(?:\w+\s+)?(?:truck|bus|taxi|cab|van|rig|route|ambulance|forklift)|work\s+(?:as|at|for)|volunteer\s+(?:as|with|at|for))\b[^.,;!?]{2,70}/i;
// "my dad is a veteran", "my dad served two tours in Iraq": who they are in relation to the people the issue touches.
const RELATION_ROLE = new RegExp(`\\bmy\\s+(?:${RELATIVE_WORDS})\\s+(?:(?:is|was|has been)\\s+(?:a|an)\\s+[^.,;!?]{2,50}|served\\b[^.,;!?]{0,60})`, 'i');
// "retired in twenty nineteen", with or without the "I".
const RETIRED = /\b(?:i\s+)?retired\s+(?:in|from|after)\b[^.,;!?]{2,40}/i;
const REFLECTION = /\b(?:tells|shows|reminds|makes)\s+(?:me|us)\b|\bnot\s+(?:just|only)\s+(?:mine|my|ours|our)\b|\bnot\s+(?:unusual|alone)\b/i;
const CLAUSE_END = /\s+(?:and|but|so|because|which|who|where|since|though|while)\s+/i;

export interface WriterStanding {
  /** The clause in their words, ready to open a letter: "I teach high school English". */
  phrase: string;
  kind: 'role' | 'relation';
  /** A word a letter that carries this standing will hold. */
  anchor: string;
  /** The sentence it came from. */
  sentence: string;
}

const clausePhrase = (raw: string): string => {
  let t = raw.replace(/^\W+/, '').replace(/\s+out here\b/gi, '').replace(/\s+now\b/gi, '').trim();
  const end = CLAUSE_END.exec(t.slice(8));
  if (end) t = t.slice(0, 8 + end.index);
  t = t.replace(/\s+/g, ' ').replace(/[\s,;]+$/, '');
  const words = t.split(' ');
  return words.length > 14 ? words.slice(0, 14).join(' ') : t;
};

const anchorOf = (phrase: string): string => {
  const words = (phrase.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []).filter((w) => !['have', 'been', 'going', 'years', 'year', 'with', 'that'].includes(w));
  const role = words.find((w) => ROLE_NOUN.test(w));
  return (role ?? [...words].sort((x, y) => y.length - x.length)[0] ?? phrase.toLowerCase()).slice(0, 7);
};

/** Who the writer says they are, in their own words: a job, a role, a tenure, or a relation to someone the issue touches. First found first. */
export function writerStandings(turns: string[]): WriterStanding[] {
  const out: WriterStanding[] = [];
  for (const turn of turns) {
    for (const raw of splitSentencesRaw(turn, { loose: true, newlines: true })) {
      const sentence = /[.!?]$/.test(raw) ? raw : `${raw}.`;
      let found: { phrase: string; kind: 'role' | 'relation' } | null = null;
      const ret = RETIRED.exec(raw);
      const rel = RELATION_ROLE.exec(raw);
      const be = BE_ROLE.exec(raw);
      const doing = DO_ROLE.exec(raw);
      if (be && (ROLE_NOUN.test(be[0]) || new RegExp(DURATION, 'i').test(be[0]))) found = { phrase: clausePhrase(be[0]), kind: 'role' };
      else if (ret) found = { phrase: clausePhrase(/^i\s/i.test(ret[0]) ? ret[0] : `I ${ret[0]}`), kind: 'role' };
      else if (doing) found = { phrase: clausePhrase(doing[0]), kind: 'role' };
      else if (rel && (ROLE_NOUN.test(rel[0]) || /\bserved\b/i.test(rel[0]))) found = { phrase: clausePhrase(rel[0]), kind: 'relation' };
      if (found && found.phrase.split(' ').length >= 3) out.push({ ...found, anchor: anchorOf(found.phrase), sentence });
    }
  }
  return out;
}

/** Sentences in which the supporter says who they are: a job, a role, how long they did it, or who they are to the people affected. */
export function supporterStanding(turns: string[]): { sentence: string; anchor: string }[] {
  const out: { sentence: string; anchor: string }[] = [];
  for (const turn of turns) {
    for (const sentence of splitSentencesRaw(turn, { loose: true, newlines: true })) {
      const m = sentence.match(STANDING);
      const w = writerStandings([sentence])[0];
      if (m) out.push({ sentence: /[.!?]$/.test(sentence) ? sentence : `${sentence}.`, anchor: m[1].toLowerCase() });
      else if (w) out.push({ sentence: w.sentence, anchor: w.anchor });
    }
  }
  return out;
}

/** The opening sentence built from their own standing: "I teach high school English in Reno and I am writing about school counselors." */
export function standingOpening(standing: WriterStanding, opts: { city?: string | null; topic?: string | null }): string {
  // Who they are, in their words, and where they live when that was given. No "I am writing" frame: the topic is the body's job.
  const city = (opts.city || '').trim();
  const lower = `${standing.phrase.charAt(0).toLowerCase()}${standing.phrase.slice(1)}`;
  if (standing.kind === 'relation') return city ? `I live in ${city}, and ${lower}.` : `${standing.phrase}.`;
  const place = city && !/\bin\s+[A-Z]/.test(standing.phrase) ? ` in ${city}` : '';
  return `${standing.phrase}${place}.`;
}

/** The standing, as the opening carries it: true when the opening says who they are (by its anchor word, or by tenure compared by value). */
export function openingHasStanding(opening: string, standing: WriterStanding): boolean {
  const hay = opening.toLowerCase();
  return hay.includes(standing.anchor) || durationPresent(hay, standing.phrase.toLowerCase());
}

/** "9 years" is in a text that says "nine years": same number, same unit. */
function durationPresent(hay: string, anchor: string): boolean {
  const unit = /\b(years?|decades?)\b/.exec(anchor)?.[1]?.replace(/s$/, '');
  if (!unit) return false;
  const want = [...licensedNumbers(anchor)];
  if (want.length === 0) return false;
  const have = licensedNumbers(hay);
  return want.every((n) => have.has(n)) && new RegExp(`\\b${unit}s?\\b`).test(hay);
}


/**
 * Doubt, not opposition: "I'm not totally sure but...", "I have mixed feelings". On a fixed-position campaign the letter then
 * supports the campaign's ask without claiming a certainty the person did not express. Doubt counts only in a sentence that is
 * about the measure, the proposal or whether it would help; never in a sentence recalling a date, number, amount or sequence of
 * events ("I think it was around March, I'm not certain"). When unsure, there is no doubt and the stance is plain support.
 */
const DOUBT = /\b(?:not\s+(?:totally|completely|entirely|fully|really|100%)?\s*(?:sure|certain|convinced)|unsure|(?:don'?t|do not)\s+know\s+(?:if|whether)|mixed feelings|on the fence|(?:i'?m|i am)\s+torn|a little (?:worried|nervous)|i have (?:some |a )?(?:concerns?|doubts?)|one (?:real |big )?concern|i worry|part of me|(?:i'?m|i am) hesitant|not sure (?:it|this|that))\b/i;
const ABOUT_MEASURE = /\b(?:bill|measure|ordinance|proposal|proposed|legislation|law|policy|plan|rule|ban|cap|act|amendment|idea|move|approach|help|helps|helpful|enough|work|works|worth|fix|solve|go far|support|oppose|vote|pass|passed|about (?:this|it|that)|with (?:this|it)|if (?:it|this|that|the)|(?:this|it) (?:would|will|is|could)|a good|the right)\b/i;
const RECOLLECTION = /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter|monday|tuesday|wednesday|thursday|friday|saturday|sunday|date|exact|exactly|number|amount|price|cost|how (?:many|much|long|often|old)|when|what year|which year|around|roughly|approximately|about \d|remember|recall|ago|year|years|month|months|week|weeks|day|days|time|times|first|then|after|before|since|\d)\b/i;
const DOUBT_BILL_WORD = /\b(?:the )?(?:bill|measure|ordinance|proposal|law|ban|cap|plan|idea)\b/i;
export function statedDoubt(turns: string[]): string | null {
  for (const t of turns) {
    for (const sentence of splitSentencesRaw(t, { loose: true, newlines: true })) {
      for (const clause of sentence.split(/[,;]\s*|\s+(?:but|though|although)\s+/)) {
        if (!DOUBT.test(clause)) continue;
        // The doubt clause is about the measure, or the sentence that holds it names the measure; and it recalls no date, count or sequence.
        const aboutIt = ABOUT_MEASURE.test(clause) || (DOUBT_BILL_WORD.test(sentence) && /\b(?:sure|certain|torn|worried|concerns?|doubts?|mixed)\b/i.test(clause) && !RECOLLECTION.test(clause));
        if (!aboutIt || RECOLLECTION.test(clause)) continue;
        if (RECOLLECTION.test(sentence.replace(clause, ' ')) && !ABOUT_MEASURE.test(clause)) continue;
        return sentence;
      }
    }
  }
  return null;
}

/**
 * A subject may use only the bill reference, the topic and facts the person stated. Content words of the subject that none of those
 * hold; four or more (or two on a claim about their family) means it states something they did not give.
 */
export function subjectUnsupported(subject: string, ctx: { supporter: string; allowed: string }): string[] {
  const neutral = new Set(['pleas', 'supp', 'vote', 'bill', 'from', 'your', 'writ', 'urge', 'help', 'need', 'stop', 'fund', 'fixi', 'pass', 'cosp', 'oppo', 'cons']);
  const have = new Set(stems4(`${ctx.supporter} ${ctx.allowed}`).map((x) => x.slice(0, 4)));
  const missing = stems4(subject).filter((x) => !have.has(x) && !neutral.has(x));
  const family = new RegExp(`\\b(?:my|our)\\s+(?:${RELATIVE_WORDS})`, 'i').test(subject);
  return missing.length >= 4 || (family && missing.length >= 2) ? missing : [];
}

const PRONOUN: Record<string, string> = { dad: 'He', father: 'He', husband: 'He', brother: 'He', son: 'He', uncle: 'He', grandfather: 'He', grandpa: 'He', mom: 'She', mother: 'She', wife: 'She', sister: 'She', daughter: 'She', aunt: 'She', grandmother: 'She', grandma: 'She' };

/**
 * The opening already says who the writer is. A body sentence that begins by saying it again ("I run a childcare center and I cannot
 * keep teachers") keeps what follows; "My dad served two tours in Iraq and got sick" becomes "He got sick". Whole clauses of their own
 * words only, nothing reworded. A sentence that is only the standing goes.
 */
export function dedupeStanding(body: string, standing: WriterStanding): { body: string; changed: string[] } {
  const want = new Set(contentStems(standing.phrase));
  const changed: string[] = [];
  const rel = new RegExp(`^my\\s+(${RELATIVE_WORDS})\\b`, 'i').exec(standing.phrase)?.[1]?.toLowerCase();
  const paras = body.split(/\n\s*\n/).map((para) => {
    const out: string[] = [];
    for (const sentence of splitSentences(para)) {
      const m = /^(.+?)(?:,\s*and\s+|\s+and\s+|,\s+)(.+)$/.exec(sentence);
      const head = m ? m[1] : sentence.replace(/[.!?]+$/, '');
      const stems = contentStems(head);
      // Only a sentence that begins the way the standing begins ("I've been roofing...", "My dad served..."), never one that merely shares words.
      const first2 = (t: string) => t.toLowerCase().replace(/[\u2019]/g, "'").split(/\s+/).slice(0, 2).join(' ');
      const matches = stems.length >= 2 && stems.every((x) => want.has(x)) && first2(head) === first2(standing.phrase);
      if (!matches) { out.push(sentence); continue; }
      const rest = m ? m[2] : '';
      if (rest.split(/\s+/).filter(Boolean).length < 4) { if (!m) { changed.push(sentence); continue; } out.push(sentence); continue; }
      // What follows starts with a pronoun whose antecedent is the part being removed ("..., and they raised my rate"): it would stand alone with nobody to point to, so the sentence stays whole.
      if (/^(?:they|he|she|it|them|their|his|her|this|that|these|those)\b/i.test(rest) && !(rel && /^(?:he|she|his|her)\b/i.test(rest))) { out.push(sentence); continue; }
      // What follows may start with a verb ("have been on Social Security since then"): it needs its subject back, "I" or the relation's pronoun.
      const verbFirst = /^(?:got|get|had|have|has|was|were|is|are|am|came|became|fell|lost|still|never|also|did|does|do|can|cannot|could|will|would|know|see|work|worked|live|lived|need|want|served|ran|run|teach|taught)\b/i.test(rest);
      const lead = verbFirst ? `${rel ? PRONOUN[rel] ?? 'They' : 'I'} ${rest}` : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
      changed.push(sentence);
      out.push(lead);
    }
    return out.join(' ');
  }).filter(Boolean);
  return { body: paras.join('\n\n'), changed };
}

/**
 * The standing the drafting model quoted from the person's own words (the model reads; code only checks). It is used only when it is
 * first person or a relation, short, and every content word and number in it is in what they said.
 */
export function standingFromPhrase(raw: unknown, said: string): WriterStanding | null {
  const phrase = String(raw ?? '').trim().replace(/^["'\u201c\u2018]+|["'\u201d\u2019.!?\s]+$/g, '').replace(/\s+/g, ' ');
  const words = phrase.split(' ');
  if (words.length < 3 || words.length > 16 || !/^(?:i\b|i'|i\u2019|my\b)/i.test(phrase)) return null;
  // Who they are: a role, a tenure, or a relation with a stated role. "My kids wait for bus" is something they said, not who they are (round 4, letter 3).
  const named = writerStandings([phrase])[0] || STANDING.test(phrase) || new RegExp(DURATION, 'i').test(phrase) || ROLE_NOUN.test(phrase) || /^i(?:\s|'ve\s|\u2019ve\s)+(?:run|own|teach|coach|manage|operate|volunteer|work|sell|drive|farm|ranch|clean|cook|care)\b/i.test(phrase);
  if (!named) return null;
  // Who they are, never something that happened to them or that they did once.
  if (/\b(?:lost|filed|got|gets|received|sent|paid|asked|called|used|went|came|took|found|told|denied|fired|laid|died|passed|shut|billed|charged|quoted|waited|waiting|evicted)\b/i.test(phrase)) return null;
  const have = new Set(contentStems(said));
  const stems = contentStems(phrase);
  if (stems.length === 0 || !stems.every((x) => have.has(x))) return null;
  const sayNums = licensedNumbers(said);
  if ((phrase.match(/\d[\d,.]*/g) ?? []).some((n) => !sayNums.has(parseFloat(n.replace(/,/g, ''))))) return null;
  return { phrase: `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`, kind: /^my\b/i.test(phrase) ? 'relation' : 'role', anchor: anchorOf(phrase), sentence: phrase };
}

/** "I want Congress to cosponsor H.R. 3390": members cosponsor, bodies do not, and this body goes to both chambers. Rewrites that one sentence; a bill number inside it is never cut. */
export function cosponsorToSupport(body: string): string {
  return mapSentences(
    body,
    (s) => s.replace(/\b(?:I|we)\s+(?:want|ask|urge|hope)\s+(?:Congress|the Senate|the House|lawmakers|the Legislature|you|them)\s+to\s+co-?sponsor\s+([\s\S]+?)\.$/i, (_m, what: string) => `I support ${what.trim()}.`),
    { loose: true },
  );
}

// A request line is anything that asks the official to act; only plain statements ahead of it are the person's own sentences.
const ASK_REQUEST = /\b(?:please|urge|vote|votes|voting|cosponsor|co-sponsor|sponsor|support|oppose|reject|approve|ask|asking|request|hope|need you|want you|count on|call on|press)\b|\b(?:H\.?\s?R\.?|S\.|[AHS]\.?B\.?|[AS]JR)\s?\d/i;

/** The sentences at the front of an ask that are not the request line: the person's own sentence, when the ask carries one. */
export function askLeadSentences(ask: string): string[] {
  return splitSentencesRaw(ask, { loose: true }).map((x) => x.trim()).filter((x) => x && !ASK_REQUEST.test(x));
}

const sameSentence = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === b.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * A sentence the letter already says elsewhere (the opening, or the sentence the ask opens with) is said once: a body sentence that is
 * exactly one of them, word for word, is dropped from the body. Nothing is reworded, a near match is left alone, and at least two
 * sentences always remain (`keepAtLeast`).
 */
export function dropRepeatedSentences(body: string, repeated: string[], keepAtLeast = 2): { body: string; removed: string[] } {
  const want = repeated.map((x) => x.trim()).filter((x) => x.length >= 8);
  if (!want.length) return { body, removed: [] };
  const removed: string[] = [];
  let remaining = splitSentencesRaw(body, { loose: true }).length;
  const paras = body.split(/\n\s*\n/).map((para) => {
    const ss = splitSentencesRaw(para, { loose: true });
    const kept = ss.filter((x) => {
      if (remaining > keepAtLeast && want.some((w) => sameSentence(x, w))) { removed.push(x); remaining--; return false; }
      return true;
    });
    return kept.join(' ');
  }).filter(Boolean);
  return { body: removed.length ? paras.join('\n\n') : body, removed };
}

/**
 * The opening is the person's first fact and stays the opening. A body sentence that says nothing the opening does not (every content
 * word of it is already in the opening) is dropped from the body; a sentence with anything more in it is kept whole. At least two
 * sentences always remain.
 */
export function dropCoveredByOpening(body: string, opening: string): { body: string; removed: string[] } {
  const have = new Set(contentStems(opening));
  const removed: string[] = [];
  let remaining = splitSentencesRaw(body, { loose: true }).length;
  const paras = body.split(/\n\s*\n/).map((para) => splitSentencesRaw(para, { loose: true }).filter((x) => {
    const st = contentStems(x);
    if (remaining > 2 && st.length >= 3 && st.every((w) => have.has(w))) { removed.push(x); remaining--; return false; }
    return true;
  }).join(' ')).filter(Boolean);
  return { body: removed.length ? paras.join('\n\n') : body, removed };
}

/**
 * The opening said again in the body, in a longer or reordered sentence (2026-12-07 round 13: "I pay over a grand a month just for my
 * two-year-old's care." then "I pay over a grand a month just for my two-year-old's care, and I've been paying it since my kid started
 * going."). dropRepeatedSentences only takes a word-for-word copy and dropCoveredByOpening only a sentence that adds nothing, so these
 * reached the office as a doubled first line. Only the body's first two sentences are compared, and only when each side has at least five
 * content words. When the body sentence holds the opening (80% of the opening's words) the opening goes and the body's fuller sentence
 * leads; when the opening holds the body sentence, that body sentence goes (two body sentences always remain). Nothing is reworded.
 */
export function openingEchoInBody(opening: string, body: string): { drop: 'opening' | 'body' | null; body: string; removed: string[] } {
  const none = { drop: null, body, removed: [] as string[] };
  const op = new Set(contentStems(opening));
  if (op.size < 5) return none;
  const all = splitSentencesRaw(body, { loose: true }).map((x) => x.trim()).filter(Boolean);
  for (const sent of all.slice(0, 2)) {
    const st = new Set(contentStems(sent));
    if (st.size < 5) continue;
    const shared = [...op].filter((w) => st.has(w)).length;
    const bodyInOpening = shared / st.size;
    const openingInBody = shared / op.size;
    if (bodyInOpening >= 0.8 && all.length > 2) {
      const paras = body.split(/\n\s*\n/).map((para) => splitSentencesRaw(para, { loose: true }).filter((x) => x.trim() !== sent).join(' ')).filter((x) => x.trim());
      return { drop: 'body', body: paras.join('\n\n'), removed: [sent] };
    }
    if (openingInBody >= 0.8) return { drop: 'opening', body, removed: [opening] };
  }
  return none;
}

/**
 * The ask's own sentence already sits inside a longer body sentence ("... so a state fund is the only way we can offer it." and an ask
 * "A state fund is the only way we can offer it."): the same thing would be said twice. A body sentence that is exactly the lead is
 * handled by dropRepeatedSentences instead. True means the ask should fall back to the plain request line.
 */
export function askLeadRepeatsBody(ask: string, body: string): boolean {
  const flat = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019\u2018`]/g, '');
  const bodySentences = splitSentencesRaw(body, { loose: true }).map((x) => x.trim()).filter(Boolean);
  for (const lead of askLeadSentences(ask)) {
    const stems = contentStems(flat(lead));
    if (stems.length < 3) continue;
    if (bodySentences.some((b) => sameSentence(b, lead))) continue;
    if (bodySentences.some((b) => { const have = new Set(contentStems(flat(b))); return stems.every((x) => have.has(x)); })) return true;
  }
  return false;
}

/**
 * The closing ask may begin with the person's own sentence ("A town this size needs a drugstore.") followed by the request line
 * ("Please vote yes on AB 266."). Every sentence before the request line has to be made of the person's own words (or the
 * organization's own ask), so the model cannot put a sentence in their mouth. Returns the sentences that are not theirs; empty
 * when the ask is only a request line or its leading sentences are theirs. Never edits the ask.
 */
export function askBorrowedSentences(ask: string, theirWords: string, orgAsk = ''): string[] {
  // Compared without case, accents, punctuation or apostrophes on both sides: "I don't want" and a typed "i dont want" are one sentence.
  const flat = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['\u2019\u2018`]/g, '');
  const have = new Set(contentStems(flat(`${theirWords} ${orgAsk}`)));
  const request = ASK_REQUEST;
  const bad: string[] = [];
  const sentences = splitSentencesRaw(ask, { loose: true }).map((x) => x.trim()).filter(Boolean);
  for (const s of sentences) {
    if (request.test(s)) continue;
    const stems = contentStems(flat(s));
    if (stems.some((x) => !have.has(x))) bad.push(s);
  }
  return bad;
}

/** Words only, for comparing a point with a letter: case, punctuation and spacing do not count. */
function foldWords(t: string): string {
  return ` ${t.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9%$']+/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

/** The talking points whose exact words are not in the letter (Jared 2026-12-07: every point in every letter, verbatim). */
export function pointsNotVerbatim(letter: string, points: string[]): string[] {
  const have = foldWords(letter);
  return points.filter((pt) => {
    const want = foldWords(pt.replace(/[.!?]+\s*$/, '')).trim();
    return want.length > 0 && !have.includes(` ${want} `);
  });
}

/**
 * The guarantee behind "every point, word for word": a point the model reworded is put back as written, in place of the sentence that
 * reworded it; a point with no such sentence is added before the ask. A sentence counts as the point reworded when it holds at least a third
 * of the point's words (two or more) and 40% of its own words come from the point, and it carries nothing the person said (their sentences are never
 * replaced, nor is a sentence that holds another point word for word). Returns the body and how many points were swapped in or added.
 */
export function putPointsVerbatim(body: string, missing: string[], personText: string, allPoints: string[] = missing): { body: string; swapped: number; added: number } {
  let work = body;
  let swapped = 0;
  const toAdd: string[] = [];
  for (const pt of missing) {
    const want = pt.trim().replace(/\s+/g, ' ');
    const sentence = /[.!?]$/.test(want) ? want : `${want}.`;
    const ps = new Set(contentStems(want));
    let done = false;
    if (ps.size >= 3) {
      const paras = work.split(/\n\s*\n/).map((para) => splitSentencesRaw(para, { loose: true }));
      // The sentence that rewords the point most: the most of the point's words, at least a third of them and at least two.
      let best: { i: number; j: number; shared: number } | null = null;
      for (let i = 0; i < paras.length; i++) {
        for (let j = 0; j < paras[i].length; j++) {
          const st = contentStems(paras[i][j]);
          if (st.length === 0) continue;
          const shared = st.filter((w) => ps.has(w)).length;
          // A sentence that already holds another point word for word is never replaced: that point would go.
          const holdsAnother = pointsNotVerbatim(paras[i][j], allPoints).length < allPoints.length;
          if (holdsAnother || shared < 2 || shared / ps.size < 0.35 || shared / st.length < 0.4 || carriesPersonFact(paras[i][j], personText, allPoints.join(' '))) continue;
          if (!best || shared > best.shared) best = { i, j, shared };
        }
      }
      if (best) {
        paras[best.i][best.j] = sentence;
        work = paras.map((ss) => ss.join(' ')).join('\n\n');
        swapped++;
        done = true;
      }
    }
    if (!done) toAdd.push(want);
  }
  return { body: appendMissingPoints(work, toAdd), swapped, added: toAdd.length };
}
