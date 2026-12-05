/**
 * The sender's register: how this person writes, read from their own turns and nothing else. Pure code. The result goes into
 * the drafting prompt only ("write the way this person writes"); code never rewrites a letter with it.
 *
 * Never computed from campaign material, from the guide's questions or from a translation into English of a Spanish writer.
 */
import { splitSentencesRaw } from './sentences';

export interface SenderRegister {
  /** They write at least one contraction, with or without the apostrophe ("don't", "dont", "I'm"). */
  contractions: boolean;
  /** Median words per sentence over their turns; 0 when there are fewer than two sentences to measure. */
  medianSentenceWords: number;
  /** Up to three short phrases of theirs worth keeping, exactly as they wrote them. */
  phrases: string[];
}

const CONTRACTION = /\b(?:[a-z]+n['’]t|(?:i|you|we|they|he|she|it|that|there|who|what|let)['’](?:m|ve|ll|re|d|s)|(?:didnt|dont|doesnt|wont|cant|couldnt|wouldnt|shouldnt|isnt|arent|wasnt|werent|havent|hasnt|hadnt|im|ive|ill|youre|theyre|thats|theres|whats))\b/i;

const NUMBER_WORD = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|half|dozen)\b/i;
const FIRST_PERSON_VERB = /\b(?:i|we)(?:['’](?:ve|m|d|ll))?\s+(?:was|were|am|had|have|got|get|lost|paid|pay|went|go|drive|drove|work|worked|run|ran|sold|sell|called|call|waited|wait|filed|moved|cut|miss|missed|spend|spent|wrote|asked|applied|took|take|walk|walked|clean|cleaned|teach|taught|buy|bought|cook|cooked|stopped|quit|left|live|lived|sat|slept|skip|skipped)\b|\bmy\s+[a-z]{3,}\b/i;
const FILLER = new Set('the and for with that this have from they them were was but not you your are our out all can had has his her its who how why what when will would could should into than then there their about just like very really also been being more some such only over what which while where these those'.split(' '));

const clean = (t: string) => t.replace(/\s+/g, ' ').trim();
const words = (t: string) => t.split(/\s+/).filter(Boolean);

function median(ns: number[]): number {
  if (!ns.length) return 0;
  const s = [...ns].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** A clause of theirs worth keeping: 3 to 10 words, specific (a figure) and in their own first person. Null when it is not. */
function keepScore(clause: string): number {
  const w = words(clause);
  if (w.length < 3 || w.length > 10) return 0;
  if (/[—–"“”<>]/.test(clause) || /\s-{1,2}\s/.test(clause) || /--/.test(clause)) return 0;
  const hasNumber = /\d/.test(clause) || NUMBER_WORD.test(clause);
  const firstPerson = FIRST_PERSON_VERB.test(clause);
  const concrete = w.filter((x) => { const b = x.toLowerCase().replace(/[^a-z]/g, ''); return b.length >= 4 && !FILLER.has(b); }).length;
  if (concrete < 2) return 0;
  // A concrete noun and a number, or a concrete noun and a first-person verb. A figure alone or a verb alone is not enough.
  if (!(hasNumber || firstPerson)) return 0;
  return (hasNumber ? 2 : 0) + (firstPerson ? 1 : 0) + Math.min(concrete, 4) / 4;
}

/** Their register, from their own turns only. */
export function senderRegister(turns: string[]): SenderRegister {
  const own = turns.map(clean).filter(Boolean);
  const text = own.join(' ');
  const sentences = own.flatMap((t) => splitSentencesRaw(t, { loose: true })).map(clean).filter(Boolean);
  const lengths = sentences.map((x) => words(x).length);
  const scored: Array<{ phrase: string; score: number; at: number }> = [];
  let at = 0;
  for (const s of sentences) {
    // A comma or point between digits belongs to the number ($2,100, 3.5) and never splits a phrase.
    const guarded = s.replace(/(\d)([,.])(?=\d)/g, (_m, d: string, c: string) => `${d}${c === ',' ? '\u0001' : '\u0002'}`);
    for (const c of guarded.split(/[,;:.!?]+\s*|\s+(?:and|but|so|because)\s+/i)) {
      const phrase = clean(c.replace(/\u0001/g, ',').replace(/\u0002/g, '.'));
      const score = phrase ? keepScore(phrase) : 0;
      if (score > 0 && !scored.some((x) => x.phrase.toLowerCase() === phrase.toLowerCase())) scored.push({ phrase, score, at });
      at++;
    }
  }
  const phrases = scored.sort((a, b) => b.score - a.score || a.at - b.at).slice(0, 3).sort((a, b) => a.at - b.at).map((x) => x.phrase);
  return { contractions: CONTRACTION.test(text), medianSentenceWords: lengths.length >= 2 ? median(lengths) : 0, phrases };
}

/**
 * The note for the drafting prompt, or '' when there is nothing to say. A person who writes no contractions gets no contraction
 * instruction, and nothing here asks the model to formalise or expand anything.
 */
export function registerNote(r: SenderRegister): string {
  const parts: string[] = ['Write the whole letter the way this person writes.'];
  if (r.contractions) parts.push('Keep their contractions.');
  if (r.medianSentenceWords > 0) parts.push(`Their sentences run about ${r.medianSentenceWords} words, so keep yours close to that.`);
  if (r.phrases.length) parts.push(`Keep these phrases as they wrote them: ${r.phrases.map((p) => `"${p.replace(/"/g, '')}"`).join(', ')}.`);
  parts.push('Fix spelling and apostrophes only.');
  return parts.join(' ');
}
