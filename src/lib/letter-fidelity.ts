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
import { detectAiCadence, detectUnsourcedStats, dropSentences, licensedNumbers } from './message-quality';
import { splitSentences, talkingPointCoverage } from './talking-points';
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
  return { cutAt: m.index };
}

/** "..., so that concern is addressed": a verdict on their worry that they never gave. */
const ADDRESSED = /\b(?:(?:that|this|the|your|my|their)\s+)?(?:concerns?|worr(?:y|ies)|doubts?|fears?)\s+(?:is|are|would be|will be|gets?)\s+(?:addressed|answered|resolved|met|handled|covered|taken care of)\b/i;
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
  return ok ? null : { cutAt };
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
  return coverage(st, all) < 0.34 && !clauseSupported(tail, ctx) && !continuesPoint(s, m.index, tail, ctx) ? { cutAt: m.index } : null;
}

/** "Part-time rentals like mine add income for homeowners": a general claim drawn from their own case. */
function likeMineProblem(s: string, ctx: LetterContext): boolean {
  return /\b[a-z]+s\s+like\s+(?:mine|ours|us)\b/i.test(s) && coverage(stems4(s), new Set(stems4(`${ctx.supporter} ${ctx.material}`))) < 0.7;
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
    const anchors = [...(s.match(RELATIVES) ?? []), ...(s.match(LIFE_VERBS) ?? [])];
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

/**
 * Fix the failing sentences. An unsupported cause is cut back to the clause that stands (or the sentence goes when too little
 * is left); an organization point written as their own experience is rewritten in neutral form, as the point itself; every
 * other problem drops the sentence. A sentence that only pastes the title keeps what came before the pasted run.
 */
export function stripLetterProblems(body: string, ctx: LetterContext): string {
  const toDrop = new Set<string>();
  const fixed = body.split(/\n\s*\n/).map((para) => {
    const out: string[] = [];
    for (const sentence of splitSentences(para)) {
      const why = letterSentenceProblem(sentence, ctx);
      if (!why) { out.push(sentence); continue; }
      if (why === CAUSAL_WHY || why === ADDRESSED_WHY) {
        const cut = (why === ADDRESSED_WHY ? addressedProblem(sentence.trim(), ctx) : null) ?? selfTailProblem(sentence.trim(), ctx) ?? causalProblem(sentence.trim(), ctx) ?? trailingProblem(sentence.trim(), ctx);
        const kept = cut ? cutBack(sentence.trim(), cut.cutAt) : null;
        if (kept && !letterSentenceProblem(kept, ctx)) out.push(kept);
        continue;
      }
      if (why === PERSONAL_WHY) {
        const point = ctx.points ? pointCarried(sentence, ctx.points) : null;
        if (point) { const t = point.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, ''); out.push(`${t.charAt(0).toUpperCase()}${t.slice(1)}.`); }
        continue;
      }
      toDrop.add(sentence.trim());
      out.push(sentence);
    }
    return out.join(' ');
  }).join('\n\n');
  // Sentences marked for the ordinary drop go through dropSentences, which also removes a follow-on that leans on them.
  return dropSentences(fixed, (x) => toDrop.has(x.trim()));
}

/** Drop sentences (or adjacent pairs) that read as machine writing, when a retry did not fix them. */
export function stripCadence(body: string): string {
  let text = body;
  for (let round = 0; round < 3 && detectAiCadence(text).length > 0; round++) {
    const paras = text.split(/\n\s*\n/).map((p) => splitSentencesRaw(p, { loose: true }));
    const next = paras.map((ss) => {
      const kept: string[] = [];
      for (let i = 0; i < ss.length; i++) {
        if (detectAiCadence(ss[i]).length > 0) continue;
        if (i + 1 < ss.length && detectAiCadence(`${ss[i]} ${ss[i + 1]}`).length > 0) {
          i++;
          continue;
        }
        kept.push(ss[i]);
      }
      return kept.join(' ');
    });
    text = next.filter(Boolean).join('\n\n');
  }
  return text;
}

const FIGURE = /\$\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:%|percent|miles?|hours?|minutes?|days?|weeks?|months?|years?)\b/gi;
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
  const topic = (opts.topic || '').trim().replace(/[.\s]+$/, '');
  const about = topic ? ` and I am writing about ${topic}` : ' and I am writing to you as your constituent';
  const city = (opts.city || '').trim();
  if (standing.kind === 'relation') return city ? `I live in ${city}, and ${standing.phrase.charAt(0).toLowerCase()}${standing.phrase.slice(1)}${about}.` : `${standing.phrase}${about}.`;
  const place = city && !/\bin\s+[A-Z]/.test(standing.phrase) ? ` in ${city}` : '';
  return `${standing.phrase}${place}${about}.`;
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
