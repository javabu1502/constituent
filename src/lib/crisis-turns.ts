/**
 * A message the guide answered with the crisis line is not material for a draft: it is left out whole, and so is the person's direct
 * reply to the line when it is only about their safety. A reply that also carries story keeps its story clauses. Shared by the campaign
 * letter, the /contact letter and the story drafter; each passes its own chat's crisis line(s).
 */
type Msg = { role: string; content: string };

/** A clause that is only about their safety: "ok", "thanks", "I'm safe now", "I called them", "I am not going to hurt myself". A bare yes, no or "we are fine" is an answer to the guide's question, not safety. */
const SAFETY_CLAUSE = /^\W*(?:ok(?:ay)?|thanks?|thank you|gracias|(?:i['’]?m|i am|estoy|ya estoy)\s+(?:ok(?:ay)?|fine|safe|alright|bien|a salvo|segur[oa])(?:\s+now)?|i\s+(?:just\s+|already\s+|did\s+)?(?:called|texted|will call|am calling)\s+(?:988|911|them|the (?:hotline|line|crisis line))|i(?:['’]?m| am)\s+not\s+going\s+to\s+(?:hurt|harm|kill)\s+myself|i\s+(?:won['’]t|will not)\s+(?:hurt|harm)\s+myself|ya\s+llam[eé](?:\s+al\s+(?:988|911))?|no\s+me\s+voy\s+a\s+(?:hacer\s+da[nñ]o|matar)|no\s+estoy\s+en\s+peligro)\W*$/i;
/** Their reply to the crisis line without its safety clauses; null when nothing else is left. A clause that is not clearly safety-only stays. */
function withoutSafetyClauses(text: string): string | null {
  const sentences = text.match(/[^.!?\n]+[.!?]*/g) ?? [];
  const out: string[] = [];
  for (const sentence of sentences) {
    const end = sentence.match(/[.!?]*\s*$/)?.[0] ?? '';
    const clauses = sentence.slice(0, sentence.length - end.length).split(',');
    const kept = clauses.filter((c) => !SAFETY_CLAUSE.test(c.trim()));
    if (!kept.length) continue;
    out.push(kept.length === clauses.length ? sentence.trim() : `${kept.join(',').trim()}${end.trim()}`);
  }
  const result = out.join(' ').trim();
  return result || null;
}


/** A message the line answered is dropped whole only when it is this short; a longer one may carry their story and is kept, with a note for the drafter. */
export const CRISIS_SHORT_WORDS = 30;
const words = (t: string): number => t.split(/\s+/).filter(Boolean).length;

/** The note a drafter (letter or story) gets when a long message the crisis line answered stays in its material. No code edits that message. */
export const crisisAnsweredNote = (kind: 'letter' | 'story'): string =>
  `One of their messages was answered with a crisis line. Leave out of the ${kind} any statement in it that they are in danger now or are thinking of harming themselves. Keep everything else that message says, in their words.`;

/** The messages without the short ones the line answered and without safety-only replies; `noted` counts long answered messages kept (they need the note). */
export function crisisTurns<T extends Msg>(messages: ReadonlyArray<T>, crisisLines: ReadonlyArray<string>, opts: { dropLong?: boolean } = {}): { messages: T[]; noted: number } {
  const isLine = (text: string) => crisisLines.some((l) => text.trim().startsWith(l));
  const out: T[] = [];
  let noted = 0;
  for (let i = 0; i < messages.length; i++) {
    let m = messages[i];
    if (m.role !== 'user') { out.push(m); continue; }
    const next = messages.slice(i + 1).find((x) => x.role === 'assistant');
    if (next && isLine(next.content)) {
      // `dropLong`: for text that is reproduced word for word (the original-words block), where no note can reach it.
      if (opts.dropLong || words(m.content) <= CRISIS_SHORT_WORDS) continue;
      noted++;
    }
    const prev = messages[i - 1];
    if (prev && prev.role === 'assistant' && isLine(prev.content)) {
      const rest = withoutSafetyClauses(m.content);
      if (rest === null) continue;
      if (rest !== m.content.trim()) m = { ...m, content: rest };
    }
    out.push(m);
  }
  return { messages: out, noted };
}

export const dropCrisisTurns = <T extends Msg>(messages: ReadonlyArray<T>, crisisLines: ReadonlyArray<string>): T[] => crisisTurns(messages, crisisLines).messages;
