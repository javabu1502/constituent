/**
 * What kind of answer a person gave: a decline, a request to just write the
 * letter, or an answer. One classifier for every guide.
 *
 * A decline phrase counts only when the message holds no specific and no
 * relation: "My mother is not comfortable driving at night so she misses
 * appointments" is a detail, not a refusal, and "We had to move on from that
 * clinic and drive 90 miles" is not "just write it".
 */
import { hasRelation } from './detectors';
import { hasSpecifics } from './detectors';
import { instructionClause, wordCount } from './text';

export { wordCount };

export type AnswerClass = 'decline' | 'just_write' | 'answer';

// A decline is short. A long message that happens to contain "rather not" is a story, and counts as one.
const DECLINE_MAX_WORDS = 12;
// A clear refusal can run a little longer ("I would rather not say anything personal, just keep it focused on the issue").
const STRONG_DECLINE_MAX_WORDS = 25;
const STRONG_DECLINE = [
  /\brather not\b/,
  /\bprefer not (to|say)\b/,
  /\bdon'?t want to (say|share|talk|answer|get into)\b/,
  /\bnot comfortable\b/,
  /\bprefiero no\b/,
  /\bno (quiero|deseo) (decir|compartir|hablar|contestar|responder)/,
];

// Plain instructions to write it.
const JUST_WRITE = [
  /\bjust (write|draft) (it|the letter|something|one)\b/,
  /\b(write|draft) (it|the letter|something|one) (for me|now|already)\b/,
  /\byou (can )?(write|draft) (it|the letter)\b/,
  /\bgo ahead and (write|draft)\b/,
  /\bskip (the |these |all )?questions\b/,
  /\bplease (write|draft) (it|the letter)\b/,
  /\bsolo (escr[ií]ba|redacte|escriba)l?[ao]?\b/,
  /\b(escr[ií]ba|redacte)l[ao] (usted|ya|ahora)\b/,
  /\bescr[ií]bala\b/,
  /\bsin (m[aá]s )?preguntas\b/,
  // The whole message is the instruction ("escribelo tu", "escríbalo usted"). Inside a longer sentence it is not.
  /^\W*(por favor,? )?(escr[ií]b[ea]l[oa]|redact[ae]l[oa]|red[aá]ct[ea]l[oa])( (t[uú]|usted|ya|ahora|por m[ií]))?\W*$/,
];
// Phrases that are often part of an answer: only a request when the message is short and holds no detail.
const JUST_WRITE_WEAK = [
  /\bmove on\b/,
  /\bstart (writing|drafting)\b/,
  /\b(that'?s|that is) all i (have|want to say)\b/,
  /\bseguir adelante\b/,
  /\bempiece a (escribir|redactar)\b/,
  /\bes todo lo que (tengo|quiero decir)\b/,
];

const DECLINE = [
  /\b(i'?d|i would|i'?m going to|i will) (rather|prefer to) not\b/,
  /\brather not\b/,
  /\bprefer not (to|say)\b/,
  /\bdon'?t want to (say|share|talk|answer|get into)\b/,
  /\bdo not want to (say|share|talk|answer)\b/,
  /\bnot comfortable\b/,
  /\bno comment\b/,
  /\b(that'?s|that is|it'?s|it is) (private|personal)\b/,
  /\btoo personal\b/,
  /^\s*(skip|skip (this|it|that)|pass|no|nope|no thanks|no thank you|nothing|nothing else|n\/a|not really)\s*[.!]*\s*$/,
  /\bprefiero no\b/,
  /\bno (quiero|deseo) (decir|compartir|hablar|contestar|responder)/,
  /\b(es|eso es) (privado|personal)\b/,
  /\bdemasiado personal\b/,
  /\bsin comentarios?\b/,
  /^\s*(saltar|omitir|paso|no|no gracias|nada|nada m[aá]s)\s*[.!]*\s*$/,
  // A short reply that is itself the decline ("ya dije todo", "eso es todo"). "Es todo lo que tengo para mis hijos" is an answer.
  /^\W*(ya )?(lo )?(dije|he dicho) (todo|lo que (tengo|quer[ií]a|ten[ií]a)|suficiente)\W*$/,
  /^\W*(pues |bueno )?(eso )?es todo\W*$/,
  /^\W*(pues |bueno )?no tengo nada (m[aá]s )?(que )?(decir|agregar|a[nñ]adir|contar)\W*$/,
  /^\W*(pues |bueno )?(ya )?no hay nada m[aá]s( que (decir|agregar))?\W*$/,
];

// A reply that opens with a refusal is one, however much follows it.
const OPENS_WITH_REFUSAL = /^\s*((i'?d|i would|i'?m going to) (rather|prefer to) not|rather not|prefer not|no thanks|prefiero no)\b/;

export function classifyAnswer(text: string): AnswerClass {
  const t = text.toLowerCase().replace(/[’‘]/g, "'").trim();
  if (!t) return 'decline';
  const n = wordCount(t);
  const holdsDetail = hasSpecifics(t) || hasRelation(t);
  // The instruction is the whole reply or its final clause. "I told the clerk, just write it down, and she did..." is a story.
  const tail = instructionClause(t, 10);
  if (tail !== null && JUST_WRITE.some((r) => r.test(tail))) return 'just_write';
  if (n <= 8 && !holdsDetail && JUST_WRITE_WEAK.some((r) => r.test(t))) return 'just_write';
  if (OPENS_WITH_REFUSAL.test(t)) return 'decline';
  if (holdsDetail) return 'answer';
  if (n <= DECLINE_MAX_WORDS && DECLINE.some((r) => r.test(t))) return 'decline';
  if (n <= STRONG_DECLINE_MAX_WORDS && STRONG_DECLINE.some((r) => r.test(t))) return 'decline';
  return 'answer';
}
