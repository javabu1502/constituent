/**
 * Claims the model adds that nobody gave it (2026-12-04 letters check). Five kinds, found by a cheap pattern pre-filter, judged by
 * ONE model call per letter, and answered with ONE named-sentence redraft. Nothing here deletes a word of a letter: code only finds
 * candidates, formats the question, reads the answer, and decides which of two whole drafts to keep.
 *
 *   A  an aside, saying or reported speech the person did not write        ("as I used to tell my shop students")
 *   B  a cause or mechanism asserted as fact                               ("which is exactly why a neighbor spraying ... can wipe out")
 *   C  a verdict on an opposing argument, or a claim about what the bill does not do   ("does not hold", "without taking anything away")
 *   D  a claim about what the bill does beyond its description and points  ("so donors would not have to absorb unpaid weeks")
 *   E  a feeling attributed to the person that they did not state          ("which is what worries me")
 */
import { contentStems } from './letter-fidelity';
import { splitSentences, talkingPointCoverage } from './talking-points';

export type ClaimClass = 'A' | 'B' | 'C' | 'D' | 'E';

export interface ClaimCandidate {
  sentence: string;
  /** The class the pattern suggests; the model's answer decides. */
  hint: ClaimClass;
  /** The words that made it a candidate. */
  trigger: string;
}

export interface ClaimVerdict {
  sentence: string;
  verdict: 'supported' | 'unsupported';
  cls: ClaimClass | null;
  reason: string;
}

export interface ClaimSources {
  /** Everything the person said (their own turns). */
  supporter: string;
  /** The campaign description, the bill's title and summary, the headline. */
  material: string;
  points: string[];
  billRef?: string | null;
}

const PATTERNS: { re: RegExp; hint: ClaimClass }[] = [
  // B: a cause given as fact
  { re: /\b(?:which|that)\s+is\s+(?:exactly\s+|precisely\s+|largely\s+)?why\b/i, hint: 'B' },
  { re: /\b(?:which|that)\s+is\s+(?:exactly\s+|precisely\s+)(?:how|what\s+lets|what\s+allows)\b/i, hint: 'B' },
  { re: /\bexists?\s+because\b/i, hint: 'B' },
  // C: a verdict on an objection, or what the bill does not do
  { re: /\b(?:does\s+not|doesn't|do\s+not|don't)\s+hold(?:\s+up|\s+water)?\b/i, hint: 'C' },
  { re: /\b(?:is|are)\s+(?:simply|just|plainly|flatly|completely|entirely)\s+(?:wrong|false|mistaken)\b|\b(?:is|are)\s+(?:unfounded|baseless|a\s+myth)\b/i, hint: 'C' },
  { re: /\bwithout\s+taking\s+(?:anything|any\w*|a\w+)\s+away\b/i, hint: 'C' },
  { re: /\bwithout\s+(?:displacing|harming|hurting|costing|removing|giving\s+up|any\s+loss)\b/i, hint: 'C' },
  { re: /\b(?:that|this)\s+is\s+not\s+what\s+(?:the\s+bill|[A-Z][A-Za-z.]*\s?\d+)\s+(?:does|would\s+do)\b/i, hint: 'C' },
  { re: /\b(?:the\s+bill|[A-Z][A-Za-z.]*\s?\d+)\s+(?:does\s+not|doesn't|will\s+not|would\s+not)\s+(?:change|fix|solve|address|help|protect|stop)\b/i, hint: 'C' },
  { re: /\banswers?\s+(?:that|this|the)\s+(?:concern|objection|worry|argument)\b/i, hint: 'C' },
  { re: /\bwith\s+no\s+(?:guarantee|assurance|safeguards?|oversight)\b/i, hint: 'C' },
  // A: an aside or saying
  { re: /\bas\s+(?:i|we)\s+(?:used\s+to|always|often|usually|like\s+to|tell|told)\b/i, hint: 'A' },
  { re: /\bas\s+(?:they|people|the\s+saying)\s+(?:say|says|goes)\b/i, hint: 'A' },
  { re: /\bas\s+(?:i|we)\s+(?:used\s+to|always|often|usually)\s+(?:tell|told|say|said)\b/i, hint: 'A' },
  // E: a feeling put on the writer
  { re: /\b(?:worr(?:y|ies|ied)|concern(?:s|ed)?|scar(?:es|ed)|frustrat(?:es|ed)|bother(?:s|ed)|trouble[sd]?|upset[s]?|anger[s]?|terrif(?:ies|ied)|sadden[s]?|disturb[s]?|alarm[s]?|haunt[s]?|anger(?:s|ed))\s+(?:me|us)\b/i, hint: 'E' },
  { re: /\bbreaks?\s+my\s+heart\b/i, hint: 'E' },
  { re: /\bkeeps?\s+me\s+up\s+at\s+night\b/i, hint: 'E' },
  { re: /\bi\s+(?:am|'m|feel)\s+(?:so\s+|very\s+|deeply\s+)?(?:worried|afraid|scared|frightened|alarmed|anxious|angry|furious|frustrated|terrified)\b/i, hint: 'E' },
];

// The feeling word stems, to skip an E candidate when the person used that feeling word themselves.
const FEELING_STEMS = ['worr', 'concern', 'scar', 'frustrat', 'bother', 'troubl', 'upset', 'anger', 'angry', 'terrif', 'sadden', 'disturb', 'alarm', 'afraid', 'fright', 'anxio', 'furio', 'heart', 'night'];

const BILL_WORDS = /\b(?:the|this|that)\s+(?:bill|measure|law|ordinance|act|legislation|proposal)\b/i;

const MODAL = /\b(?:would|will|does\s+not|doesn't|would\s+not|will\s+not|do\s+not\s+have\s+to|would\s+not\s+have\s+to|can\s+no\s+longer|could\s+no\s+longer)\b/i;

/**
 * Sentences that may hold one of the five. A sentence that states what the bill would, will or does not do is a candidate only
 * when its content words are not in the description, the title, the points or the person's own words.
 */
export function claimCandidates(body: string, src: ClaimSources): ClaimCandidate[] {
  const out: ClaimCandidate[] = [];
  const have = new Set(contentStems(`${src.material}\n${src.points.join('\n')}`));
  const said = new Set(contentStems(src.supporter));
  const supporterLc = src.supporter.toLowerCase();
  for (const sentence of splitSentences(body)) {
    let found: ClaimCandidate | null = null;
    for (const { re, hint } of PATTERNS) {
      const m = re.exec(sentence);
      if (!m) continue;
      if (hint === 'E' && FEELING_STEMS.some((st) => m[0].toLowerCase().includes(st) && supporterLc.includes(st) && st !== 'heart' && st !== 'night')) continue;
      found = { sentence, hint, trigger: m[0] };
      break;
    }
    if (!found && MODAL.test(sentence)) {
      const novel = contentStems(sentence).filter((s) => !have.has(s) && !said.has(s));
      const flat = sentence.toLowerCase().replace(/[\s.]/g, '');
      const aboutBill = BILL_WORDS.test(sentence) || (!!src.billRef && flat.includes(src.billRef.toLowerCase().replace(/[\s.]/g, '')));
      // A point carried almost word for word is the organization's own claim, not an addition.
      const isPoint = src.points.length > 0 && talkingPointCoverage(sentence, src.points).covered.length > 0 && novel.length < 4;
      const negated = /\b(?:does\s+not|doesn't|would\s+not|will\s+not|no\s+longer)\b/i.test(sentence);
      if (!isPoint && aboutBill && novel.length >= (negated ? 2 : 3)) found = { sentence, hint: 'D', trigger: `bill effect with new words: ${novel.slice(0, 4).join(', ')}` };
    }
    if (found) out.push(found);
  }
  return out;
}

export const CLAIM_CHECK_SYSTEM = `You check sentences in a constituent's letter against what the writer and the organization actually supplied. You are given the writer's own words, the organization's talking points, the campaign description and the bill's title or summary, then numbered sentences from the letter. For each sentence decide: supported or unsupported.

A sentence is unsupported when it contains one of these:
A. An aside, saying, habit or reported speech the writer did not say ("as I used to tell my students", "as they say").
B. A cause or mechanism asserted as fact ("which is exactly why", "that is why", "because") where neither the writer, a talking point nor the description gave that cause.
C. A verdict on an opposing argument ("the objection does not hold", "is simply wrong"), or a claim about what the bill does NOT do or does not change ("without taking anything away from cities") that the description and points do not state.
D. A claim about what the bill does, or would do for someone, beyond the description, the title and the talking points.
D also covers a sentence that says what the bill would have done for the writer in other terms than the description, or that changes what a provision gives (job-protected leave is not paid leave, so "donors would not absorb unpaid weeks" is unsupported).
E. A feeling, worry or belief attributed to the writer that they did not state (they said "not sure"; the letter says "which worries me").

A sentence is supported when each such claim is in the writer's words, a talking point or the description, even in different words. A connecting or explaining phrase that adds no fact is supported. When unsure, say supported.

Do not explain or analyze outside the JSON. Your whole reply is one JSON object and nothing else, with no code fence: {"verdicts":[{"i":1,"verdict":"supported"|"unsupported","class":"A"|"B"|"C"|"D"|"E"|null,"reason":"under 15 words"}]}. One entry per numbered sentence.`;

export function claimCheckUser(candidates: ClaimCandidate[], parts: { turns: string[]; points: string[]; description: string; summary: string }): string {
  return [
    `THE WRITER'S OWN WORDS:\n${parts.turns.map((t) => `- ${t}`).join('\n') || '(none)'}`,
    `THE ORGANIZATION'S TALKING POINTS:\n${parts.points.map((p) => `- ${p}`).join('\n') || '(none)'}`,
    `CAMPAIGN DESCRIPTION: ${parts.description || '(none)'}`,
    `BILL TITLE OR SUMMARY: ${parts.summary || '(none)'}`,
    `SENTENCES FROM THE LETTER:\n${candidates.map((c, i) => `${i + 1}. ${c.sentence}`).join('\n')}`,
  ].join('\n\n');
}

/** Reads the check's JSON. A missing, malformed or unreadable entry counts as supported: the check can only add one retry, never block. */
export function parseClaimVerdicts(raw: unknown, candidates: ClaimCandidate[]): ClaimVerdict[] {
  const list = (raw as { verdicts?: unknown } | null)?.verdicts;
  const arr = Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
  return candidates.map((c, idx) => {
    const e = arr.find((x) => Number(x?.i) === idx + 1);
    const unsupported = String(e?.verdict ?? '').toLowerCase() === 'unsupported';
    const k = String(e?.class ?? '').toUpperCase();
    const cls = (['A', 'B', 'C', 'D', 'E'] as const).find((x) => x === k) ?? (unsupported ? c.hint : null);
    return { sentence: c.sentence, verdict: unsupported ? 'unsupported' : 'supported', cls: unsupported ? cls : null, reason: String(e?.reason ?? '').slice(0, 160) };
  });
}

const DO_THIS: Record<ClaimClass, string> = {
  A: 'Drop the aside, saying or reported speech and keep the rest of the sentence. The writer said no such thing.',
  B: 'Drop the clause that explains why or how and keep the point and the writer\'s fact as two plain statements joined by "and". Nobody gave that cause.',
  C: 'Give the organization\'s answer as the points state it and stop. Do not say the objection is wrong or settled, and do not say what the bill does not do.',
  D: 'State the bill\'s effect only in the words of the description and the points. Do not say what it would do beyond them or what it would have done for the writer.',
  E: 'Remove the feeling. The writer did not state it; if they were unsure, say they are unsure.',
};

export function claimRetryNote(bad: ClaimVerdict[]): string {
  return `YOUR PREVIOUS DRAFT made claims nobody gave you. Rewrite ${bad.length === 1 ? 'this sentence' : 'these sentences'} and change nothing else; keep every point and every fact of the writer's:\n${bad.map((b) => `- "${b.sentence}" (${b.cls ?? '?'}): ${DO_THIS[b.cls ?? 'B']}`).join('\n')}`;
}

/** Whether a redraft lost something the first draft had: a required point, or a figure of the writer's. Compared by the code word check, no model. */
export function lostAgainst(first: { body: string; lostFigures: string[] }, redraft: { body: string; lostFigures: string[] }, points: string[]): string[] {
  const lost: string[] = [];
  const had = new Set(talkingPointCoverage(first.body, points).covered);
  const has = new Set(talkingPointCoverage(redraft.body, points).covered);
  for (const p of had) if (!has.has(p)) lost.push(`point: ${p}`);
  for (const f of redraft.lostFigures) if (!first.lostFigures.includes(f)) lost.push(`fact: ${f}`);
  return lost;
}
