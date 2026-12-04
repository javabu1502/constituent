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
import { detectAiCadence, detectUnsourcedStats, dropSentences } from './message-quality';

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
}

/** Why a sentence may not stand, or null. */
export function letterSentenceProblem(sentence: string, ctx: LetterContext): string | null {
  const s = sentence.trim();
  const said = `${ctx.supporter} ${ctx.material}`;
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
    for (const sentence of para.split(/(?<=[.!?])\s+/).filter(Boolean)) {
      const why = letterSentenceProblem(sentence, ctx);
      if (why) out.push({ sentence, why });
    }
  }
  return out;
}

/** Drop the failing sentences. A sentence that only pastes the title keeps what came before the pasted run. */
export function stripLetterProblems(body: string, ctx: LetterContext): string {
  return dropSentences(body, (s) => letterSentenceProblem(s, ctx) !== null);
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

/**
 * Figures the supporter gave (dollar amounts, durations, percents) that the
 * letter lost. Their sentence is added back, so a specific they gave is never
 * replaced by a vaguer one.
 */
export function restoreSupporterFigures(body: string, supporterTurns: string[]): string {
  let out = body;
  for (const turn of supporterTurns) {
    for (const sentence of turn.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean)) {
      const figures = (sentence.match(/\$\s?\d[\d,]*(?:\.\d+)?|\d[\d,.]*\s*(?:%|percent|miles?|hours?|minutes?|days?|weeks?|months?|years?)\b/gi) ?? []).map((f) => f.toLowerCase().replace(/\s+/g, ' '));
      if (figures.length === 0) continue;
      const hay = out.toLowerCase().replace(/\s+/g, ' ');
      if (figures.every((f) => hay.includes(f))) continue;
      const end = /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
      out = `${out.trimEnd()} ${end.charAt(0).toUpperCase()}${end.slice(1)}`;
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

/**
 * Their standing is in the letter, in the opening or the body. When the model
 * dropped it, their sentence goes back in after the body's first sentence (the
 * position stays first).
 */
export function restoreSupporterStanding(body: string, opening: string, turns: string[]): string {
  let out = body;
  for (const { sentence, anchor } of supporterStanding(turns)) {
    const hay = `${opening} ${out}`.toLowerCase();
    if (hay.includes(anchor)) continue;
    const cap = `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
    const m = out.match(/^[^.!?]*[.!?]\s+/);
    out = m ? `${out.slice(0, m[0].length)}${cap} ${out.slice(m[0].length)}` : `${out} ${cap}`;
  }
  return out;
}
