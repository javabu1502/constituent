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
  /** The organization's talking points, one per entry (round 2: carried points are checked sentence by sentence). */
  points?: string[];
}

// ---- round 2: a cause or a general fact nobody stated (B7), an organization point written as their own experience (B6), and a block of points (B1)

export const CAUSAL_WHY = 'cause or general fact nobody stated';
export const PERSONAL_WHY = 'organization point written as their own experience';

const CAUSAL_MARKER = /\b(?:is what (?:drove|caused|led to|forced|made)|(?:drove|caused|led to|forced|resulted in) the|that(?:'s| is) why|this is why|which is why|is why|exists? because|because|which means|is the reason(?: why| that)?|the reason (?:why|that|is))\b/i;
/** A clause that only states what the writer wants or asks is not a claim about the world. */
const ASK_CLAUSE = /^\W*(?:(?:i|we)\s+(?:am|are|\'m|\'re)?\s*(?:ask\w*|want\w*|urge|hope|support|write|writ\w+|believe|am writing)\b|please\b)/i;
const stems4 = (t: string): string[] => [...new Set((t.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []).map((w) => w.replace(/'s$/, '')).filter((w) => !FILLER.has(w) && !['they', 'them', 'their', 'thos', 'these', 'those', 'what', 'were', 'does', 'did'].includes(w)).map((w) => w.slice(0, 4)))];
const coverage = (side: string[], unit: Set<string>): number => (side.length ? side.filter((x) => unit.has(x)).length / side.length : 1);

/** The units a causal claim may rest on: everything they said as one, and each sentence or point of the organization's material. */
function supportUnits(ctx: LetterContext): Set<string>[] {
  const units = [ctx.supporter, ...ctx.material.split(/(?<=[.!?])\s+|\n+/), ...(ctx.points ?? [])].filter((u) => u.trim());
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
  const units = [...(ctx.points ?? []), ctx.material, ctx.supporter, ...ctx.material.split(/(?<=[.!?])\s+|\n+/)];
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
  if (ASK_CLAUSE.test(after)) return null;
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
  if (st.length < 3) return null;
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
  stems4(sentence).some((x) => personal.has(x)) || (sentence.match(/\d[\d,.]*/g) ?? []).some((n) => ctx.supporter.includes(n));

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
  const personal = personalStems(ctx.supporter, ctx.material);
  const flags = body.split(/\n\s*\n/).flatMap((para) => splitSentences(para)).map((sent) => ({ sent, pointy: talkingPointCoverage(sent, ctx.points!).covered.length > 0 && !hasPersonal(sent, ctx, personal) }));
  let run: string[] = [];
  for (const f of flags) {
    run = f.pointy ? [...run, f.sent] : [];
    if (run.length >= 3) return run;
  }
  return null;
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
  if (causalProblem(s, ctx) || trailingProblem(s, ctx) || likeMineProblem(s, ctx)) return CAUSAL_WHY;
  if (personalPointProblem(s, ctx)) return PERSONAL_WHY;
  if (/\bBDR\b/.test(s)) return 'official drafting number';
  if (ctx.billTitle && titleRun(s, ctx.billTitle)) return 'official title pasted';
  if (OFFICIAL_CLAIM.test(s)) return 'claim about the official';
  const q = s.match(QUOTE);
  if (q && !said.toLowerCase().includes(q[1].toLowerCase().replace(/[.,]$/, ''))) return 'invented quote';
  if (detectUnsourcedStats(s, said).length > 0) return 'invented figure';
  const dates = s.match(DATE) ?? [];
  if (dates.some((d) => !said.includes(d))) return 'invented date';
  // First-person facts: a relative, a job or an event the supporter never named.
  if (/\b(my|I|we|our)\b/i.test(s)) {
    const sup = ctx.supporter.toLowerCase();
    const anchors = [...(s.match(RELATIVES) ?? []), ...(s.match(LIFE_VERBS) ?? [])];
    if (anchors.some((a) => !sup.includes(stemOf(a)))) return 'personal detail the supporter did not give';
  }
  // What the bill does: the sentence's own words must come from the material.
  const ref = (ctx.billRef || '').replace(/\s+/g, '\\s?');
  const subject = new RegExp(`\\b(?:${ref ? `${ref}|` : ''}the bill|this bill|the legislation|this legislation)\\s+(?:\\w+\\s+){0,2}(?:would|will|addresses|revises|requires|funds?|creates|raises|bans|makes|provides|ensures|establishes|prohibits|allows)\\b`, 'i');
  if (subject.test(s)) {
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
      if (why === CAUSAL_WHY) {
        const cut = causalProblem(sentence.trim(), ctx) ?? trailingProblem(sentence.trim(), ctx);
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
    const paras = text.split(/\n\s*\n/).map((p) => p.split(/(?<=[.!?])\s+/).filter(Boolean));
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
    for (const sentence of turn.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean)) {
      const figures = sentence.match(FIGURE) ?? [];
      if (figures.length === 0) continue;
      if (figures.every((f) => have.has(figureValue(f)))) continue;
      if (!out.includes(sentence)) out.push(sentence);
    }
  }
  return out;
}

// ---- who the writer is (L3): a stated role, job or tenure is a specific that must appear

const NUM_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const DURATION = `(?:\\d+|(?:${NUM_WORDS})(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)\\s+(?:years?|decades?)`;
const ROLE_WORDS = 'teacher|nurse|veteran|owner|driver|caregiver|farmer|mechanic|retired|student|parent|cook|clerk|officer|firefighter|nurse|janitor|cashier|manager|small business';
const STANDING = new RegExp(`\\b(?:i|we)\\s+(?:was|am|have been|worked|taught|served|teach|work|ran|run|own|owned|retired|spent|raised)\\b[^.!?]*?(${DURATION}|\\b(?:${ROLE_WORDS})\\b)`, 'i');

/** Sentences in which the supporter says who they are: a job, a role, how long they did it. */
export function supporterStanding(turns: string[]): { sentence: string; anchor: string }[] {
  const out: { sentence: string; anchor: string }[] = [];
  for (const turn of turns) {
    for (const sentence of turn.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean)) {
      const m = sentence.match(STANDING);
      if (m) out.push({ sentence: /[.!?]$/.test(sentence) ? sentence : `${sentence}.`, anchor: m[1].toLowerCase() });
    }
  }
  return out;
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
 * Their standing is in the letter, in the opening or the body. When the model
 * dropped it, their sentence goes back in after the body's first sentence (the
 * position stays first).
 */
export function restoreSupporterStanding(body: string, opening: string, turns: string[]): string {
  let out = body;
  for (const { sentence, anchor } of supporterStanding(turns)) {
    const hay = `${opening} ${out}`.toLowerCase();
    if (hay.includes(anchor) || durationPresent(hay, anchor)) continue;
    const cap = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
    const m = out.match(/^[^.!?]*[.!?]\s+/);
    out = m ? `${out.slice(0, m[0].length)}${cap} ${out.slice(m[0].length)}` : `${out} ${cap}`;
  }
  return out;
}
