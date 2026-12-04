/**
 * Weaving: each organization point is attached to the sentence of the person's it relates to. The plan is built in code from
 * their own words and handed to the drafting prompt; the block retry restates it; and when a block of point sentences still
 * stands, whole sentences are moved next to the sentence they relate to, never reworded.
 */
import { classifySentences, pointBlockRun, type LetterContext } from './letter-fidelity';
import { splitSentences } from './talking-points';

const FILLER = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'has', 'are', 'was', 'were', 'will', 'would', 'should', 'could', 'they', 'them', 'their', 'there', 'which', 'when', 'what', 'who', 'into', 'about', 'because', 'been', 'but', 'not', 'our', 'your', 'you', 'its', 'also', 'more', 'most', 'much', 'such', 'than', 'then', 'very', 'just', 'can', 'may', 'all', 'any', 'right', 'now', 'get', 'got', 'one', 'out', 'new', 'nevada', 'state', 'people']);

/** Content words of a text as stem -> longest word, numbers included. */
function terms(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const w of text.toLowerCase().replace(/(\d),(\d)/g, '$1$2').match(/\d+(?:\.\d+)?|[a-z][a-z'-]{2,}/g) ?? []) {
    const word = w.replace(/'s$/, '');
    if (FILLER.has(word)) continue;
    const stem = /^\d/.test(word) ? word : word.replace(/(?:ing|ed|es|s)$/, '').slice(0, 5);
    if (!m.has(stem) || m.get(stem)!.length < word.length) m.set(stem, word);
  }
  return m;
}

/** How much a point and a sentence share: a number, two content words, or one long content word. */
function overlap(a: Map<string, string>, b: Map<string, string>): number {
  let score = 0;
  for (const [stem, word] of a) {
    if (!b.has(stem)) continue;
    score += /^\d/.test(stem) || word.length >= 7 ? 2 : 1;
  }
  return score;
}

export interface WeaveItem { point: string; sentence: string | null }

/** The sentences of the person's own turns. */
export function theirSentences(turns: string[]): string[] {
  return turns.flatMap((t) => t.split(/\n+/).flatMap((line) => splitSentences(line))).map((x) => x.trim()).filter((x) => x.split(/\s+/).length >= 4);
}

/** For each point, the sentence of theirs it relates to (by shared content words), or null. */
export function weavePlan(points: string[], turns: string[]): WeaveItem[] {
  const theirs = theirSentences(turns).map((sentence) => ({ sentence, t: terms(sentence) }));
  return points.map((point) => {
    const pt = terms(point);
    let best: { sentence: string; score: number } | null = null;
    for (const c of theirs) {
      const score = overlap(pt, c.t);
      if (score >= 2 && (!best || score > best.score)) best = { sentence: c.sentence, score };
    }
    return { point, sentence: best?.sentence ?? null };
  });
}

/** The plan as the prompt states it. */
export function weavePlanText(plan: WeaveItem[]): string {
  const lines = plan.map((p, i) => (p.sentence ? `${i + 1}. "${p.point}" goes with their sentence: "${p.sentence}"` : `${i + 1}. "${p.point}": no match`));
  const unmatched = plan.filter((p) => !p.sentence).length;
  return `WEAVING PLAN, built from their own words. Put each matched point in the same paragraph as the sentence it is paired with, right after it or inside it, tied to it with a connecting clause of your own. ${unmatched > 0 ? `The ${unmatched === 1 ? 'point' : 'points'} marked "no match" go together in one short paragraph just before the ask, each reworded in the writer's own voice rather than copied. ` : ''}Never three point sentences in a row.\n${lines.join('\n')}`;
}

/**
 * When three or more point sentences still stand in a row, move the ones the plan pairs with a sentence of theirs to sit directly
 * after the body sentence that holds that pairing. Whole sentences only, never reworded. The result is used only when the block is
 * gone; otherwise the body is returned as it was.
 */
export function reorderBlock(body: string, plan: WeaveItem[], ctx: LetterContext): string {
  if (!pointBlockRun(body, ctx)) return body;
  const flat = classifySentences(body, ctx);
  const paras: string[][] = [];
  for (const f of flat) (paras[f.para] ??= []).push(f.sent);
  const pointy = new Set(flat.filter((f) => f.pointy).map((f) => f.sent));
  // Only the sentences inside a run of three or more may move.
  const inRun = new Set<string>();
  let run: string[] = [];
  for (const f of flat) { run = f.pointy ? [...run, f.sent] : []; if (run.length >= 3) run.forEach((x) => inRun.add(x)); }
  const moves: { sent: string; target: string }[] = [];
  for (const sent of inRun) {
    const st = terms(sent);
    const paired = plan.filter((p) => p.sentence).map((p) => ({ p, score: overlap(terms(p.point), st) })).sort((a, b) => b.score - a.score)[0];
    if (!paired || paired.score < 2) continue;
    const pairedTerms = terms(paired.p.sentence!);
    let target: { s: string; score: number } | null = null;
    for (const f of flat) {
      if (pointy.has(f.sent)) continue;
      const score = overlap(pairedTerms, terms(f.sent));
      if (score >= 2 && (!target || score > target.score)) target = { s: f.sent, score };
    }
    // A sentence that leans on the one before it ("It also requires...") or is leaned on by the one after it stays where it is.
    const i = flat.findIndex((f) => f.sent === sent);
    const leansOn = /^(?:it|this|that|these|those|they|its|he|she|the bill also|also)\b/i;
    if (target && !leansOn.test(sent) && !(flat[i + 1] && leansOn.test(flat[i + 1].sent))) moves.push({ sent, target: target.s });
  }
  if (moves.length === 0) return body;
  let work = paras.map((p) => [...p]);
  for (const mv of moves) {
    work = work.map((p) => p.filter((x) => x !== mv.sent));
    const pi = work.findIndex((p) => p.includes(mv.target));
    if (pi < 0) return body;
    let at = work[pi].indexOf(mv.target) + 1;
    // Keep moved sentences that share a target in the order they were written.
    while (at < work[pi].length && moves.some((o) => o.target === mv.target && o.sent === work[pi][at])) at++;
    work[pi].splice(at, 0, mv.sent);
  }
  const next = work.filter((p) => p.length).map((p) => p.join(' ')).join('\n\n');
  return pointBlockRun(next, ctx) ? body : next;
}
